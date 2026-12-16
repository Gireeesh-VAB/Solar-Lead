"""The 3D viewer's endpoints (routers/app_viewer3d.py). Google is never
called: elevation data is synthetic and the map request is faked."""

from types import SimpleNamespace
from unittest.mock import MagicMock, patch

import httpx
import pytest
from fastapi.testclient import TestClient

from solarfit.config import get_settings
from solarfit.db import get_session
from solarfit.engine.panorama import build_scene_geometry
from solarfit.main import app
from solarfit.packs import config_pack
from solarfit.providers.solar_api import MaskVectorization, SolarApiResult
from solarfit.routers import app_viewer3d
from solarfit.tests.test_panorama import (
    _boundary_covering_east_two_thirds,
    _make_two_level_dsm,
)
from solarfit.viewer3d import satellite
from solarfit.viewer3d.building_height import BuildingHeight, estimate_building_height

LAT, LNG = 17.385, 78.4867
ROOF = {
    "type": "Polygon",
    "coordinates": [
        [[LNG, LAT], [LNG + 0.0001, LAT], [LNG + 0.0001, LAT + 0.0001], [LNG, LAT + 0.0001], [LNG, LAT]]
    ],
}
SECRET = "test-key-that-must-not-leak"


@pytest.fixture
def client(db_session):
    app.dependency_overrides[get_session] = lambda: db_session
    app_viewer3d._heights.clear()
    with TestClient(app) as test_client:
        yield test_client
    app.dependency_overrides.clear()


@pytest.fixture
def auth(make_auth_header):
    return make_auth_header(role="customer")


@pytest.fixture
def check_id(client, auth):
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


def _assessed(layout=None, obstacles=()):
    assessment = SimpleNamespace(boundary=ROOF, panel_layout=layout)
    return (
        patch(
            "solarfit.routers.app_viewer3d.assessments_repo.get_latest_by_site",
            return_value=assessment,
        ),
        patch(
            "solarfit.routers.app_viewer3d.sites_repo.applied_obstacles",
            return_value=list(obstacles),
        ),
    )


PATHS = [
    "viewer-context",
    "building-height",
    f"satellite-image?lat={LAT}&lng={LNG}&zoom=20",
]


@pytest.mark.parametrize("path", PATHS)
def test_viewer_endpoints_are_private(client, check_id, make_auth_header, path):
    url = f"/app/checks/{check_id}/{path}"
    assert client.get(url).status_code == 401
    assert client.get(url, headers=make_auth_header(role="customer")).status_code == 404


def test_an_admin_may_read_any_check(client, check_id, make_auth_header):
    first, second = _assessed()
    with first, second:
        response = client.get(
            f"/app/checks/{check_id}/viewer-context", headers=make_auth_header(role="admin")
        )
    assert response.status_code == 200


def test_no_assessment_is_reported_not_raised(client, auth, check_id):
    with patch(
        "solarfit.routers.app_viewer3d.assessments_repo.get_latest_by_site", return_value=None
    ):
        context = client.get(f"/app/checks/{check_id}/viewer-context", headers=auth).json()
        height = client.get(f"/app/checks/{check_id}/building-height", headers=auth).json()
    assert context["status"] == height["status"] == "no_data"


def test_viewer_context_gives_outline_obstacle_heights_and_panels(client, auth, check_id):
    layout = {
        "panelWatts": 400,
        "panels": [
            {"corners": ROOF["coordinates"][0][:4], "azimuthDeg": 180, "tiltDeg": 15},
            {"corners": [[LNG, LAT]]},  # unusable, dropped
        ],
    }
    obstacles = [
        ("tank", ROOF, "water_tank", 0.9, "customer_marked"),
        ("untyped", ROOF, None, None, None),
    ]
    first, second = _assessed(layout, obstacles)
    with first, second:
        body = client.get(f"/app/checks/{check_id}/viewer-context", headers=auth).json()
    assert body["status"] == "ok"
    assert len(body["boundary"]) == 4  # closing point removed
    assert [o["heightM"] for o in body["obstacles"]] == [2.0, 0.8]
    assert len(body["panels"]) == 1
    assert body["panels"][0]["index"] == 0  # its position in the saved layout
    assert body["panels"][0]["tiltDeg"] == 15 and body["panels"][0]["segmentIndex"] is None
    assert body["panelWatts"] == 400
    assert body["rackFrontLegM"] == config_pack.get_rack_front_leg_m()


