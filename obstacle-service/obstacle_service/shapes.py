"""Turns a model's ragged outline into the shape it stands for: a circle, a square, a rectangle, or straight sides meeting at right angles.

Pure geometry, no models, no network. Works in the picture's PIXEL space, where one unit is the same distance both ways (Web Mercator, see
satellite_frame.py), so a right angle or a circle made here is still one on the map.

Every clean shape keeps the detected outline's area and centre: an obstacle neither grows nor shrinks, only its edge is tidied.
"""
from __future__ import annotations

import logging
import math
from itertools import pairwise

from shapely.affinity import rotate, scale, translate
from shapely.geometry import Polygon, box
from shapely.geometry.base import BaseGeometry

logger = logging.getLogger(__name__)

# "Overlap" is intersection over union between a candidate shape and the detected outline (1.0 = identical).
#: A circle needs at least this overlap AND to beat the rectangle by the margin (a rounded-off square scores well on both).
CIRCLE_MIN_OVERLAP = 0.82
CIRCLE_MARGIN = 0.03
RECTANGLE_MIN_OVERLAP = 0.80
#: A rectangle whose short side is at least this share of its long side is a square.
SQUARE_MIN_RATIO = 0.85
RIGHT_ANGLED_MIN_OVERLAP = 0.75
#: When no right-angled outline is good enough, a rectangle this close is still used; anything worse keeps the detected outline.
FALLBACK_RECTANGLE_MIN_OVERLAP = 0.75
#: An obstacle within this many degrees of the building's walls is turned to follow them.
WALL_SNAP_DEG = 15.0
CIRCLE_POINTS = 24
#: How coarsely the outline is simplified before squaring it, as shares of its typical size (sqrt of the area). Each is tried.
_STEP_TOLERANCES = (0.04, 0.07, 0.10, 0.14)
#: Among results this close to the best overlap, the one with the fewest corners wins.
_SIMPLER_MARGIN = 0.02
#: Roof edges within this many degrees of each other count as one wall direction.
_SAME_DIRECTION_DEG = 10.0


def _apart(a: float, b: float) -> float:
    """Signed angle from direction `b` to direction `a` when directions 90 degrees apart are the same (-45..45)."""
    return (a - b + 45.0) % 90.0 - 45.0


def _edges(polygon: Polygon) -> list[tuple[float, float]]:
    """(direction in degrees modulo 90, length) of every edge of the outer ring."""
    found = []
    for (x1, y1), (x2, y2) in pairwise(polygon.exterior.coords):
        length = math.hypot(x2 - x1, y2 - y1)
        if length > 1e-9:
            found.append((math.degrees(math.atan2(y2 - y1, x2 - x1)) % 90.0, length))
    return found


def wall_angle(roof: BaseGeometry | None) -> float | None:
    """The direction (degrees modulo 90) that most of the roof outline's length runs along, or None when there is no usable outline."""
    if roof is None or roof.is_empty:
        return None
    if roof.geom_type != "Polygon":
        parts = [g for g in getattr(roof, "geoms", []) if g.geom_type == "Polygon"]
        if not parts:
            return None
        roof = max(parts, key=lambda g: g.area)
    edges = _edges(roof)
    if not edges:
        return None

    def support(direction: float) -> float:
        return sum(length for angle, length in edges if abs(_apart(angle, direction)) <= _SAME_DIRECTION_DEG)

    main = max((angle for angle, _ in edges), key=support)
    near = [(_apart(angle, main), length) for angle, length in edges if abs(_apart(angle, main)) <= _SAME_DIRECTION_DEG]
    return (main + sum(turn * length for turn, length in near) / sum(length for _, length in near)) % 90.0


def _overlap(a: Polygon, b: Polygon) -> float:
    inter = a.intersection(b).area
    union = a.area + b.area - inter
    return inter / union if union > 0 else 0.0


def _fitted(candidate: Polygon, like: Polygon) -> Polygon:
    """`candidate` resized about its centre to `like`'s area and moved onto `like`'s centre."""
    factor = math.sqrt(like.area / candidate.area)
    resized = scale(candidate, factor, factor, origin=candidate.centroid)
    return translate(resized, like.centroid.x - resized.centroid.x, like.centroid.y - resized.centroid.y)


def _circle(like: Polygon) -> Polygon:
    n = CIRCLE_POINTS
    radius = math.sqrt(2.0 * like.area / (n * math.sin(2.0 * math.pi / n)))  # the n-sided polygon itself has the outline's area
    cx, cy = like.centroid.x, like.centroid.y
    return Polygon([(cx + radius * math.cos(2.0 * math.pi * i / n), cy + radius * math.sin(2.0 * math.pi * i / n)) for i in range(n)])


