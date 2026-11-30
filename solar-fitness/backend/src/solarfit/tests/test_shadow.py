"""Shadow analysis (solarfit/shadow/) and its endpoints.

Geometry is checked against independent answers (brute-force ray marching,
the closed-form row-shadow fraction) rather than against itself. No test
reaches PVGIS: weather comes from the clear-sky model or a fake client.
"""

import math
from datetime import date
from types import SimpleNamespace
from unittest.mock import patch

import httpx
import numpy as np
import pytest
from fastapi.testclient import TestClient

from solarfit.db import get_session
from solarfit.main import app
from solarfit.packs import config_pack
from solarfit.providers.solar_api import MaskVectorization, SolarApiResult
from solarfit.shadow import analyse_shading, build_scene, settings, sun, weather
from solarfit.shadow.geometry import Prism, RowOccluders, sky_visibility
from solarfit.shadow.heatmap import day_timeline, irradiance_grid, sample_roof_grid
from solarfit.shadow.scene import METERS_PER_DEG_LAT

LAT, LNG = 17.385, 78.4867
CLEAR = weather.clear_sky_year(LAT)
HEIGHTS = {"water_tank": 2.0, "vent": 3.0}


def _lnglat(x: float, y: float) -> list[float]:
    return [
        LNG + x / (METERS_PER_DEG_LAT * math.cos(math.radians(LAT))),
        LAT + y / METERS_PER_DEG_LAT,
    ]


def _ring(x0, y0, x1, y1) -> list[list[float]]:
    return [_lnglat(x0, y0), _lnglat(x1, y0), _lnglat(x1, y1), _lnglat(x0, y1), _lnglat(x0, y0)]


def _polygon(x0, y0, x1, y1) -> dict:
    return {"type": "Polygon", "coordinates": [_ring(x0, y0, x1, y1)]}


ROOF = _polygon(-10, -10, 10, 10)


def _obstacle(x, y, side=1.5, kind="water_tank", ident="o1") -> dict:
    h = side / 2
    return {"id": ident, "type": kind, "bounding_polygon": _polygon(x - h, y - h, x + h, y + h)}


def _panel(cx, cy, *, tilt=15.0, azimuth=180.0, segment=None, run=1.8, width=1.0) -> dict:
    """A south-facing footprint saved the way pack_panels() saves one: the
    ring's first edge runs up-slope (towards the north)."""
    x0, x1, y0, y1 = cx - width / 2, cx + width / 2, cy - run / 2, cy + run / 2
    return {
        "corners": [_lnglat(x1, y0), _lnglat(x1, y1), _lnglat(x0, y1), _lnglat(x0, y0)],
        "tiltDeg": tilt,
        "azimuthDeg": azimuth,
        "segmentIndex": segment,
    }


def _scene(panels=(), obstacles=(), boundary=ROOF):
    return build_scene(
        boundary,
        {"panels": list(panels)},
        list(obstacles),
        obstacle_heights_m=HEIGHTS,
        default_obstacle_height_m=0.8,
    )


def test_racked_panels_stand_at_the_rack_height_and_flush_ones_stay_down():
    scene = _scene(panels=[_panel(-3, 0), _panel(3, 0, tilt=5.0, segment=0)])
    racked, flush = scene.panels

    assert config_pack.get_rack_front_leg_m() == 1.2
    assert racked.corner[2] == pytest.approx(1.2)
    assert (racked.corner + racked.up)[2] > 1.2  # the far edge is higher still
    assert flush.corner[2] == pytest.approx(settings.FLUSH_CLEARANCE_M)


# --------------------------------------------------------------------- sun


def test_noon_sun_stands_south_in_winter_and_morning_sun_east():
    elevation, azimuth = sun.sun_position(LAT, 355, 12.0)
    assert elevation == pytest.approx(90 - LAT - 23.45, abs=0.2)
    assert azimuth == pytest.approx(180.0, abs=0.5)
    _, morning = sun.sun_position(LAT, 80, 8.0)
    assert 60 < morning < 120


