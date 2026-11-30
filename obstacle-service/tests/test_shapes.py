"""Shaping ragged outlines. Pure geometry: no models, no network."""
import math
import random
from dataclasses import replace
from io import BytesIO
from itertools import pairwise
from pathlib import Path

import pytest
from affine import Affine
from PIL import Image
from shapely.affinity import rotate
from shapely.geometry import Polygon, box, shape

from obstacle_service.ensemble import Ensemble
from obstacle_service.geometry import geometry_to_pixels, pixel_polygon_to_geojson
from obstacle_service.satellite_frame import Frame
from obstacle_service.settings import get_settings
from obstacle_service.shapes import CIRCLE_POINTS, shape_outline, wall_angle


def ragged(polygon: Polygon, wobble: float = 0.8, step: float = 4.0, seed: int = 7) -> Polygon:
    """The outline as a mask would draw it: many points, each nudged a little."""
    rng = random.Random(seed)
    points = []
    for (x1, y1), (x2, y2) in pairwise(polygon.exterior.coords):
        n = max(1, int(math.hypot(x2 - x1, y2 - y1) / step))
        for i in range(n):
            t = i / n
            points.append((x1 + (x2 - x1) * t + rng.uniform(-wobble, wobble), y1 + (y2 - y1) * t + rng.uniform(-wobble, wobble)))
    result = Polygon(points)
    assert result.is_valid
    return result


def corner_angles(polygon: Polygon) -> list[float]:
    ring = list(polygon.exterior.coords)[:-1]
    angles = []
    for i, (x, y) in enumerate(ring):
        ax, ay = ring[i - 1]
        bx, by = ring[(i + 1) % len(ring)]
        a, b = math.atan2(ay - y, ax - x), math.atan2(by - y, bx - x)
        turn = math.degrees(a - b) % 360
        angles.append(min(turn, 360 - turn))
    return angles


def side_lengths(polygon: Polygon) -> list[float]:
    return [math.dist(p, q) for p, q in pairwise(polygon.exterior.coords)]


def direction(polygon: Polygon) -> float:
    (x1, y1), (x2, y2) = list(polygon.exterior.coords)[:2]
    return math.degrees(math.atan2(y2 - y1, x2 - x1)) % 90


def assert_same_size_and_place(result: Polygon, outline: Polygon) -> None:
    assert result.area == pytest.approx(outline.area, rel=0.001)
    assert result.centroid.distance(outline.centroid) < 0.01


def test_a_ragged_turned_rectangle_gets_four_right_angles():
    outline = ragged(rotate(box(100, 100, 180, 140), 30, origin="center"))
    result, name = shape_outline(outline)
    assert name == "rectangle"
    assert len(result.exterior.coords) == 5
    assert corner_angles(result) == pytest.approx([90, 90, 90, 90])
    assert min(abs(direction(result) - 30), abs(direction(result) - 120)) < 3
    assert_same_size_and_place(result, outline)


def test_a_nearly_square_outline_gets_equal_sides():
    outline = ragged(box(0, 0, 60, 56))
    result, name = shape_outline(outline)
    assert name == "square"
    assert side_lengths(result) == pytest.approx([side_lengths(result)[0]] * 4)
    assert_same_size_and_place(result, outline)


def test_a_rounded_off_square_is_still_a_square():
    outline = box(8, 8, 52, 52).buffer(8)  # 60 x 60 with round corners
    assert shape_outline(outline)[1] == "square"


def test_a_ragged_round_outline_becomes_a_circle():
    outline = ragged(Polygon([(50 + 30 * math.cos(a / 40 * math.tau), 50 + 30 * math.sin(a / 40 * math.tau)) for a in range(40)]))
    result, name = shape_outline(outline)
    assert name == "circle"
    assert len(result.exterior.coords) == CIRCLE_POINTS + 1
    radii = [math.dist(p, (result.centroid.x, result.centroid.y)) for p in result.exterior.coords]
    assert radii == pytest.approx([radii[0]] * len(radii))
    assert_same_size_and_place(result, outline)


@pytest.mark.parametrize("turn", [0, 25, 61])
def test_a_ragged_l_shape_gets_six_right_angled_corners(turn):
    l_shape = Polygon([(0, 0), (100, 0), (100, 40), (40, 40), (40, 100), (0, 100)])
    outline = ragged(rotate(l_shape, turn, origin="center"))
    result, name = shape_outline(outline)
    assert name == "right_angled"
    assert len(result.exterior.coords) == 7
    assert corner_angles(result) == pytest.approx([90] * 6)
    assert result.intersection(outline).area / result.union(outline).area > 0.9
    assert_same_size_and_place(result, outline)