def _squared_off(turned: Polygon, tolerance: float) -> Polygon | None:
    """`turned` (already lined up with the axes) redrawn with only horizontal and vertical sides, or None if that is not possible."""
    rough = turned.simplify(tolerance, preserve_topology=True)
    if rough.is_empty or rough.geom_type != "Polygon":
        return None
    edges = []  # (is horizontal, its y if horizontal else its x, length along that axis)
    for (x1, y1), (x2, y2) in pairwise(rough.exterior.coords):
        flat = abs(x2 - x1) >= abs(y2 - y1)
        edges.append((flat, (y1 + y2) / 2 if flat else (x1 + x2) / 2, abs(x2 - x1) if flat else abs(y2 - y1)))
    # Start where the direction changes, so a side split across the ring's start is joined back together.
    start = next((i for i in range(len(edges)) if edges[i][0] != edges[i - 1][0]), None)
    if start is None:
        return None
    sides: list[list] = []  # [is horizontal, weighted sum, total weight]
    for flat, position, length in edges[start:] + edges[:start]:
        weight = max(length, 1e-9)
        if sides and sides[-1][0] == flat:
            sides[-1][1] += position * weight
            sides[-1][2] += weight
        else:
            sides.append([flat, position * weight, weight])
    if len(sides) < 4:
        return None
    corners = []
    for here, following in zip(sides, sides[1:] + sides[:1], strict=True):
        a, b = here[1] / here[2], following[1] / following[2]
        corners.append((b, a) if here[0] else (a, b))
    result = Polygon(corners)
    return result if result.is_valid and result.area > 0 else None


def _right_angled(turned: Polygon) -> tuple[Polygon | None, float]:
    """The simplest good right-angled outline of `turned`, with its overlap."""
    size = math.sqrt(turned.area)
    found = []
    for share in _STEP_TOLERANCES:
        candidate = _squared_off(turned, share * size)
        if candidate is not None:
            candidate = _fitted(candidate, turned)
            found.append((_overlap(candidate, turned), candidate))
    if not found:
        return None, 0.0
    best = max(value for value, _ in found)
    value, candidate = min(
        (item for item in found if item[0] >= best - _SIMPLER_MARGIN), key=lambda item: (len(item[1].exterior.coords), -item[0])
    )
    return candidate, value


def _shape(outline: Polygon, roof_angle: float | None) -> tuple[Polygon, str] | None:
    sides = list(outline.minimum_rotated_rectangle.exterior.coords)
    (x1, y1), (x2, y2) = sides[0], sides[1]
    angle = math.degrees(math.atan2(y2 - y1, x2 - x1)) % 90.0
    if roof_angle is not None and abs(_apart(angle, roof_angle)) <= WALL_SNAP_DEG:
        angle = roof_angle
    centre = (outline.centroid.x, outline.centroid.y)
    turned = rotate(outline, -angle, origin=centre)  # lined up with the axes

    def back(polygon: Polygon) -> Polygon:
        return rotate(polygon, angle, origin=centre)

    min_x, min_y, max_x, max_y = turned.bounds
    rectangle = _fitted(box(min_x, min_y, max_x, max_y), turned)
    rectangle_overlap = _overlap(rectangle, turned)

    circle = _circle(outline)
    circle_overlap = _overlap(circle, outline)
    if circle_overlap >= CIRCLE_MIN_OVERLAP and circle_overlap >= rectangle_overlap + CIRCLE_MARGIN:
        return circle, "circle"

    def as_rectangle() -> tuple[Polygon, str]:
        width, length = max_x - min_x, max_y - min_y
        if min(width, length) >= SQUARE_MIN_RATIO * max(width, length):
            half = math.sqrt(turned.area) / 2
            cx, cy = turned.centroid.x, turned.centroid.y
            return back(box(cx - half, cy - half, cx + half, cy + half)), "square"
        return back(rectangle), "rectangle"

    if rectangle_overlap >= RECTANGLE_MIN_OVERLAP:
        return as_rectangle()
    squared, squared_overlap = _right_angled(turned)
    if squared is not None and squared_overlap >= RIGHT_ANGLED_MIN_OVERLAP:
        if len(squared.exterior.coords) == 5:  # four corners
            return back(squared), "rectangle"
        return back(squared), "right_angled"
    if rectangle_overlap >= FALLBACK_RECTANGLE_MIN_OVERLAP:
        return as_rectangle()
    return None


def shape_outline(outline: Polygon, roof_angle: float | None = None) -> tuple[Polygon, str]:
    """(shape, name) for a detected outline: "circle", "square", "rectangle", "right_angled", or the outline itself as "detected" when no
    clean shape is close enough. `roof_angle` is wall_angle() of the roof, in the same coordinates. Never raises."""
    try:
        if outline.geom_type != "Polygon" or outline.is_empty or not outline.is_valid or outline.area <= 0:
            return outline, "detected"
        found = _shape(Polygon(outline.exterior), roof_angle)
    except Exception:  # noqa: BLE001 - tidying must never cost a detection
        logger.warning("could not shape an outline - keeping it as detected", exc_info=True)
        found = None
    return found if found is not None else (outline, "detected")