# ---------------------------------------------------------------- geometry


def _march(origin, direction, polygon, height, steps=4000) -> bool:
    """Brute force: walk the ray and look for a point inside the block."""
    reach = (height - origin[2]) / direction[2]
    if reach <= 0:
        return False
    t = np.linspace(0, reach, steps)[:, None]
    points = origin + direction * t
    return bool(Prism(polygon, height).contains(points[:, :2]).any())


def test_obstacle_ray_test_agrees_with_walking_the_ray():
    polygon = [(-1.0, -0.5), (1.5, -0.8), (1.0, 1.2), (0.2, 0.3), (-1.2, 1.0)]  # concave
    prism = Prism(polygon, 2.0)
    rng = np.random.default_rng(7)
    origins = np.column_stack([rng.uniform(-6, 6, (300, 2)), np.full(300, 0.2)])
    for elevation, azimuth in [(8, 100), (25, 180), (40, 250), (70, 20)]:
        direction = sun.sun_direction(elevation, azimuth)
        fast = prism.blocks(origins, direction)
        slow = np.array([_march(o, direction, polygon, 2.0) for o in origins])
        # Marching can step over a sliver at a corner; nothing else may differ.
        assert np.count_nonzero(fast != slow) <= 2


def test_nothing_is_blocked_by_a_block_lower_than_the_point_or_a_set_sun():
    prism = Prism([(-1, -1), (1, -1), (1, 1), (-1, 1)], 0.1)
    origins = np.array([[0.0, -3.0, 0.5]])
    assert not prism.blocks(origins, sun.sun_direction(10, 0)).any()
    assert not Prism(prism.polygon, 3.0).blocks(origins, sun.sun_direction(-2, 0)).any()


@pytest.mark.parametrize("elevation", [8.0, 15.0, 25.0, 36.0, 55.0])
@pytest.mark.parametrize("gap", [0.1, 0.5, 1.2])
def test_row_shading_matches_the_closed_form_fraction(elevation, gap):
    """Two long parallel rows, sun square to them: shaded share of the rear
    row is (shadow - gap) / (shadow + plan depth), zero while the shadow is
    shorter than the gap."""
    slant, tilt = 2.0, math.radians(20.0)
    depth, rise = slant * math.cos(tilt), slant * math.sin(tilt)
    front = np.array([[-50.0, 0.0, 0.3]])
    across = np.array([[100.0, 0.0, 0.0]])
    up = np.array([[0.0, depth, rise]])
    s = (np.arange(2000) + 0.5) / 2000
    samples = np.column_stack(
        [np.zeros(2000), depth + gap + s * depth, 0.3 + s * rise]
    )
    rows = RowOccluders(
        samples, np.ones(2000, dtype=int), front, across, up, np.array([0]), 100.0
    )
    shaded = rows.blocks(sun.sun_direction(elevation, 180.0)).mean()

    shadow = rise / math.tan(math.radians(elevation))
    expected = max(0.0, (shadow - gap) / (shadow + depth))
    assert shaded == pytest.approx(expected, abs=0.002)


def _ray_hits_quad(origin, direction, corner, across, up) -> bool:
    """Solve origin + t*direction = corner + a*across + b*up on its own."""
    matrix = np.column_stack([-direction, across, up])
    if abs(np.linalg.det(matrix)) < 1e-12:
        return False
    t, a, b = np.linalg.solve(matrix, origin - corner)
    return bool(t > 1e-4 and 0 <= a <= 1 and 0 <= b <= 1)


