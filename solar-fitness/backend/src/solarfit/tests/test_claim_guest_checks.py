"""POST /app/checks/claim-guest (routers/app_checks.py::claim_guest_checks).

A guest who raises an enquiry logs in first; their checks then move to the
account they logged in with. Only a guest account's checks can move, and only
with that guest session's own token. Google is never called."""

from unittest.mock import patch

import pytest
from fastapi.testclient import TestClient

from solarfit.db import get_session
from solarfit.main import app
from solarfit.providers.solar_api import MaskVectorization, SolarApiResult

LAT, LNG = 17.385, 78.4867
GUEST_EMAIL = "guest-0123456789abcdef@guest.goharit.local"


@pytest.fixture
def client(db_session):
    app.dependency_overrides[get_session] = lambda: db_session
    with TestClient(app) as test_client:
        yield test_client
    app.dependency_overrides.clear()


def _token(header: dict[str, str]) -> str:
    return header["Authorization"].removeprefix("Bearer ")


def _create_check(client, header) -> str:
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
            "/app/checks", json={"address": "12 Test Road, Hyderabad", "lat": LAT, "lng": LNG}, headers=header
        )
    assert response.status_code in (200, 201), response.text
    return response.json()["id"]


def test_a_guests_checks_move_to_the_account_that_logged_in(client, make_auth_header):
    guest = make_auth_header(role="customer", email=GUEST_EMAIL)
    customer = make_auth_header(role="customer")
    check_id = _create_check(client, guest)

    response = client.post("/app/checks/claim-guest", json={"guestToken": _token(guest)}, headers=customer)

    assert response.status_code == 200, response.text
    assert response.json() == {"moved": 1}
    assert client.get(f"/app/checks/{check_id}", headers=customer).status_code == 200
    assert client.get(f"/app/checks/{check_id}", headers=guest).status_code == 404


def test_a_real_customers_checks_cannot_be_taken(client, make_auth_header):
    owner = make_auth_header(role="customer")
    other = make_auth_header(role="customer")
    check_id = _create_check(client, owner)

    response = client.post("/app/checks/claim-guest", json={"guestToken": _token(owner)}, headers=other)

    assert response.status_code == 403
    assert client.get(f"/app/checks/{check_id}", headers=owner).status_code == 200
    assert client.get(f"/app/checks/{check_id}", headers=other).status_code == 404


def test_a_made_up_guest_token_is_refused(client, make_auth_header):
    customer = make_auth_header(role="customer")

    response = client.post("/app/checks/claim-guest", json={"guestToken": "not-a-token"}, headers=customer)

    assert response.status_code == 403


def test_claiming_needs_a_logged_in_customer(client, make_auth_header):
    guest = make_auth_header(role="customer", email=GUEST_EMAIL)

    assert client.post("/app/checks/claim-guest", json={"guestToken": _token(guest)}).status_code == 401