def test_viewer_context_gives_the_area_panels_may_stand_on(client, auth, check_id):
    first, second = _assessed({"status": "ok", "panels": []})
    with first, second:
        body = client.get(f"/app/checks/{check_id}/viewer-context", headers=auth).json()

    (polygon,) = body["usableArea"]
    (outline,) = polygon  # no obstacle: just the outline, no holes
    lngs = [point["lng"] for point in outline]
    lats = [point["lat"] for point in outline]
    # Smaller than the roof: the edge setback is taken off every side.
    assert LNG < min(lngs) and max(lngs) < LNG + 0.0001
    assert LAT < min(lats) and max(lats) < LAT + 0.0001


def test_the_usable_area_has_a_hole_for_an_obstacle(client, auth, check_id):
    from pyproj import Transformer
    from shapely.geometry import Polygon
    from shapely.ops import transform as shapely_transform

    to_utm = Transformer.from_crs("EPSG:4326", "EPSG:32644", always_xy=True).transform
    outline = shapely_transform(to_utm, Polygon(ROOF["coordinates"][0])).buffer(-0.5)
    with_hole = SimpleNamespace(polygon_metric=outline.difference(outline.centroid.buffer(1.0)), epsg=32644)

    first, second = _assessed({"status": "ok", "panels": []})
    with first, second, patch("solarfit.routers.app_viewer3d.compute_usable_roof", return_value=with_hole):
        body = client.get(f"/app/checks/{check_id}/viewer-context", headers=auth).json()

    (polygon,) = body["usableArea"]
    assert len(polygon) == 2  # the outline and the hole
    hole = polygon[1]
    assert sum(p["lat"] for p in hole) / len(hole) == pytest.approx(LAT + 0.00005, abs=2e-5)


# ---------------------------------------------------------------------------
# Moving panels in the 3D view (PATCH /checks/{id}/panels)
# ---------------------------------------------------------------------------

_M_LAT = 1 / 111_320  # degrees per metre north
_M_LNG = 1 / (111_320 * 0.9543)  # degrees per metre east at this latitude (cos 17.385 deg)


def _panel_corners(east_m: float, north_m: float) -> list[list[float]]:
    """A 1 m (east) x 2 m (north) panel, south-west corner `east_m`/`north_m`
    from the roof's south-west corner, as stored: [lng, lat] corners."""
    west, south = LNG + east_m * _M_LNG, LAT + north_m * _M_LAT
    east, north = west + 1.0 * _M_LNG, south + 2.0 * _M_LAT
    return [[west, south], [west, north], [east, north], [east, south]]


def _as_points(corners: list[list[float]]) -> list[dict]:
    return [{"lng": lng, "lat": lat} for lng, lat in corners]


def _two_panel_layout() -> dict:
    # The roof is about 10.6 x 11.1 m; panels at 2 m and 5 m east, 2 m north.
    return {
        "status": "ok",
        "panelWatts": 540,
        "panels": [
            {"corners": _panel_corners(2.0, 2.0), "azimuthDeg": 180, "tiltDeg": 15, "segmentIndex": None},
            {"corners": _panel_corners(5.0, 2.0), "azimuthDeg": 180, "tiltDeg": 15, "segmentIndex": None},
        ],
    }


def _move(client, check_id, auth, east_m, north_m, *, layout=None):
    assessment = SimpleNamespace(boundary=ROOF, panel_layout=layout if layout is not None else _two_panel_layout())
    with (
        patch("solarfit.routers.app_viewer3d.assessments_repo.get_latest_by_site", return_value=assessment),
        patch("solarfit.routers.app_viewer3d.sites_repo.applied_obstacles", return_value=[]),
    ):
        response = client.patch(
            f"/app/checks/{check_id}/panels",
            json={"panels": [{"index": 0, "corners": _as_points(_panel_corners(east_m, north_m))}]},
            headers=auth,
        )
    return response, assessment


def test_a_panel_moved_on_the_roof_is_saved(client, auth, check_id):
    response, assessment = _move(client, check_id, auth, 2.0, 6.0)

    assert response.status_code == 200, response.text
    saved = assessment.panel_layout["panels"]
    assert saved[0]["corners"] == _panel_corners(2.0, 6.0)
    assert saved[1]["corners"] == _panel_corners(5.0, 2.0)  # untouched
    assert saved[0]["tiltDeg"] == 15  # everything but the position is kept
    body = response.json()
    assert body["panels"][0]["corners"][0] == {"lat": pytest.approx(LAT + 6.0 * _M_LAT), "lng": pytest.approx(LNG + 2.0 * _M_LNG)}


def test_a_panel_cannot_be_moved_past_the_roof_edge_setback(client, auth, check_id):
    response, assessment = _move(client, check_id, auth, 0.2, 2.0)  # inside the outline, inside the setback

    assert response.status_code == 422
    assert "usable roof" in response.json()["detail"]
    assert assessment.panel_layout["panels"][0]["corners"] == _panel_corners(2.0, 2.0)