def test_row_occluders_agree_with_solving_every_pair_for_every_direction():
    """The compass-sector filing must never drop a hit, whatever way the
    panels face."""
    rng = np.random.default_rng(11)
    quads = 25
    corner = np.column_stack([rng.uniform(-5, 5, (quads, 2)), rng.uniform(0.2, 0.5, quads)])
    heading = rng.uniform(0, 2 * np.pi, quads)
    across = np.column_stack([np.cos(heading), np.sin(heading), np.zeros(quads)]) * 1.05
    up = np.column_stack(
        [-np.sin(heading) * 1.7, np.cos(heading) * 1.7, np.full(quads, 0.5)]
    )
    samples = np.vstack([corner + a * across + b * up for a, b in ((0.5, 0.5), (0.1, 0.9))])
    owner = np.tile(np.arange(quads), 2)
    rows = RowOccluders(samples, owner, corner, across, up, np.arange(quads), 100.0)
    directions = sun.sun_direction(rng.uniform(0.5, 60, 80), rng.uniform(0, 360, 80))

    fast = rows.blocks_many(directions)

    slow = np.array(
        [
            [
                any(
                    _ray_hits_quad(point, d, corner[q], across[q], up[q])
                    for q in range(quads)
                    if q != owner[i]
                )
                for i, point in enumerate(samples)
            ]
            for d in directions
        ]
    )
    assert slow.sum() > 50  # the scene really does shade itself
    np.testing.assert_array_equal(fast, slow)


def test_sky_visibility_next_to_a_long_wall():
    wall = [Prism([(-10, -0.15), (10, -0.15), (10, 0.15), (-10, 0.15)], 4.0)]
    points = np.array([[0, 0.4, 0.05], [0, 4, 0.05], [0, 20, 0.05], [0, 2, 0.05], [0, -2, 0.05]])
    near, mid, far, north, south = sky_visibility(points, wall)
    assert 0.4 < near < 0.65
    assert near < mid < far
    assert north == pytest.approx(south, abs=0.03)
    assert sky_visibility(points, []).min() == 1.0


# ------------------------------------------------------------------- scene


def test_no_boundary_means_no_scene():
    assert _scene(boundary={"type": "Polygon", "coordinates": []}) is None


def test_a_ring_saved_down_slope_gives_the_same_panel():
    entry = _panel(0, 0)
    reversed_entry = {**entry, "corners": entry["corners"][2:] + entry["corners"][:2]}
    a, b = _scene([entry]).panels[0], _scene([reversed_entry]).panels[0]
    np.testing.assert_allclose(a.sample_points(), b.sample_points(), atol=1e-6)
    assert a.up[1] > 0 and a.up[2] > 0  # rises towards the north, faces south


def test_sloped_and_covered_panels_are_counted_but_left_out():
    scene = _scene(
        [_panel(-5, 0, tilt=22.0, segment=0), _panel(0, 0), _panel(5, 0)],
        [_obstacle(5, 0)],
    )
    assert (scene.total_panels, scene.sloped_panels, scene.covered_panels) == (3, 1, 1)
    assert [p.index for p in scene.panels] == [1]


def test_an_obstacle_saved_twice_is_counted_once():
    twice = [_obstacle(0, -3, ident="a"), _obstacle(0, -3, ident="b"), _obstacle(4, 0, ident="c")]
    assert [o.id for o in _scene([_panel(0, 0)], twice).obstacles] == ["a", "c"]


def test_a_footprint_laid_at_the_wrong_angle_is_flagged():
    assert _scene([_panel(0, 0, azimuth=180)]).misaligned_panels == 0
    assert _scene([_panel(0, 0, azimuth=135)]).misaligned_panels == 1


# ---------------------------------------------------------------- analysis


def test_an_open_roof_with_one_row_loses_nothing():
    report = analyse_shading(_scene([_panel(0, 0), _panel(2, 0)]), CLEAR)
    assert report.annual_loss_pct == 0.0
    assert report.affected_panels == 0
    assert len(report.monthly_loss_pct) == 12
    assert report.unshaded_kwh_per_m2 > 1000


def test_a_tank_to_the_south_shades_in_december_and_one_to_the_north_hardly():
    # 3 m tall: a racked panel stands high enough to clear shorter objects.
    south = analyse_shading(_scene([_panel(0, 0)], [_obstacle(0, -2.5, kind="vent")]), CLEAR)
    north = analyse_shading(_scene([_panel(0, 0)], [_obstacle(0, 2.5, kind="vent")]), CLEAR)
    assert south.monthly_loss_pct[11] > 10
    assert north.monthly_loss_pct[11] < south.monthly_loss_pct[11] / 5
    assert south.affected_panels == 1
    assert south.obstacles[0].id == "o1" and south.obstacles[0].loss_pct > 0


