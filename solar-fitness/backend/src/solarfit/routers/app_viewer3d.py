"""Endpoints for the 3D roof viewer (frontend/components/solar-viewer/).

Reads are for the check's owner or an admin. Anything missing comes back as
200 with a status and a reason, so the page can fall back to the older 3D
view. The one write — moving panels in the 3D view — is the owner's only.
"""

import json
import threading
from collections import OrderedDict
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Response, status
from pydantic import Field
from pyproj import Transformer
from shapely.geometry import Polygon
from shapely.ops import transform as shapely_transform
from sqlalchemy.orm import Session

from solarfit.auth_users import AuthenticatedUser, current_user
from solarfit.config import get_settings
from solarfit.db import get_session
from solarfit.engine.area import compute_usable_roof
from solarfit.packs import config_pack
from solarfit.repositories import assessments as assessments_repo
from solarfit.repositories import sites as sites_repo
from solarfit.routers.app_checks import (
    _individual_owner_org,
    _owned_check_or_404,
    _readable_check_or_404,
)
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
    #: The panel's position in the assessment's saved layout — what a move refers to.
    index: int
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
    #: Where panels may stand: the roof less its edge setback and less every
    #: obstacle. Polygons, each a list of rings (the outline first, then any
    #: holes). The same area a moved panel is held to (move_panels), so the
    #: 3D view can stop a panel at the edge instead of waiting to be refused.
    usable_area: list[list[list[PointOut]]] = Field(default_factory=list)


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


def _usable_area(site, assessment) -> list[list[list[PointOut]]]:
    """The area panels may stand on (see ViewerContextOut.usable_area); empty
    when it cannot be worked out, which only means the view will not stop a
    panel early — a move is still checked when it is saved."""
    try:
        usable_site = site.model_copy(update={"boundary": assessment.boundary}) if assessment.boundary else site
        roof = compute_usable_roof(usable_site)
    except ValueError:
        return []
    if roof.polygon_metric is None:
        return []
    to_wgs84 = Transformer.from_crs(f"EPSG:{roof.epsg}", "EPSG:4326", always_xy=True).transform
    shape = shapely_transform(to_wgs84, roof.polygon_metric)
    polygons = [shape] if shape.geom_type == "Polygon" else list(getattr(shape, "geoms", []))
    return [
        [_points(polygon.exterior.coords), *(_points(hole.coords) for hole in polygon.interiors)]
        for polygon in polygons
        if polygon.geom_type == "Polygon" and not polygon.is_empty
    ]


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
    site, _row = _readable_check_or_404(session, check_id, user)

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
            index=index,
            corners=_points(panel["corners"][:4]),
            azimuth_deg=panel.get("azimuthDeg"),
            tilt_deg=panel.get("tiltDeg") or 0.0,
            segment_index=panel.get("segmentIndex"),
        )
        for index, panel in enumerate(layout.get("panels") or [])
        if len(panel.get("corners") or []) >= 4
    ]
    return ViewerContextOut(
        status="ok",
        boundary=_points(ring),
        obstacles=obstacles,
        panels=panels,
        panel_watts=layout.get("panelWatts"),
        rack_front_leg_m=config_pack.get_rack_front_leg_m(),
        usable_area=_usable_area(site, assessment),
    )


class PanelMoveIn(_CamelModel):
    #: ViewerPanelOut.index of the panel being moved.
    index: int = Field(ge=0)
    #: Its four corners after the move, in the same order as before.
    corners: list[PointOut] = Field(min_length=4, max_length=4)


class MovePanelsRequest(_CamelModel):
    panels: list[PanelMoveIn] = Field(min_length=1, max_length=500)


#: Slack (metres) on the usable-roof test, so a panel placed exactly on the
#: setback line by the viewer is not refused for a rounding difference.
_MOVE_TOLERANCE_M = 0.02
#: Overlap (m2) between two panels that counts as real.
_OVERLAP_M2 = 0.01


@router.patch("/checks/{check_id}/panels", response_model=ViewerContextOut)
def move_panels(
    check_id: str,
    payload: MovePanelsRequest,
    session: Annotated[Session, Depends(get_session)],
    user: Annotated[AuthenticatedUser, Depends(current_user)],
) -> ViewerContextOut:
    """Saves panels the customer moved in the 3D view into the latest
    assessment's panel layout, so every view of the check shows them there.

    Each moved panel must stay on the usable roof — inside the edge setback
    and clear of every applied obstacle (engine/area.py::compute_usable_roof)
    — and must not overlap another panel; otherwise nothing is saved and the
    reason comes back as a 422. Panel count, size and capacity are unchanged:
    a move only changes where panels stand. Owner only, like every other
    write to a check."""
    site, _row = _owned_check_or_404(session, check_id, _individual_owner_org(user))
    assessment = assessments_repo.get_latest_by_site(session, check_id)
    layout = (assessment.panel_layout or {}) if assessment is not None else {}
    stored = list(layout.get("panels") or [])
    if assessment is None or layout.get("status") != "ok" or not stored:
        raise HTTPException(status.HTTP_409_CONFLICT, "This check has no panel layout to move panels in yet.")

    # The roof outline the layout was packed on, with the site's obstacles.
    usable_site = site.model_copy(update={"boundary": assessment.boundary}) if assessment.boundary else site
    roof = compute_usable_roof(usable_site)
    if roof.polygon_metric is None:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "This roof has no usable area left for panels.")
    to_metric = Transformer.from_crs("EPSG:4326", f"EPSG:{roof.epsg}", always_xy=True).transform

    moved: dict[int, list[list[float]]] = {}
    for move in payload.panels:
        if move.index >= len(stored) or len(stored[move.index].get("corners") or []) < 4:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, f"There is no panel {move.index} to move.")
        moved[move.index] = [[point.lng, point.lat] for point in move.corners]

    footprints = [
        shapely_transform(to_metric, Polygon(moved.get(index, panel.get("corners", [])[:4])))
        if len(panel.get("corners") or []) >= 4
        else None
        for index, panel in enumerate(stored)
    ]
    allowed = roof.polygon_metric.buffer(_MOVE_TOLERANCE_M)
    for index in moved:
        footprint = footprints[index]
        if not footprint.is_valid or footprint.area <= 0:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "A moved panel has an invalid shape.")
        if not allowed.contains(footprint):
            raise HTTPException(
                status.HTTP_422_UNPROCESSABLE_ENTITY,
                "A panel can't go there: panels must stay on the usable roof, away from its edges and clear of obstacles.",
            )
        for other_index, other in enumerate(footprints):
            if other_index != index and other is not None and footprint.intersection(other).area > _OVERLAP_M2:
                raise HTTPException(
                    status.HTTP_422_UNPROCESSABLE_ENTITY, "A panel can't go there: it would overlap another panel."
                )

    # A new dict, so the JSON column registers the change.
    assessment.panel_layout = {
        **layout,
        "panels": [
            {**panel, "corners": moved[index]} if index in moved else panel for index, panel in enumerate(stored)
        ],
    }
    session.flush()
    return get_viewer_context(check_id, session, user)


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
