"""Turns a check's saved data into the shapes the shadow maths works on.

Inputs: the assessment's boundary and panel layout, and the obstacles
currently applied to the site. Output: roof-local metres (x east, y north,
z up) around the average of the boundary's corners. This is the same frame
the 3D viewer builds in the browser (frontend/components/solar-viewer), so
heat-map cells line up with what is drawn.
"""

import logging
import math
from dataclasses import dataclass, field

import numpy as np
from shapely.geometry import Polygon, shape

from solarfit.packs import config_pack
from solarfit.shadow import settings
from solarfit.shadow.geometry import Prism

logger = logging.getLogger(__name__)

METERS_PER_DEG_LAT = 111_320.0


@dataclass(frozen=True)
class ScenePanel:
    index: int  # position in the saved layout's panel list
    corner: np.ndarray  # low-left corner (3,)
    across: np.ndarray  # along the low edge (3,)
    up: np.ndarray  # from the low edge to the high edge (3,)
    tilt_deg: float
    facing_deg: float
    racked: bool  # stands on legs, so it can shade other panels

    def sample_points(self) -> np.ndarray:
        return np.array(
            [self.corner + a * self.across + b * self.up for a, b in settings.PANEL_SAMPLE_POINTS]
        )


@dataclass(frozen=True)
class SceneObstacle:
    id: str
    type: str | None
    height_m: float
    prism: Prism


@dataclass
class ShadowScene:
    origin_lat: float
    origin_lng: float
    roof: np.ndarray  # (N, 2)
    obstacles: list[SceneObstacle] = field(default_factory=list)
    panels: list[ScenePanel] = field(default_factory=list)
    total_panels: int = 0
    sloped_panels: int = 0
    covered_panels: int = 0
    misaligned_panels: int = 0

    def to_local(self, lng: float, lat: float) -> tuple[float, float]:
        per_degree_lng = METERS_PER_DEG_LAT * math.cos(math.radians(self.origin_lat))
        return (
            (lng - self.origin_lng) * per_degree_lng,
            (lat - self.origin_lat) * METERS_PER_DEG_LAT,
        )

    def to_lnglat(self, x: float, y: float) -> tuple[float, float]:
        per_degree_lng = METERS_PER_DEG_LAT * math.cos(math.radians(self.origin_lat))
        return (
            self.origin_lng + x / per_degree_lng,
            self.origin_lat + y / METERS_PER_DEG_LAT,
        )


def outline(geojson: dict | None) -> list[tuple[float, float]] | None:
    """The exterior (lng, lat) corners of a GeoJSON polygon, closing point
    removed; for a multi-polygon, the largest part. None if unusable."""
    if not geojson:
        return None
    try:
        geometry = shape(geojson)
    except Exception:
        logger.warning("Unreadable geometry skipped in shadow analysis", exc_info=True)
        return None
    if geometry.geom_type == "MultiPolygon":
        geometry = max(geometry.geoms, key=lambda part: part.area)
    if geometry.geom_type != "Polygon" or geometry.is_empty or geometry.area <= 0:
        return None
    ring = [(float(c[0]), float(c[1])) for c in geometry.exterior.coords]
    if len(ring) > 1 and ring[0] == ring[-1]:
        ring = ring[:-1]
    return ring if len(ring) >= 3 else None


def distinct_obstacles(obstacles: list[dict]) -> list[dict]:
    """Drops an obstacle saved twice (same type, same outline), keeping the
    first: it is one object on the roof."""
    seen: set[tuple] = set()
    kept = []
    for obstacle in obstacles:
        corners = outline(obstacle.get("bounding_polygon"))
        if corners is not None:
            # 7 decimals of a degree is about a centimetre.
            points = sorted((round(lng, 7), round(lat, 7)) for lng, lat in corners)
            key = (obstacle.get("type"), tuple(points))
            if key in seen:
                continue
            seen.add(key)
        kept.append(obstacle)
    return kept