def test_a_taller_obstacle_never_loses_less():
    losses = []
    for height in (0.5, 1.0, 2.0, 4.0):
        scene = build_scene(
            ROOF,
            {"panels": [_panel(0, 0)]},
            [_obstacle(0, -3)],
            obstacle_heights_m={"water_tank": height},
            default_obstacle_height_m=0.8,
        )
        losses.append(analyse_shading(scene, CLEAR).annual_loss_pct)
    assert losses == sorted(losses)
    assert losses[-1] > losses[0]


def test_obstacles_are_ranked_by_what_each_costs():
    report = analyse_shading(
        _scene([_panel(0, 0)], [_obstacle(0, 8, ident="far"), _obstacle(0, -2.5, ident="near")]),
        CLEAR,
    )
    assert [o.id for o in report.obstacles] == ["near", "far"]
    # One obstacle's share can never exceed what all of them cost together.
    assert report.obstacles[0].loss_pct <= report.obstacle_loss_pct + 0.01


def test_rows_close_together_shade_each_other_and_rows_far_apart_do_not():
    close = analyse_shading(_scene([_panel(0, -1.0), _panel(0, 1.0)]), CLEAR)
    apart = analyse_shading(_scene([_panel(0, -6.0), _panel(0, 6.0)]), CLEAR)
    assert close.row_loss_pct > 0.3
    assert apart.row_loss_pct == 0.0
    by_index = {p.index: p.loss_pct for p in close.panels}
    assert by_index[0] == 0.0 and by_index[1] > 0  # only the rear (north) row


def test_panels_lying_on_the_roof_plane_do_not_shade_each_other():
    report = analyse_shading(
        _scene([_panel(0, -1.0, tilt=8, segment=0), _panel(0, 1.0, tilt=8, segment=0)]), CLEAR
    )
    assert report.row_loss_pct == 0.0


def test_a_low_sun_costs_less_than_the_time_it_covers():
    """Loss is weighted by sunlight, so an obstacle that only blocks the low
    morning sun costs far less than its share of daylight hours."""
    scene = _scene([_panel(0, 0)], [_obstacle(3.0, 0, side=1.0)])  # due east
    report = analyse_shading(scene, CLEAR)
    grid = irradiance_grid(scene, CLEAR, mode="annual", cell_size_m=1.0)
    beside = min(grid["cells"], key=lambda c: (c["x"] - 1.0) ** 2 + c["y"] ** 2)
    assert 0 < report.annual_loss_pct < 100 * beside["shadowFactor"]


# ----------------------------------------------------------------- heatmap


def test_grid_stays_within_its_cell_budget():
    roof = np.array([(-50, -50), (50, -50), (50, 50), (-50, 50)], dtype=float)
    points, size = sample_roof_grid(roof, 0.25, settings.HEATMAP_MAX_CELLS)
    assert 0 < len(points) <= settings.HEATMAP_MAX_CELLS
    assert size > 0.25


def test_shaded_cells_lose_direct_light_but_keep_sky_light():
    scene = _scene(obstacles=[_obstacle(0, 0, side=2.0)])
    grid = irradiance_grid(
        scene, CLEAR, mode="instant", day=date(2026, 12, 21), hour=9, cell_size_m=1.0
    )
    open_cells = [c for c in grid["cells"] if not c.get("obstructed")]
    shaded = [c for c in open_cells if c["directWm2"] == 0]
    lit = [c for c in open_cells if c["directWm2"] > 0]
    assert shaded and lit
    assert all(c["diffuseWm2"] > 0 for c in shaded)
    # A morning shadow falls west of the obstacle.
    assert sum(c["x"] for c in shaded) / len(shaded) < 0
    assert grid["stats"]["metric"] == "irradianceWm2"


