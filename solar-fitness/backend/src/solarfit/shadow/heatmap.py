"""Sunlight over the roof surface: a heat map, and one day's moving shade.

Ported from VAB Energies (services/irradianceAnalysis.service.ts). The roof
is sampled on a grid and treated as flat; only obstacles cast shadows here
(this describes the roof, not the panels placed on it).
"""

from datetime import date
from typing import Literal

import numpy as np

from solarfit.shadow import settings, sun
from solarfit.shadow.geometry import points_in_polygon, sky_visibility
from solarfit.shadow.scene import ShadowScene
from solarfit.shadow.weather import SCAFFOLD_YEAR, HourlyWeather

HeatmapMode = Literal["instant", "day", "monthly", "annual"]

_METRIC = {
    "instant": "irradianceWm2",
    "day": "dayIrradiationKwhM2",
    "monthly": "annualIrradiationKwhM2",
    "annual": "annualIrradiationKwhM2",
}


def sample_roof_grid(
    roof: np.ndarray, cell_size_m: float, max_cells: int
) -> tuple[np.ndarray, float]:
    """Grid-cell centres inside the roof, coarsened until few enough."""
    low, high = roof.min(axis=0), roof.max(axis=0)
    size = float(cell_size_m)
    span = np.maximum(high - low, 0.01)
    while np.prod(np.ceil(span / size)) > max_cells * 4:
        size *= 1.4
    while True:
        xs = np.arange(low[0] + size / 2, high[0] + 1e-9, size)
        ys = np.arange(low[1] + size / 2, high[1] + 1e-9, size)
        grid = np.array([(x, y) for y in ys for x in xs]).reshape(-1, 2)
        points = grid[points_in_polygon(grid, roof)] if len(grid) else grid
        if len(points) <= max_cells:
            return points, size
        size *= 1.25


def day_of_year_for(day: date) -> int:
    """Day number in the typical year; 29 February counts as the 28th."""
    day_number = 28 if (day.month, day.day) == (2, 29) else day.day
    return date(SCAFFOLD_YEAR, day.month, day_number).timetuple().tm_yday


def _nearest_hour(solar_time):
    """Whole solar hour a weather row stands for; halves round up, so every
    hour of the day has a row (numpy's own rounding would skip some)."""
    return np.floor(np.asarray(solar_time) + 0.5).astype(int)


def _polygon_area(polygon: np.ndarray) -> float:
    x, y = polygon[:, 0], polygon[:, 1]
    return float(abs(np.dot(x, np.roll(y, -1)) - np.dot(np.roll(x, -1), y)) / 2)


def _prepare(scene: ShadowScene, cell_size_m: float):
    points, size = sample_roof_grid(scene.roof, cell_size_m, settings.HEATMAP_MAX_CELLS)
    origins = np.column_stack(
        [points, np.full(len(points), settings.HEATMAP_SAMPLE_HEIGHT_M)]
    )
    prisms = [obstacle.prism for obstacle in scene.obstacles]
    inside = [prism.contains(points) for prism in prisms]
    obstructed = np.zeros(len(points), dtype=bool)
    for inside_prism in inside:
        obstructed |= inside_prism
    return points, size, origins, prisms, inside, obstructed


def _blocked(origins, prisms, inside, direction) -> np.ndarray:
    blocked = np.zeros(len(origins), dtype=bool)
    for prism, inside_prism in zip(prisms, inside, strict=True):
        blocked |= prism.blocks(origins, direction, inside_prism)
    return blocked


