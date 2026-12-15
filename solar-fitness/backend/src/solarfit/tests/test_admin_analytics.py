"""GET /app/admin/analytics/users (routers/app_admin_analytics.py).

The test database may already hold accounts, so counts are compared as the
change the test itself made."""

import uuid

import pytest
from fastapi.testclient import TestClient

from solarfit.db import get_session
from solarfit.main import app
from solarfit.repositories import users as users_repo
from solarfit.tests.test_claim_guest_checks import _create_check

URL = "/app/admin/analytics/users"


@pytest.fixture
def client(db_session):
    app.dependency_overrides[get_session] = lambda: db_session
    with TestClient(app) as test_client:
        yield test_client
    app.dependency_overrides.clear()


def test_counts_registered_customers_and_guests_separately(client, make_auth_header):
    admin = make_auth_header(role="admin")
    before = client.get(URL, headers=admin).json()

    email = f"new-{uuid.uuid4().hex[:8]}@example.com"
    make_auth_header(role="customer", email=email, name="New Customer")
    make_auth_header(role="customer", email=f"guest-{uuid.uuid4().hex[:16]}@guest.goharit.local")
    # Signed up but never entered the SMS code: not counted.
    make_auth_header(role="customer", status="pending_otp")
    after = client.get(URL, headers=admin).json()

    def added(group: str, key: str) -> int:
        return after[group][key] - before[group][key]

    assert added("totals", "registeredCustomers") == 1
    assert added("totals", "guestVisitors") == 1
    assert added("totals", "newCustomers") == 1
    assert added("totals", "newGuests") == 1
    assert added("totals", "activeCustomers") == 1
    assert added("funnel", "visitors") == 2
    assert added("funnel", "ranACheck") == 0

    assert len(after["dailySignups"]) == after["windowDays"] == 30
    today, today_before = after["dailySignups"][-1], before["dailySignups"][-1]
    assert today["customers"] - today_before["customers"] == 1
    assert today["guests"] - today_before["guests"] == 1

    emails = [c["email"] for c in after["recentCustomers"]]
    assert email in emails
    assert not any(e.endswith("@guest.goharit.local") for e in emails)
    newest = next(c for c in after["recentCustomers"] if c["email"] == email)
    assert (newest["checks"], newest["enquiries"]) == (0, 0)


def test_counts_the_checks_a_customer_ran(client, make_auth_header):
    admin = make_auth_header(role="admin")
    before = client.get(URL, headers=admin).json()

    email = f"checker-{uuid.uuid4().hex[:8]}@example.com"
    _create_check(client, make_auth_header(role="customer", email=email))
    after = client.get(URL, headers=admin).json()

    assert after["funnel"]["ranACheck"] - before["funnel"]["ranACheck"] == 1
    mine = next(c for c in after["recentCustomers"] if c["email"] == email)
    assert mine["checks"] == 1


def test_lists_guest_sign_ins_latest_first_without_their_emails(client, make_auth_header, db_session):
    admin = make_auth_header(role="admin")
    email = f"guest-{uuid.uuid4().hex[:16]}@guest.goharit.local"
    make_auth_header(role="customer", email=email)
    guest = users_repo.get_by_email(db_session, email)
    users_repo.touch_last_login(db_session, guest.id)

    body = client.get(URL, headers=admin).json()

    newest = body["recentGuests"][0]
    assert newest["id"] == str(guest.id)
    assert newest["lastLoginAt"] is not None
    assert (newest["checks"], newest["enquiries"]) == (0, 0)
    assert "email" not in newest


@pytest.mark.parametrize("role", ["customer", "vendor"])
def test_only_an_admin_may_read_it(client, make_auth_header, role):
    assert client.get(URL, headers=make_auth_header(role=role)).status_code == 403


def test_needs_a_sign_in(client):
    assert client.get(URL).status_code == 401
