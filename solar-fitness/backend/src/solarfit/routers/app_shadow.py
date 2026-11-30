"""Shadow analysis endpoints for a check (engine: solarfit/shadow/).

Read-only and information only: nothing here changes a check's verdict, score
or generation estimate. Anything that cannot be worked out comes back as 200
with a status and a reason, so the result page never breaks over it.
"""

import hashlib
import json
import logging
import threading
from collections import OrderedDict
from datetime import date
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Query
from pydantic import Field
from sqlalchemy.orm import Session

from solarfit.auth_users import AuthenticatedUser, current_user
from solarfit.db import get_session
from solarfit.packs import config_pack
from solarfit.repositories import assessments as assessments_repo
from solarfit.repositories import sites as sites_repo
from solarfit.routers.app_checks import _readable_check_or_404
from solarfit.routers.app_sites import _CamelModel
from solarfit.shadow import analyse_shading, build_scene, get_weather, settings
from solarfit.shadow.heatmap import day_timeline, irradiance_grid
from solarfit.shadow.scene import ShadowScene

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/app", tags=["app-shadow"])

_CACHE_LIMIT = 64
_cache: OrderedDict[str, object] = OrderedDict()
_cache_lock = threading.Lock()


class PanelLossOut(_CamelModel):
    index: int
    loss_pct: float


class ObstacleLossOut(_CamelModel):
    id: str
    type: str | None = None
    height_m: float
    loss_pct: float


class ShadingOut(_CamelModel):
    status: Literal["ok", "no_data", "no_layout", "not_available"]
    reason: str | None = None
    weather_source: str | None = None
    panel_count: int = 0
    total_panel_count: int = 0
    annual_loss_pct: float | None = None
    obstacle_loss_pct: float | None = None
    row_loss_pct: float | None = None
    affected_panels: int = 0
    monthly_loss_pct: list[float] = Field(default_factory=list)
    panels: list[PanelLossOut] = Field(default_factory=list)
    obstacles: list[ObstacleLossOut] = Field(default_factory=list)
    unshaded_kwh_per_m2: float | None = None
    warnings: list[str] = Field(default_factory=list)


def _cached(key_parts: tuple, compute):
    key = hashlib.sha256(json.dumps(key_parts, sort_keys=True, default=str).encode()).hexdigest()
    with _cache_lock:
        if key in _cache:
            _cache.move_to_end(key)
            return _cache[key]
    value, keep = compute()
    if keep:
        with _cache_lock:
            _cache[key] = value
            while len(_cache) > _CACHE_LIMIT:
                _cache.popitem(last=False)
    return value


def _load_inputs(session: Session, check_id: str, user: AuthenticatedUser):
    """(boundary, panel_layout, obstacles) for a check the user may read."""
    _readable_check_or_404(session, check_id, user)
    assessment = assessments_repo.get_latest_by_site(session, check_id)
    if assessment is None or not assessment.boundary:
        return None, None, []
    obstacles = [
        {"id": obstacle_id, "type": obs_type, "bounding_polygon": polygon}
        for obstacle_id, polygon, obs_type, _confidence, _source in sites_repo.applied_obstacles(
            session, check_id
        )
    ]
    return assessment.boundary, assessment.panel_layout, obstacles


def _scene(boundary, panel_layout, obstacles) -> ShadowScene | None:
    return build_scene(
        boundary,
        panel_layout,
        obstacles,
        obstacle_heights_m=config_pack.get_obstacle_heights_m(),
        default_obstacle_height_m=config_pack.get_obstacle_default_height_m(),
    )


def _warnings(scene: ShadowScene, weather_source: str) -> list[str]:
    warnings = []
    if weather_source == "clear_sky":
        warnings.append(
            "Weather data was unavailable, so a cloudless sky was assumed. "
            "Real losses are usually somewhat lower."
        )
    if scene.sloped_panels:
        warnings.append(
            f"{scene.sloped_panels} panel(s) on sloped roof parts are not included."
        )
    if scene.covered_panels:
        warnings.append(
            f"{scene.covered_panels} panel(s) overlap an obstacle marked after the layout was "
            "made and are not included. Run the assessment again to move them."
        )
    if scene.misaligned_panels:
        warnings.append(
            f"{scene.misaligned_panels} panel(s) were laid out at the wrong angle by an earlier "
            "version. Run the assessment again to correct them."
        )
    return warnings