def irradiance_grid(
    scene: ShadowScene,
    weather: HourlyWeather,
    *,
    mode: HeatmapMode = "annual",
    day: date | None = None,
    hour: int | None = None,
    cell_size_m: float = settings.HEATMAP_DEFAULT_CELL_M,
) -> dict:
    """Sunlight per roof cell. `day` is needed for every mode except annual,
    `hour` (solar time, 0-23) for instant."""
    if mode != "annual" and day is None:
        raise ValueError(f"a date is needed for the {mode} view")
    if mode == "instant" and hour is None:
        raise ValueError("an hour is needed for the instant view")

    if mode == "annual":
        mask = np.ones(len(weather.month), dtype=bool)
    elif mode == "monthly":
        mask = weather.month == day.month
    else:
        mask = weather.day_of_year == day_of_year_for(day)
    chosen = weather.select(mask)

    # Instant view: the sun is placed at exactly the asked-for time (what the
    # 3D view shows); the nearest hour supplies the weather.
    solar_time = chosen.solar_time.copy()
    is_now = np.ones(len(solar_time), dtype=bool)
    if mode == "instant":
        is_now = _nearest_hour(solar_time) % 24 == hour
        solar_time[is_now] = float(hour)
    elevation, azimuth = sun.sun_position(scene.origin_lat, chosen.day_of_year, solar_time)
    direct, sky, _ = sun.plane_of_array(
        elevation, azimuth, 0.0, 180.0, chosen.dni, chosen.dhi, chosen.ghi, 0.0
    )
    usable_hours = (elevation > 0) & ((direct > 0) | (sky > 0))
    directions = sun.sun_direction(elevation, azimuth)

    points, size, origins, prisms, inside, obstructed = _prepare(scene, cell_size_m)
    visible_sky = sky_visibility(origins, prisms)
    count = len(points)
    direct_sum, sky_sum, blocked_hours = np.zeros(count), np.zeros(count), np.zeros(count)
    path_full, path_got = 0.0, np.zeros(count)
    considered = 0
    for t in np.flatnonzero(usable_hours):
        blocked = _blocked(origins, prisms, inside, directions[t]) if direct[t] > 0 else None
        got_direct = np.full(count, direct[t])
        if blocked is not None:
            got_direct[blocked] = 0.0
        got_sky = sky[t] * visible_sky
        if mode == "instant":
            path_full += direct[t] + sky[t]
            path_got += got_direct + got_sky
        if not is_now[t]:
            continue
        considered += 1
        direct_sum += got_direct
        sky_sum += got_sky
        if blocked is not None:
            blocked_hours += blocked

    metric = _METRIC[mode]
    if mode == "instant":
        values = direct_sum + sky_sum
        direct_out, sky_out = direct_sum, sky_sum
    else:
        values = (direct_sum + sky_sum) / 1000.0
        direct_out = direct_sum / max(1, considered)
        sky_out = sky_sum / max(1, considered)

    cells = []
    for i, (x, y) in enumerate(points):
        lng, lat = scene.to_lnglat(float(x), float(y))
        cell = {
            "x": round(float(x), 3),
            "y": round(float(y), 3),
            "lat": lat,
            "lng": lng,
            metric: round(float(values[i]), 2),
            "shadowFactor": round(float(blocked_hours[i] / considered), 4) if considered else 0.0,
            "skyVisibility": round(float(visible_sky[i]), 4),
        }
        if mode in ("instant", "day"):
            cell["directWm2"] = round(float(direct_out[i]), 1)
            cell["diffuseWm2"] = round(float(sky_out[i]), 1)
        if mode == "instant" and path_full > 0:
            cell["pathLoss"] = round(float(np.clip(1 - path_got[i] / path_full, 0, 1)), 4)
        if obstructed[i]:
            cell["obstructed"] = True
        cells.append(cell)

    usable = ~obstructed if (~obstructed).any() else np.ones(count, dtype=bool)
    stat_values = values[usable] if count else np.zeros(1)
    roof_area = _polygon_area(scene.roof)
    return {
        "mode": mode,
        "date": day.isoformat() if day else None,
        "hour": hour,
        "weatherSource": weather.source,
        "gridCellSizeM": round(size, 3),
        "originLat": scene.origin_lat,
        "originLng": scene.origin_lng,
        "cells": cells,
        "stats": {
            "min": round(float(stat_values.min()), 2),
            "max": round(float(stat_values.max()), 2),
            "avg": round(float(stat_values.mean()), 2),
            "metric": metric,
            "roofAreaM2": round(roof_area, 1),
            "usableAreaM2": round(min(roof_area, float((~obstructed).sum()) * size * size), 1),
            "cellCount": int(usable.sum()) if count else 0,
            "requestedGridCellSizeM": cell_size_m,
        },
    }


def day_timeline(
    scene: ShadowScene,
    weather: HourlyWeather,
    *,
    day: date,
    cell_size_m: float = 1.0,
    from_hour: float = 5.0,
    to_hour: float = 19.0,
    step_minutes: int = 15,
) -> dict:
    """Shade on every roof cell at each time step of one day, for playback."""
    day_number = day_of_year_for(day)
    chosen = weather.select(weather.day_of_year == day_number)
    points, size, origins, prisms, inside, obstructed = _prepare(scene, cell_size_m)
    visible_sky = sky_visibility(origins, prisms)

    step = step_minutes / 60.0
    times = np.arange(from_hour, to_hour + 1e-9, step)
    elevation, azimuth = sun.sun_position(scene.origin_lat, day_number, times)
    directions = sun.sun_direction(elevation, azimuth)
    hour_of_row = _nearest_hour(chosen.solar_time)

    frames = []
    for t, time_hr in enumerate(times):
        up = elevation[t] > 0
        rows = np.flatnonzero(hour_of_row == int(_nearest_hour(time_hr))) if up else []
        direct = sky = 0.0
        if len(rows):
            r = rows[0]
            direct_value, sky_value, _ = sun.plane_of_array(
                elevation[t], azimuth[t], 0.0, 180.0, chosen.dni[r], chosen.dhi[r], chosen.ghi[r], 0.0
            )
            direct, sky = max(0.0, float(direct_value)), max(0.0, float(sky_value))
        blocked = (
            _blocked(origins, prisms, inside, directions[t])
            if up
            else np.zeros(len(points), dtype=bool)
        )
        frames.append(
            {
                "timeHr": round(float(time_hr), 4),
                "sunElevationDeg": round(float(elevation[t]), 2),
                "sunAzimuthDeg": round(float(azimuth[t]), 2),
                "blocked": "".join("1" if b else "0" for b in blocked),
                "directWm2": [0 if b else round(direct) for b in blocked],
                "diffuseWm2": [round(float(sky * v)) for v in visible_sky],
                "referenceWm2": round(direct + sky),
            }
        )

    cells = []
    for i, (x, y) in enumerate(points):
        cell = {"x": round(float(x), 3), "y": round(float(y), 3)}
        if obstructed[i]:
            cell["obstructed"] = True
        cells.append(cell)
    return {
        "date": day.isoformat(),
        "weatherSource": weather.source,
        "gridCellSizeM": round(size, 3),
        "originLat": scene.origin_lat,
        "originLng": scene.origin_lng,
        "cells": cells,
        "frames": frames,
    }