def test_annual_grid_is_darkest_next_to_the_obstacle():
    scene = _scene(obstacles=[_obstacle(0, 0, side=2.0)])
    grid = irradiance_grid(scene, CLEAR, cell_size_m=1.0)
    value = lambda c: c["annualIrradiationKwhM2"]
    usable = [c for c in grid["cells"] if not c.get("obstructed")]
    near = min(usable, key=lambda c: c["x"] ** 2 + (c["y"] - 1.5) ** 2)
    far = max(usable, key=lambda c: c["x"] ** 2 + c["y"] ** 2)
    assert value(near) < value(far)
    assert grid["stats"]["usableAreaM2"] < grid["stats"]["roofAreaM2"]
    assert any(c.get("obstructed") for c in grid["cells"])


@pytest.mark.parametrize("mode", ["day", "monthly"])
def test_day_and_month_views_need_a_date(mode):
    with pytest.raises(ValueError, match="date"):
        irradiance_grid(_scene(), CLEAR, mode=mode)


def test_day_timeline_covers_the_day_and_moves_the_shadow():
    scene = _scene(obstacles=[_obstacle(0, 0, side=2.0)])
    timeline = day_timeline(scene, CLEAR, day=date(2026, 12, 21))
    assert len(timeline["frames"]) == 57  # 05:00 to 19:00 every 15 minutes
    cells = timeline["cells"]

    def shade_centre(hour):
        frame = next(f for f in timeline["frames"] if f["timeHr"] == hour)
        xs = [
            c["x"]
            for c, b in zip(cells, frame["blocked"], strict=True)
            if b == "1" and not c.get("obstructed")
        ]
        return sum(xs) / len(xs)

    assert shade_centre(9.0) < 0 < shade_centre(15.0)


# ----------------------------------------------------------------- weather


def _pvgis_payload() -> dict:
    hours = []
    for ordinal in range(365):
        day = date.fromordinal(date(2015, 1, 1).toordinal() + ordinal)
        for hour in range(24):
            lit = 1 <= hour <= 12
            hours.append(
                {
                    "time(UTC)": f"{day:%Y%m%d}:{hour:02d}00",
                    "G(h)": 500 if lit else 0,
                    "Gb(n)": 600 if lit else 0,
                    "Gd(h)": 100 if lit else 0,
                }
            )
    return {"outputs": {"tmy_hourly": hours}}


def test_pvgis_year_is_fetched_once_then_read_from_the_cache(tmp_path, monkeypatch):
    monkeypatch.setenv("SOLARFIT_TMY_CACHE_DIR", str(tmp_path))
    calls = []

    def handler(request):
        calls.append(str(request.url))
        return httpx.Response(200, json=_pvgis_payload())

    client = httpx.Client(transport=httpx.MockTransport(handler))
    first = weather.get_weather(LAT, LNG, client=client)
    second = weather.get_weather(LAT, LNG, client=client)
    assert first.source == second.source == "pvgis_tmy"
    assert len(calls) == 1 and len(first.dni) == 8760
    assert "lat=17.39" in calls[0] or "lat=17.38" in calls[0]
    # 06:00 UTC at this longitude is late morning to noon in solar time.
    row = (first.day_of_year == 1) & (first.dni > 0)
    assert first.solar_time[row].min() == pytest.approx(1.5 + LNG / 15, abs=0.15)


def test_pvgis_failure_falls_back_to_clear_sky_and_is_not_cached(tmp_path, monkeypatch):
    monkeypatch.setenv("SOLARFIT_TMY_CACHE_DIR", str(tmp_path))
    client = httpx.Client(transport=httpx.MockTransport(lambda _r: httpx.Response(500)))
    assert weather.get_weather(LAT, LNG, client=client).source == "clear_sky"
    assert list(tmp_path.iterdir()) == []


# --------------------------------------------------------------- endpoints


@pytest.fixture
def client(db_session):
    app.dependency_overrides[get_session] = lambda: db_session
    with TestClient(app) as test_client:
        yield test_client
    app.dependency_overrides.clear()