@router.get("/checks/{check_id}/shading", response_model=ShadingOut)
def get_check_shading(
    check_id: str,
    session: Annotated[Session, Depends(get_session)],
    user: Annotated[AuthenticatedUser, Depends(current_user)],
) -> ShadingOut:
    """Yearly shading loss for the check's own panel layout."""
    boundary, panel_layout, obstacles = _load_inputs(session, check_id, user)
    if boundary is None:
        return ShadingOut(status="no_data", reason="No assessment has run for this check yet")
    if not (panel_layout or {}).get("panels"):
        return ShadingOut(status="no_layout", reason="No panel layout is available for this rooftop")

    def compute():
        scene = _scene(boundary, panel_layout, obstacles)
        if scene is None:
            return ShadingOut(status="no_data", reason="The roof boundary could not be read"), False
        if not scene.panels:
            if scene.sloped_panels:
                reason = "Shadow analysis is not available for sloped roofs yet"
            elif scene.covered_panels:
                reason = "Every panel overlaps a marked obstacle. Run the assessment again"
            else:
                reason = "The saved panel layout could not be read"
            return (
                ShadingOut(
                    status="not_available", reason=reason, total_panel_count=scene.total_panels
                ),
                False,
            )
        weather = get_weather(scene.origin_lat, scene.origin_lng)
        report = analyse_shading(scene, weather)
        result = ShadingOut(
            status="ok",
            weather_source=report.weather_source,
            panel_count=report.panel_count,
            total_panel_count=scene.total_panels,
            annual_loss_pct=report.annual_loss_pct,
            obstacle_loss_pct=report.obstacle_loss_pct,
            row_loss_pct=report.row_loss_pct,
            affected_panels=report.affected_panels,
            monthly_loss_pct=report.monthly_loss_pct,
            panels=[PanelLossOut(index=p.index, loss_pct=p.loss_pct) for p in report.panels],
            obstacles=[
                ObstacleLossOut(id=o.id, type=o.type, height_m=o.height_m, loss_pct=o.loss_pct)
                for o in report.obstacles
            ],
            unshaded_kwh_per_m2=report.unshaded_kwh_per_m2,
            warnings=_warnings(scene, report.weather_source),
        )
        # A clear-sky stand-in is not kept, so real weather is tried again.
        return result, report.weather_source == "pvgis_tmy"

    heights = config_pack.get_obstacle_heights_m()
    return _cached(("shading", boundary, panel_layout, obstacles, heights), compute)


@router.get("/checks/{check_id}/shading/heatmap")
def get_check_shading_heatmap(
    check_id: str,
    session: Annotated[Session, Depends(get_session)],
    user: Annotated[AuthenticatedUser, Depends(current_user)],
    mode: Literal["instant", "day", "monthly", "annual"] = "annual",
    day: Annotated[date | None, Query(alias="date")] = None,
    hour: Annotated[int | None, Query(ge=0, le=23)] = None,
    cell_size_m: Annotated[
        float, Query(alias="cellSizeM", ge=0.25, le=5.0)
    ] = settings.HEATMAP_DEFAULT_CELL_M,
) -> dict:
    """Sunlight over the roof surface, for the 3D view's heat map."""
    boundary, _panel_layout, obstacles = _load_inputs(session, check_id, user)
    if boundary is None:
        return {"status": "no_data", "reason": "No assessment has run for this check yet"}
    if mode != "annual" and day is None:
        return {"status": "not_available", "reason": f"A date is needed for the {mode} view"}
    if mode == "instant" and hour is None:
        return {"status": "not_available", "reason": "An hour is needed for the instant view"}

    def compute():
        scene = _scene(boundary, None, obstacles)
        if scene is None:
            return {"status": "no_data", "reason": "The roof boundary could not be read"}, False
        weather = get_weather(scene.origin_lat, scene.origin_lng)
        grid = irradiance_grid(
            scene, weather, mode=mode, day=day, hour=hour, cell_size_m=cell_size_m
        )
        return {"status": "ok", **grid}, weather.source == "pvgis_tmy"

    heights = config_pack.get_obstacle_heights_m()
    return _cached(
        ("heatmap", boundary, obstacles, heights, mode, day, hour, cell_size_m), compute
    )


@router.get("/checks/{check_id}/shading/day-timeline")
def get_check_shading_day_timeline(
    check_id: str,
    session: Annotated[Session, Depends(get_session)],
    user: Annotated[AuthenticatedUser, Depends(current_user)],
    day: Annotated[date, Query(alias="date")],
) -> dict:
    """One day's moving shade over the roof, every 15 minutes."""
    boundary, _panel_layout, obstacles = _load_inputs(session, check_id, user)
    if boundary is None:
        return {"status": "no_data", "reason": "No assessment has run for this check yet"}

    def compute():
        scene = _scene(boundary, None, obstacles)
        if scene is None:
            return {"status": "no_data", "reason": "The roof boundary could not be read"}, False
        weather = get_weather(scene.origin_lat, scene.origin_lng)
        timeline = day_timeline(scene, weather, day=day)
        return {"status": "ok", **timeline}, weather.source == "pvgis_tmy"

    heights = config_pack.get_obstacle_heights_m()
    return _cached(("timeline", boundary, obstacles, heights, day), compute)
