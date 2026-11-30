"""A year of shadows over every panel, reported as sunlight lost.

For each hour of the year the sun's direction is traced from five points on
each panel. Loss is `1 - sunlight with shadows / sunlight without`, weighted
by how strong the sun was at that hour, so a shadow at dawn counts for far
less than one at noon. A blocked point loses direct sunlight only; obstacles
also hide part of the sky, which reduces the diffuse light.
"""

from dataclasses import dataclass

import numpy as np

from solarfit.shadow import settings, sun
from solarfit.shadow.geometry import RowOccluders, sky_visibility
from solarfit.shadow.scene import ShadowScene
from solarfit.shadow.weather import HourlyWeather


@dataclass(frozen=True)
class ObstacleLoss:
    id: str
    type: str | None
    height_m: float
    loss_pct: float  # array-wide loss this obstacle would cause on its own


@dataclass(frozen=True)
class PanelLoss:
    index: int
    loss_pct: float


@dataclass(frozen=True)
class ShadingReport:
    weather_source: str
    panel_count: int
    annual_loss_pct: float
    obstacle_loss_pct: float  # obstacles alone
    row_loss_pct: float  # panel rows alone
    affected_panels: int
    monthly_loss_pct: list[float]  # January .. December
    panels: list[PanelLoss]
    obstacles: list[ObstacleLoss]  # largest first
    unshaded_kwh_per_m2: float  # yearly sunlight on an average panel, no shadows


def _percent(lost: float, total: float) -> float:
    return float(np.clip(100.0 * lost / total, 0.0, 100.0)) if total > 0 else 0.0


def analyse_shading(scene: ShadowScene, weather: HourlyWeather) -> ShadingReport:
    """The yearly report for `scene.panels` (which must not be empty)."""
    panels = scene.panels
    if not panels:
        raise ValueError("there are no panels to analyse")
    panel_count = len(panels)
    per_panel = len(settings.PANEL_SAMPLE_POINTS)

    elevation, azimuth = sun.sun_position(
        scene.origin_lat, weather.day_of_year, weather.solar_time
    )
    daylight = (elevation > 0) & ((weather.ghi > 0) | (weather.dni > 0))
    weather = weather.select(daylight)
    elevation, azimuth = elevation[daylight], azimuth[daylight]
    directions = sun.sun_direction(elevation, azimuth)
    hours = len(elevation)

    # Sunlight on each panel with no shadows at all, hour by hour.
    direct = np.zeros((panel_count, hours))
    sky = np.zeros((panel_count, hours))
    ground = np.zeros((panel_count, hours))
    by_orientation: dict[tuple[float, float], tuple] = {}
    for i, panel in enumerate(panels):
        key = (round(panel.tilt_deg, 2), round(panel.facing_deg, 2))
        if key not in by_orientation:
            by_orientation[key] = sun.plane_of_array(
                elevation,
                azimuth,
                key[0],
                key[1],
                weather.dni,
                weather.dhi,
                weather.ghi,
                settings.GROUND_REFLECTANCE,
            )
        direct[i], sky[i], ground[i] = by_orientation[key]

    samples = np.vstack([panel.sample_points() for panel in panels])
    owner = np.repeat(np.arange(panel_count), per_panel)
    racked = [i for i, panel in enumerate(panels) if panel.racked]
    rows = RowOccluders(
        samples,
        owner,
        np.array([panels[i].corner for i in racked]).reshape(-1, 3),
        np.array([panels[i].across for i in racked]).reshape(-1, 3),
        np.array([panels[i].up for i in racked]).reshape(-1, 3),
        np.array(racked, dtype=int),
        settings.ROW_SEARCH_RADIUS_M,
    )
    prisms = [obstacle.prism for obstacle in scene.obstacles]
    inside = [prism.contains(samples[:, :2]) for prism in prisms]

    def per_panel_share(blocked: np.ndarray) -> np.ndarray:
        return blocked.reshape(panel_count, per_panel).mean(axis=1)

    # Share of each panel's points in shadow, hour by hour.
    shade_all = np.zeros((panel_count, hours))
    shade_obstacles = np.zeros((panel_count, hours))
    shade_rows = np.zeros((panel_count, hours))
    lost_by_obstacle = np.zeros(len(prisms))
    sunny = np.flatnonzero(direct.any(axis=0))
    row_hits = rows.blocks_many(directions[sunny])
    for row_index, t in enumerate(sunny):
        blocked_obstacles = np.zeros(len(samples), dtype=bool)
        for k, prism in enumerate(prisms):
            blocked = prism.blocks(samples, directions[t], inside[k])
            if blocked.any():
                blocked_obstacles |= blocked
                lost_by_obstacle[k] += float(direct[:, t] @ per_panel_share(blocked))
        blocked_rows = row_hits[row_index]
        shade_obstacles[:, t] = per_panel_share(blocked_obstacles)
        shade_rows[:, t] = per_panel_share(blocked_rows)
        shade_all[:, t] = per_panel_share(blocked_obstacles | blocked_rows)

    sky_seen = per_panel_share(sky_visibility(samples, prisms))
    lost_sky = sky * (1 - sky_seen)[:, None]

    total = direct + sky + ground
    lost = direct * shade_all + lost_sky
    for k, prism in enumerate(prisms):
        hidden = 1 - per_panel_share(sky_visibility(samples, [prism]))
        lost_by_obstacle[k] += float((sky.sum(axis=1) * hidden).sum())

    grand_total = float(total.sum())
    panel_total = total.sum(axis=1)
    panel_lost = lost.sum(axis=1)
    panel_losses = [
        PanelLoss(panel.index, round(_percent(panel_lost[i], panel_total[i]), 2))
        for i, panel in enumerate(panels)
    ]
    monthly = [
        round(
            _percent(
                float(lost[:, weather.month == month].sum()),
                float(total[:, weather.month == month].sum()),
            ),
            2,
        )
        for month in range(1, 13)
    ]
    obstacles = sorted(
        (
            ObstacleLoss(
                obstacle.id,
                obstacle.type,
                obstacle.height_m,
                round(_percent(lost_by_obstacle[k], grand_total), 2),
            )
            for k, obstacle in enumerate(scene.obstacles)
        ),
        key=lambda item: item.loss_pct,
        reverse=True,
    )
    return ShadingReport(
        weather_source=weather.source,
        panel_count=panel_count,
        annual_loss_pct=round(_percent(float(lost.sum()), grand_total), 2),
        obstacle_loss_pct=round(
            _percent(float((direct * shade_obstacles + lost_sky).sum()), grand_total), 2
        ),
        row_loss_pct=round(_percent(float((direct * shade_rows).sum()), grand_total), 2),
        affected_panels=sum(p.loss_pct > settings.AFFECTED_PANEL_PCT for p in panel_losses),
        monthly_loss_pct=monthly,
        panels=panel_losses,
        obstacles=obstacles,
        # Hourly W/m2 values summed over a year give Wh/m2.
        unshaded_kwh_per_m2=round(float(panel_total.mean()) / 1000.0, 1),
    )