@pytest.fixture
def auth(make_auth_header):
    return make_auth_header(role="customer")


@pytest.fixture
def check_id(client, auth):
    """A real owned check, with the Google lookups it triggers faked."""
    found_nothing = SolarApiResult(status="no_coverage", boundary=None)
    with (
        patch("solarfit.routers.sites.solar_api.resolve_for_address", return_value=found_nothing),
        patch("solarfit.routers.sites.solar_api.resolve_for_location", return_value=found_nothing),
        patch(
            "solarfit.routers.sites.solar_api.extract_roof_polygon_from_mask",
            return_value=MaskVectorization(polygon=None, competing_regions=0),
        ),
    ):
        response = client.post(
            "/app/checks",
            json={"address": "12 Test Road, Hyderabad", "lat": LAT, "lng": LNG},
            headers=auth,
        )
    assert response.status_code in (200, 201), response.text
    return response.json()["id"]


def _with_assessment(layout, boundary=ROOF, obstacles=()):
    assessment = SimpleNamespace(boundary=boundary, panel_layout=layout)
    applied = [(o["id"], o["bounding_polygon"], o["type"], None, None) for o in obstacles]
    return (
        patch(
            "solarfit.routers.app_shadow.assessments_repo.get_latest_by_site",
            return_value=assessment,
        ),
        patch(
            "solarfit.routers.app_shadow.sites_repo.applied_obstacles", return_value=applied
        ),
        patch("solarfit.routers.app_shadow.get_weather", return_value=CLEAR),
    )


@pytest.mark.parametrize("path", ["shading", "shading/heatmap", "shading/day-timeline?date=2026-12-21"])
def test_shading_endpoints_are_private(client, check_id, make_auth_header, path):
    url = f"/app/checks/{check_id}/{path}"
    assert client.get(url).status_code == 401
    assert client.get(url, headers=make_auth_header(role="customer")).status_code == 404


def test_shading_reports_no_data_before_an_assessment(client, auth, check_id):
    with patch(
        "solarfit.routers.app_shadow.assessments_repo.get_latest_by_site", return_value=None
    ):
        body = client.get(f"/app/checks/{check_id}/shading", headers=auth).json()
    assert body["status"] == "no_data"


def test_shading_report_over_the_api(client, auth, check_id):
    layout = {"panels": [_panel(0, 0)]}
    first, second, third = _with_assessment(layout, obstacles=[_obstacle(0, -2.5)])
    with first, second, third:
        body = client.get(f"/app/checks/{check_id}/shading", headers=auth).json()
    assert body["status"] == "ok"
    assert body["weatherSource"] == "clear_sky"
    assert body["annualLossPct"] > 0
    assert body["panelCount"] == body["totalPanelCount"] == 1
    assert body["obstacles"][0]["type"] == "water_tank"
    assert any("cloudless" in w for w in body["warnings"])


def test_an_all_sloped_roof_is_reported_as_not_available(client, auth, check_id):
    layout = {"panels": [_panel(0, 0, tilt=25.0, segment=0)]}
    first, second, third = _with_assessment(layout)
    with first, second, third:
        body = client.get(f"/app/checks/{check_id}/shading", headers=auth).json()
    assert body["status"] == "not_available"
    assert "sloped" in body["reason"]


def test_heatmap_and_timeline_over_the_api(client, auth, check_id):
    first, second, third = _with_assessment(None, obstacles=[_obstacle(0, 0)])
    with first, second, third:
        grid = client.get(
            f"/app/checks/{check_id}/shading/heatmap?cellSizeM=2", headers=auth
        ).json()
        missing = client.get(
            f"/app/checks/{check_id}/shading/heatmap?mode=day", headers=auth
        ).json()
        timeline = client.get(
            f"/app/checks/{check_id}/shading/day-timeline?date=2026-06-21", headers=auth
        ).json()
    assert grid["status"] == "ok" and grid["cells"]
    assert missing["status"] == "not_available"
    assert timeline["status"] == "ok" and timeline["frames"]
