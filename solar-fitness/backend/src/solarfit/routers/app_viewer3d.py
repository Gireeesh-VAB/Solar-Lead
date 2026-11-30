"""Endpoints for the 3D roof viewer (frontend/components/solar-viewer/).

Read-only; the check's owner or an admin. Anything missing comes back as 200
with a status and a reason, so the page can fall back to the older 3D view.
"""

import json
import threading
from collections import OrderedDict
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Response, status
from pydantic import Field
from sqlalchemy.orm import Session

from solarfit.auth_users import AuthenticatedUser, current_user
from solarfit.config import get_settings
from solarfit.db import get_session
from solarfit.packs import config_pack
from solarfit.repositories import assessments as assessments_repo
from solarfit.repositories import sites as sites_repo
from solarfit.routers.app_checks import _readable_check_or_404
from solarfit.routers.app_sites import _CamelModel
from solarfit.shadow.scene import distinct_obstacles, outline
from solarfit.viewer3d import satellite
from solarfit.viewer3d.building_height import BuildingHeight, estimate_building_height

router = APIRouter(prefix="/app", tags=["app-viewer3d"])

# Measured heights only, so a failed look-up is tried again next time.
_HEIGHT_CACHE_LIMIT = 256
_heights: OrderedDict[str, BuildingHeight] = OrderedDict()
_heights_lock = threading.Lock()


class PointOut(_CamelModel):
    lat: float
    lng: float


class ViewerObstacleOut(_CamelModel):
    id: str
    type: str | None = None
    height_m: float
    polygon: list[PointOut]


class ViewerPanelOut(_CamelModel):
    corners: list[PointOut]
    azimuth_deg: float | None = None
    tilt_deg: float = 0.0
    #: The roof plane the panel lies on; None for panels on tilted racks.
    segment_index: int | None = None


class ViewerContextOut(_CamelModel):
    status: Literal["ok", "no_data"]
    reason: str | None = None
    boundary: list[PointOut] = Field(default_factory=list)
    obstacles: list[ViewerObstacleOut] = Field(default_factory=list)
    panels: list[ViewerPanelOut] = Field(default_factory=list)
    panel_watts: float | None = None
    #: Height of a racked panel's low edge above the roof.
    rack_front_leg_m: float | None = None


class BuildingHeightOut(_CamelModel):
    status: Literal["ok", "no_data"]
    reason: str | None = None
    height_m: float | None = None
    source: str | None = None


def _boundary_of(session: Session, check_id: str, user: AuthenticatedUser):
    """(latest assessment, its roof outline) or (None, None)."""
    _readable_check_or_404(session, check_id, user)
    assessment = assessments_repo.get_latest_by_site(session, check_id)
    ring = outline(assessment.boundary) if assessment is not None else None
    return (assessment, ring) if ring else (None, None)


def _points(ring) -> list[PointOut]:
    return [PointOut(lng=lng, lat=lat) for lng, lat in ring]


@router.get("/checks/{check_id}/viewer-context", response_model=ViewerContextOut)
def get_viewer_context(
    check_id: str,
    session: Annotated[Session, Depends(get_session)],
    user: Annotated[AuthenticatedUser, Depends(current_user)],
) -> ViewerContextOut:
    """Roof outline, applied obstacles with their drawn heights, and the
    packed panels of the check's latest assessment."""
    assessment, ring = _boundary_of(session, check_id, user)
    if assessment is None:
        return ViewerContextOut(status="no_data", reason="No assessment has run for this check yet")

    heights = config_pack.get_obstacle_heights_m()
    default_height = config_pack.get_obstacle_default_height_m()
    applied = [
        {"id": obstacle_id, "type": obs_type, "bounding_polygon": polygon}
        for obstacle_id, polygon, obs_type, _confidence, _source in sites_repo.applied_obstacles(
            session, check_id
        )
    ]
    obstacles = []
    for obstacle in distinct_obstacles(applied):
        shape_ring = outline(obstacle["bounding_polygon"])
        if shape_ring:
            obstacles.append(
                ViewerObstacleOut(
                    id=obstacle["id"],
                    type=obstacle["type"],
                    height_m=heights.get(obstacle["type"] or "", default_height),
                    polygon=_points(shape_ring),
                )
            )
    layout = assessment.panel_layout or {}
    panels = [
        ViewerPanelOut(
            corners=_points(panel["corners"][:4]),
            azimuth_deg=panel.get("azimuthDeg"),
            tilt_deg=panel.get("tiltDeg") or 0.0,
            segment_index=panel.get("segmentIndex"),
        )
        for panel in layout.get("panels") or []
        if len(panel.get("corners") or []) >= 4
    ]
    return ViewerContextOut(
        status="ok",
        boundary=_points(ring),
        obstacles=obstacles,
        panels=panels,
        panel_watts=layout.get("panelWatts"),
        rack_front_leg_m=config_pack.get_rack_front_leg_m(),
    )


@router.get("/checks/{check_id}/building-height", response_model=BuildingHeightOut)
def get_building_height(
    check_id: str,
    session: Annotated[Session, Depends(get_session)],
    user: Annotated[AuthenticatedUser, Depends(current_user)],
) -> BuildingHeightOut:
    assessment, _ring = _boundary_of(session, check_id, user)
    if assessment is None:
        return BuildingHeightOut(status="no_data", reason="No assessment has run for this check yet")

    key = json.dumps(assessment.boundary, sort_keys=True)
    with _heights_lock:
        height = _heights.get(key)
    if height is None:
        height = estimate_building_height(assessment.boundary)
        if height.source == "measured":
            with _heights_lock:
                _heights[key] = height
                while len(_heights) > _HEIGHT_CACHE_LIMIT:
                    _heights.popitem(last=False)
    return BuildingHeightOut(
        status="ok", height_m=height.height_m, source=height.source, reason=height.reason
    )


@router.get("/checks/{check_id}/satellite-image")
def get_satellite_image(
    check_id: str,
    session: Annotated[Session, Depends(get_session)],
    user: Annotated[AuthenticatedUser, Depends(current_user)],
    lat: Annotated[float, Query(ge=-85, le=85)],
    lng: Annotated[float, Query(ge=-180, le=180)],
    zoom: Annotated[int, Query(ge=satellite.MIN_ZOOM, le=satellite.MAX_ZOOM)],
) -> Response:
    """A 640 px satellite tile centred on (or very near) this check's roof."""
    assessment, ring = _boundary_of(session, check_id, user)
    if assessment is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "no roof outline for this check")
    centre_lng = sum(p[0] for p in ring) / len(ring)
    centre_lat = sum(p[1] for p in ring) / len(ring)
    if satellite.distance_m(lat, lng, centre_lat, centre_lng) > satellite.MAX_DISTANCE_M:
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_CONTENT, "that point is too far from this roof"
        )
    api_key = get_settings().google_maps_api_key
    if not api_key:
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, "satellite imagery is not set up")
    image = satellite.fetch_satellite_image(lat, lng, zoom, api_key)
    if image is None:
        raise HTTPException(status.HTTP_502_BAD_GATEWAY, "satellite imagery is unavailable")
    content, content_type = image
    return Response(
        content=content,
        media_type=content_type,
        headers={"Cache-Control": "private, max-age=3600"},
    )