def _panel_from_layout(index: int, entry: dict, scene: ShadowScene) -> tuple[ScenePanel, bool] | None:
    """(panel, misaligned) from one saved layout entry."""
    corners = entry.get("corners") or []
    if len(corners) < 4:
        return None
    plan = np.array([scene.to_local(lng, lat) for lng, lat in corners[:4]])
    tilt_deg = float(entry.get("tiltDeg") or 0.0)

    azimuth = entry.get("azimuthDeg")
    if azimuth is None:
        edge = plan[1] - plan[0]
        # The ring runs up-slope from corner 0 to corner 1.
        azimuth = math.degrees(math.atan2(-edge[0], -edge[1])) % 360
    facing_deg = float(azimuth)
    facing = np.array([math.sin(math.radians(facing_deg)), math.cos(math.radians(facing_deg))])
    sideways = np.array([facing[1], -facing[0]])

    # The two corners furthest towards the facing side form the low edge.
    order = np.argsort(plan @ facing)
    high, low = order[:2], order[2:]
    low = low[np.argsort(plan[low] @ sideways)]
    high = high[np.argsort(plan[high] @ sideways)]

    run = float(plan[low].mean(axis=0) @ facing - plan[high].mean(axis=0) @ facing)
    if run <= 0.01 or np.linalg.norm(plan[low[1]] - plan[low[0]]) <= 0.01:
        return None

    racked = entry.get("segmentIndex") is None
    base = config_pack.get_rack_front_leg_m() if racked else settings.FLUSH_CLEARANCE_M
    rise = run * math.tan(math.radians(min(tilt_deg, 60.0))) if racked else 0.0

    corner = np.array([*plan[low[0]], base])
    across = np.array([*plan[low[1]], base]) - corner
    up = np.array([*plan[high[0]], base + rise]) - corner

    edge = plan[1] - plan[0]
    angle = math.degrees(math.atan2(edge[0], edge[1])) - (facing_deg + 180)
    off_axis = abs((angle + 90) % 180 - 90)  # either direction along the slope is fine
    misaligned = off_axis > settings.MISALIGNED_PANEL_DEG

    return ScenePanel(index, corner, across, up, tilt_deg, facing_deg, racked), misaligned


def build_scene(
    boundary: dict,
    panel_layout: dict | None,
    obstacles: list[dict],
    *,
    obstacle_heights_m: dict[str, float],
    default_obstacle_height_m: float,
) -> ShadowScene | None:
    """None when there is no usable roof boundary.

    `obstacles` is a list of {"id", "type", "bounding_polygon"} dicts. Panels
    on sloped roof planes, and panels lying under an obstacle, are counted but
    not included in `panels`.
    """
    ring = outline(boundary)
    if ring is None:
        return None
    origin_lng = sum(lng for lng, _lat in ring) / len(ring)
    origin_lat = sum(lat for _lng, lat in ring) / len(ring)
    scene = ShadowScene(origin_lat, origin_lng, np.empty((0, 2)))
    scene.roof = np.array([scene.to_local(lng, lat) for lng, lat in ring])

    footprints: list[Polygon] = []
    for obstacle in distinct_obstacles(obstacles):
        corners = outline(obstacle.get("bounding_polygon"))
        if corners is None:
            continue
        polygon = [scene.to_local(lng, lat) for lng, lat in corners]
        height = obstacle_heights_m.get(obstacle.get("type") or "", default_obstacle_height_m)
        scene.obstacles.append(
            SceneObstacle(str(obstacle.get("id")), obstacle.get("type"), height, Prism(polygon, height))
        )
        footprints.append(Polygon(polygon).buffer(0))

    entries = (panel_layout or {}).get("panels") or []
    for index, entry in enumerate(entries):
        built = _panel_from_layout(index, entry, scene)
        if built is None:
            continue
        panel, misaligned = built
        scene.total_panels += 1
        # A segment index means the panel lies on that roof plane, so its tilt
        # is the roof's own slope.
        if not panel.racked and panel.tilt_deg > settings.SLOPED_ROOF_LIMIT_DEG:
            scene.sloped_panels += 1
            continue
        plan = Polygon(
            [
                panel.corner[:2],
                (panel.corner + panel.across)[:2],
                (panel.corner + panel.across + panel.up)[:2],
                (panel.corner + panel.up)[:2],
            ]
        )
        covered = sum(plan.intersection(footprint).area for footprint in footprints)
        if covered > settings.OBSTACLE_OVERLAP_LIMIT * plan.area:
            scene.covered_panels += 1
            continue
        scene.misaligned_panels += int(misaligned)
        scene.panels.append(panel)
    return scene