def test_an_outline_like_no_clean_shape_is_left_as_detected():
    star = Polygon(
        [(50 + r * math.cos(i / 10 * math.tau), 50 + r * math.sin(i / 10 * math.tau)) for i, r in zip(range(10), [50, 12] * 5, strict=True)]
    )
    result, name = shape_outline(star)
    assert name == "detected" and result.equals(star)


def test_broken_geometry_is_returned_untouched():
    bow_tie = Polygon([(0, 0), (10, 10), (10, 0), (0, 10)])
    for bad in (bow_tie, Polygon()):
        result, name = shape_outline(bad)
        assert name == "detected" and result is bad


def test_wall_angle_is_the_direction_most_of_the_roof_runs_along():
    roof = rotate(Polygon([(0, 0), (300, 0), (300, 150), (180, 190), (0, 150)]), 20, origin=(0, 0))
    assert wall_angle(roof) == pytest.approx(20, abs=0.5)
    assert wall_angle(None) is None and wall_angle(Polygon()) is None


@pytest.mark.parametrize(("obstacle_turn", "expected"), [(28, 20), (50, 50)])
def test_an_obstacle_follows_the_walls_only_when_it_is_close_to_them(obstacle_turn, expected):
    outline = rotate(box(0, 0, 80, 40), obstacle_turn, origin="center")
    result, _ = shape_outline(outline, roof_angle=20.0)
    assert min(abs(direction(result) - expected), abs(direction(result) - expected - 90), abs(direction(result) - expected + 90)) < 0.5


# --- through detect() ----------------------------------------------------------------------------------------------------------------------


def _mercator_frame(width: int = 200) -> Frame:
    out = BytesIO()
    Image.new("RGB", (width, width), (90, 90, 90)).save(out, format="PNG")
    # 0.15 m per pixel, near Hyderabad
    return Frame(png_bytes=out.getvalue(), transform=Affine(0.15, 0, 8_737_000.0, 0, -0.15, 1_965_000.0), width=width, height=width, epsg=3857)


def _detect(monkeypatch, outline: Polygon, **changes):
    frame = _mercator_frame()
    roof = pixel_polygon_to_geojson(box(5, 5, 195, 195), frame, simplify_px=0)
    monkeypatch.setattr(Ensemble, "_load", lambda self: [0])
    monkeypatch.setattr(Ensemble, "_predict_one", staticmethod(lambda model, image, s: [(outline, 0.9)]))
    ensemble = Ensemble([Path("fake.pt")])
    return ensemble.detect(roof, frame=frame, settings=replace(get_settings(), **changes)), frame


def test_detect_returns_the_clean_shape_and_counts_it(monkeypatch):
    outline = ragged(box(40, 50, 110, 95))
    result, frame = _detect(monkeypatch, outline, shape_outlines=True)
    obstacle = result.obstacles[0]
    assert obstacle.shape == "rectangle" and result.stats["shapes"] == {"rectangle": 1}
    pixels = geometry_to_pixels(shape(obstacle.polygon), frame)
    assert len(pixels.exterior.coords) == 5
    assert corner_angles(pixels) == pytest.approx([90] * 4, abs=0.01)
    assert pixels.area == pytest.approx(outline.area, rel=0.001)


def test_a_small_circle_keeps_all_its_corners_on_the_map(monkeypatch):
    outline = Polygon([(80 + 12 * math.cos(a / 30 * math.tau), 80 + 12 * math.sin(a / 30 * math.tau)) for a in range(30)])
    result, _ = _detect(monkeypatch, outline, shape_outlines=True)
    obstacle = result.obstacles[0]
    assert obstacle.shape == "circle"
    assert len(obstacle.polygon["coordinates"][0]) == CIRCLE_POINTS + 1


def test_switching_shaping_off_returns_what_the_model_drew(monkeypatch):
    outline = ragged(box(40, 50, 110, 95))
    result, frame = _detect(monkeypatch, outline, shape_outlines=False)
    obstacle = result.obstacles[0]
    assert obstacle.shape == "detected"
    drawn = geometry_to_pixels(shape(obstacle.polygon), frame)
    assert len(drawn.exterior.coords) > 5
    assert drawn.symmetric_difference(outline.simplify(1.0, preserve_topology=True)).area < 0.01


@pytest.mark.parametrize("value", ["0", "false", "off"])
def test_the_switch_is_read_from_the_environment(monkeypatch, value):
    assert get_settings().shape_outlines is True
    monkeypatch.setenv("OBSTACLE_SHAPE_OUTLINES", value)
    assert get_settings().shape_outlines is False