def test_a_panel_cannot_be_moved_onto_another_panel(client, auth, check_id):
    response, assessment = _move(client, check_id, auth, 5.3, 2.5)

    assert response.status_code == 422
    assert "overlap" in response.json()["detail"]
    assert assessment.panel_layout["panels"][0]["corners"] == _panel_corners(2.0, 2.0)


def test_panels_cannot_be_moved_without_a_layout(client, auth, check_id):
    response, _assessment = _move(client, check_id, auth, 2.0, 6.0, layout={})

    assert response.status_code == 409


def test_only_the_owner_can_move_panels(client, check_id, make_auth_header):
    body = {"panels": [{"index": 0, "corners": _as_points(_panel_corners(2.0, 6.0))}]}
    url = f"/app/checks/{check_id}/panels"
    assert client.patch(url, json=body).status_code == 401
    assert client.patch(url, json=body, headers=make_auth_header(role="customer")).status_code == 404


def test_measured_height_is_looked_up_once(client, auth, check_id):
    estimate = MagicMock(return_value=BuildingHeight(9.5, "measured"))
    first, second = _assessed()
    with first, second, patch(
        "solarfit.routers.app_viewer3d.estimate_building_height", estimate
    ):
        for _ in range(2):
            body = client.get(f"/app/checks/{check_id}/building-height", headers=auth).json()
    assert body["heightM"] == 9.5 and body["source"] == "measured"
    estimate.assert_called_once()


def test_height_matches_the_older_3d_view():
    boundary = _boundary_covering_east_two_thirds()
    with patch.multiple(
        "solarfit.providers.vision",
        fetch_solar_api_datalayers=MagicMock(return_value={"dsmUrl": "https://x/dsm.tif"}),
        _download_geotiff_bytes=MagicMock(return_value=_make_two_level_dsm()),
        fetch_building_insights=MagicMock(return_value={}),
    ):
        scene = build_scene_geometry(boundary)
        height = estimate_building_height(boundary)
    assert height.height_m == pytest.approx(scene.height_m)
    assert height.source == scene.ground_source


def test_height_falls_back_when_google_has_nothing():
    with patch(
        "solarfit.providers.vision.fetch_solar_api_datalayers", MagicMock(return_value={})
    ):
        height = estimate_building_height(ROOF)
    assert height.source == "fallback" and height.height_m > 0 and height.reason


@pytest.mark.parametrize(
    ("query", "code"),
    [
        (f"lat={LAT}&lng={LNG}&zoom=22", 422),  # zoom out of range
        (f"lat={LAT + 0.01}&lng={LNG}&zoom=20", 422),  # about 1 km away
    ],
)
def test_satellite_picture_is_limited_to_the_roof(client, auth, check_id, query, code):
    first, second = _assessed()
    with first, second, patch.object(satellite, "fetch_satellite_image") as fetch:
        response = client.get(f"/app/checks/{check_id}/satellite-image?{query}", headers=auth)
    assert response.status_code == code
    fetch.assert_not_called()


def test_satellite_picture_is_passed_through_without_the_key(
    client, auth, check_id, monkeypatch
):
    monkeypatch.setenv("GOOGLE_MAPS_API_KEY", SECRET)
    get_settings.cache_clear()
    first, second = _assessed()
    with first, second, patch.object(
        satellite, "fetch_satellite_image", return_value=(b"png-bytes", "image/png")
    ) as fetch:
        response = client.get(
            f"/app/checks/{check_id}/satellite-image?lat={LAT}&lng={LNG}&zoom=20", headers=auth
        )
    assert response.status_code == 200 and response.content == b"png-bytes"
    assert fetch.call_args[0][3] == SECRET
    assert SECRET not in str(response.headers)


@pytest.mark.parametrize(
    "handler",
    [
        lambda request: httpx.Response(403, text=str(request.url)),
        lambda request: (_ for _ in ()).throw(httpx.ConnectError(str(request.url))),
    ],
    ids=["refused", "unreachable"],
)
def test_a_failed_map_request_never_logs_the_key(handler, caplog):
    caplog.set_level("WARNING", logger="solarfit")
    client = httpx.Client(transport=httpx.MockTransport(handler))
    assert satellite.fetch_satellite_image(LAT, LNG, 20, SECRET, client=client) is None
    ours = [r.getMessage() for r in caplog.records if r.name.startswith("solarfit")]
    assert ours and not any(SECRET in message for message in ours)
