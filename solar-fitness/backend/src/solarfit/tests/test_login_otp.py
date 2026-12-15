"""The customer sign-up SMS code: routers/app_auth.py's /signup, /login,
/otp/send and /otp/verify, repositories/login_otps.py and sms.py.

SMS sending is replaced by a fake that records (phone, code), so the
tests read the code the customer would have received.
"""

from datetime import timedelta
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient

from solarfit.auth_users import hash_password
from solarfit.config import get_settings
from solarfit.db import get_session
from solarfit.main import app
from solarfit.repositories import users as users_repo
from solarfit.sms import SmsSendError, mask_phone, normalize_phone

PASSWORD = "Test1234!"

# --------------------------------------------------------------------- #
# sms.py helpers
# --------------------------------------------------------------------- #


@pytest.mark.parametrize(
    ("raw", "expected"),
    [
        ("9876543210", "+919876543210"),
        ("98765 43210", "+919876543210"),
        ("098765-43210", "+919876543210"),
        ("+91 98765 43210", "+919876543210"),
        ("0091 9876543210", "+919876543210"),
        ("+1 415 555 0100", "+14155550100"),
        ("12345", None),
        ("5876543210", None),  # Indian mobiles start 6-9
        ("98765432101", None),  # 11 digits after +91
        ("not a number", None),
        ("", None),
        (None, None),
    ],
)
def test_normalize_phone(raw, expected):
    assert normalize_phone(raw, "91") == expected


def test_mask_phone_shows_country_code_and_last_four_digits():
    masked = mask_phone("+919876543210")
    assert masked == "+91 ******3210"
    assert "98765" not in masked


def test_mask_phone_for_a_non_indian_number_shows_only_the_last_four():
    masked = mask_phone("+447911123456")
    assert masked.endswith("3456")
    assert "7911" not in masked


# --------------------------------------------------------------------- #
# HTTP flow
# --------------------------------------------------------------------- #


@pytest.fixture
def sent(monkeypatch):
    """Every SMS the router sends, as (phone, code), instead of sending it."""
    import solarfit.routers.app_auth as app_auth_module

    messages: list[tuple[str, str]] = []
    monkeypatch.setattr(app_auth_module, "send_login_code", lambda phone, code: messages.append((phone, code)))
    return messages


@pytest.fixture
def client(db_session, sent):
    app.dependency_overrides[get_session] = lambda: db_session
    with TestClient(app) as c:
        yield c
    app.dependency_overrides.clear()


@pytest.fixture
def make_user(db_session):
    def _make(role: str = "customer", **overrides):
        defaults = {
            "email": f"otp-{role}-{uuid4().hex[:8]}@example.com",
            "password_hash": hash_password(PASSWORD),
            "name": "OTP Test",
            "role": role,
            "owner_org": "OTP Org" if role == "customer" else None,
            # A customer here is one who has not entered their code yet.
            "status": "pending_otp" if role == "customer" else "active",
        }
        defaults.update(overrides)
        return users_repo.create_user(db_session, **defaults)

    return _make


def _login(client, row):
    return client.post("/app/auth/login", json={"email": row.email, "password": PASSWORD})


def _verify(client, challenge_id, code):
    return client.post("/app/auth/otp/verify", json={"challengeId": challenge_id, "code": code})


def _no_resend_wait(monkeypatch):
    """No 30 s cooldown and no per-minute SMS cap (Redis, when running)."""
    import solarfit.routers.app_auth as app_auth_module

    monkeypatch.setattr(app_auth_module, "OTP_RESEND_COOLDOWN", timedelta(0))
    monkeypatch.setattr(app_auth_module, "check_rate_limit", lambda key, limit: (True, limit))


def test_unconfirmed_login_sends_a_code_and_gives_no_token_until_it_is_entered(client, make_user, sent):
    row = make_user(phone="9876543210")

    response = _login(client, row)
    assert response.status_code == 200
    body = response.json()
    assert "token" not in body
    assert body["otpRequired"] is True
    assert body["codeSent"] is True
    assert body["phoneHint"].endswith("3210")
    assert body["resendInSeconds"] > 0
    assert len(sent) == 1
    phone, code = sent[0]
    assert phone == "+919876543210"
    assert len(code) == 6 and code.isdigit()

    verified = _verify(client, body["challengeId"], code)
    assert verified.status_code == 200
    token = verified.json()["token"]
    assert verified.json()["user"]["email"] == row.email

    me = client.get("/app/auth/me", headers={"Authorization": f"Bearer {token}"})
    assert me.status_code == 200


def test_a_code_works_only_once(client, make_user, sent):
    row = make_user(phone="9876543210")
    challenge_id = _login(client, row).json()["challengeId"]
    code = sent[-1][1]

    assert _verify(client, challenge_id, code).status_code == 200
    again = _verify(client, challenge_id, code)
    assert again.status_code == 400
    assert "sign in again" in again.json()["detail"]


def test_wrong_code_counts_down_then_locks_the_sign_in(client, make_user, sent):
    row = make_user(phone="9876543210")
    challenge_id = _login(client, row).json()["challengeId"]
    code = sent[-1][1]
    wrong = "000000" if code != "000000" else "111111"

    first = _verify(client, challenge_id, wrong)
    assert first.status_code == 400
    assert first.json()["detail"] == "Incorrect code. 4 attempts left."

    for _ in range(3):
        _verify(client, challenge_id, wrong)
    last = _verify(client, challenge_id, wrong)
    assert "Too many incorrect codes" in last.json()["detail"]

    # Locked: even the right code no longer works.
    assert _verify(client, challenge_id, code).status_code == 400


def test_a_malformed_code_is_422(client, make_user, sent):
    row = make_user(phone="9876543210")
    challenge_id = _login(client, row).json()["challengeId"]
    assert _verify(client, challenge_id, "12ab").status_code == 422


def test_unknown_challenge_is_400_not_401(client):
    # 401 would make the frontend treat it as an expired session.
    assert _verify(client, str(uuid4()), "123456").status_code == 400
    assert _verify(client, "not-a-uuid", "123456").status_code == 400


def test_expired_code_is_refused(client, make_user, sent, monkeypatch):
    import solarfit.routers.app_auth as app_auth_module

    monkeypatch.setattr(app_auth_module, "OTP_CODE_TTL", timedelta(seconds=-1))
    row = make_user(phone="9876543210")
    challenge_id = _login(client, row).json()["challengeId"]

    response = _verify(client, challenge_id, sent[-1][1])
    assert response.status_code == 400
    assert "expired" in response.json()["detail"]


def test_resend_is_refused_during_the_cooldown(client, make_user):
    row = make_user(phone="9876543210")
    challenge_id = _login(client, row).json()["challengeId"]

    response = client.post("/app/auth/otp/send", json={"challengeId": challenge_id})
    assert response.status_code == 429
    assert "Retry-After" in response.headers


def test_resend_replaces_the_earlier_code(client, make_user, sent, monkeypatch):
    _no_resend_wait(monkeypatch)
    row = make_user(phone="9876543210")
    challenge_id = _login(client, row).json()["challengeId"]
    old_code = sent[-1][1]

    resent = client.post("/app/auth/otp/send", json={"challengeId": challenge_id})
    assert resent.status_code == 200
    new_code = sent[-1][1]
    assert len(sent) == 2

    if old_code != new_code:
        assert _verify(client, challenge_id, old_code).status_code == 400
    assert _verify(client, challenge_id, new_code).status_code == 200


def test_resends_are_capped(client, make_user, monkeypatch):
    _no_resend_wait(monkeypatch)
    row = make_user(phone="9876543210")
    challenge_id = _login(client, row).json()["challengeId"]

    statuses = [
        client.post("/app/auth/otp/send", json={"challengeId": challenge_id}).status_code for _ in range(5)
    ]
    # 1 code at login + 4 resends = the 5 allowed; the 5th resend is refused.
    assert statuses == [200, 200, 200, 200, 429]


def test_a_number_sent_for_an_account_with_a_phone_is_ignored(client, make_user, sent, monkeypatch):
    _no_resend_wait(monkeypatch)
    row = make_user(phone="9876543210")
    challenge_id = _login(client, row).json()["challengeId"]

    client.post("/app/auth/otp/send", json={"challengeId": challenge_id, "phone": "9123456789"})
    assert [phone for phone, _code in sent] == ["+919876543210", "+919876543210"]


def test_customer_without_a_phone_gives_one_and_it_is_saved(client, make_user, sent, db_session):
    row = make_user()  # no phone

    body = _login(client, row).json()
    assert body["otpRequired"] is True
    assert body["codeSent"] is False
    assert body["phoneHint"] is None
    assert sent == []

    early = _verify(client, body["challengeId"], "123456")
    assert early.status_code == 400
    assert early.json()["detail"] == "Request a code first."

    bad = client.post("/app/auth/otp/send", json={"challengeId": body["challengeId"], "phone": "12345"})
    assert bad.status_code == 400
    missing = client.post("/app/auth/otp/send", json={"challengeId": body["challengeId"]})
    assert missing.status_code == 400

    sent_response = client.post(
        "/app/auth/otp/send", json={"challengeId": body["challengeId"], "phone": "98765 43210"}
    )
    assert sent_response.status_code == 200
    assert sent_response.json()["phoneHint"].endswith("3210")
    assert sent[-1][0] == "+919876543210"

    assert _verify(client, body["challengeId"], sent[-1][1]).status_code == 200
    db_session.expire_all()
    assert users_repo.get_by_id(db_session, row.id).phone == "+919876543210"


def test_resend_after_giving_a_phone_goes_to_that_same_number(client, make_user, sent, monkeypatch):
    # The "Resend code" button sends no phone: the number the customer gave
    # for this sign-in must be reused, not asked for again.
    _no_resend_wait(monkeypatch)
    row = make_user()  # no phone on the account
    challenge_id = _login(client, row).json()["challengeId"]
    client.post("/app/auth/otp/send", json={"challengeId": challenge_id, "phone": "9876543210"})

    resent = client.post("/app/auth/otp/send", json={"challengeId": challenge_id})
    assert resent.status_code == 200
    assert [phone for phone, _code in sent] == ["+919876543210", "+919876543210"]
    assert _verify(client, challenge_id, sent[-1][1]).status_code == 200


def test_a_new_login_cancels_the_unfinished_one(client, make_user, sent):
    row = make_user(phone="9876543210")
    first_id = _login(client, row).json()["challengeId"]
    first_code = sent[-1][1]
    _login(client, row)

    assert _verify(client, first_id, first_code).status_code == 400


def test_sms_failure_is_503(client, make_user, monkeypatch):
    import solarfit.routers.app_auth as app_auth_module

    def _fail(phone, code):
        raise SmsSendError("provider down")

    monkeypatch.setattr(app_auth_module, "send_login_code", _fail)
    row = make_user(phone="9876543210")
    assert _login(client, row).status_code == 503


def test_sms_per_minute_cap_is_429(client, make_user, sent, monkeypatch):
    import solarfit.routers.app_auth as app_auth_module

    monkeypatch.setattr(
        app_auth_module, "check_rate_limit", lambda key, limit: (not key.startswith("otp-sms:"), 0)
    )
    row = make_user(phone="9876543210")
    assert _login(client, row).status_code == 429
    assert sent == []


def test_wrong_password_still_401_and_sends_nothing(client, make_user, sent):
    row = make_user(phone="9876543210")
    response = client.post("/app/auth/login", json={"email": row.email, "password": "wrong-password"})
    assert response.status_code == 401
    assert sent == []


@pytest.mark.parametrize("role", ["vendor", "admin"])
def test_vendor_and_admin_get_their_token_straight_away(client, make_user, sent, role):
    row = make_user(role=role, phone="9876543210")
    response = _login(client, row)
    assert response.status_code == 200
    assert "token" in response.json()
    assert sent == []


def test_guest_accounts_skip_the_code(client, make_user, sent):
    row = make_user(email=f"guest-{uuid4().hex[:8]}@guest.goharit.local")
    response = _login(client, row)
    assert "token" in response.json()
    assert sent == []


def test_the_setting_turns_the_code_off(client, make_user, sent, monkeypatch):
    monkeypatch.setenv("CUSTOMER_LOGIN_OTP", "false")
    get_settings.cache_clear()
    row = make_user(phone="9876543210")
    response = _login(client, row)
    assert "token" in response.json()
    assert sent == []


# --------------------------------------------------------------------- #
# Sign-up: the one time a code is asked for
# --------------------------------------------------------------------- #


def _signup(client, **overrides):
    body = {
        "email": f"otp-new-{uuid4().hex[:8]}@example.com",
        "password": PASSWORD,
        "name": "New Customer",
        "ownerOrg": "New Org",
        "phone": "9876543210",
    }
    body.update(overrides)
    return body, client.post("/app/auth/signup", json=body)


def test_signup_asks_for_the_code_once_and_later_logins_do_not(client, sent):
    body, response = _signup(client)
    assert response.status_code == 201, response.text
    assert "token" not in response.json()
    assert response.json()["phoneHint"].endswith("3210")

    verified = _verify(client, response.json()["challengeId"], sent[-1][1])
    assert verified.status_code == 200
    assert verified.json()["user"]["status"] == "active"

    again = client.post("/app/auth/login", json={"email": body["email"], "password": PASSWORD})
    assert again.status_code == 200
    assert "token" in again.json()
    assert len(sent) == 1


def test_an_existing_account_logs_in_without_a_code(client, make_user, sent):
    row = make_user(phone="9876543210", status="active")
    response = _login(client, row)
    assert response.status_code == 200
    assert "token" in response.json()
    assert sent == []


def test_signup_needs_a_usable_phone(client, sent):
    for phone in (None, "12345"):
        _body, response = _signup(client, phone=phone)
        assert response.status_code == 400
    assert sent == []


def test_an_unfinished_signup_can_be_started_again(client, sent, monkeypatch):
    _no_resend_wait(monkeypatch)
    body, first = _signup(client)
    old_code = sent[-1][1]

    _body, second = _signup(client, email=body["email"], password="Other1234!", phone="9123456789")
    assert second.status_code == 201, second.text
    assert sent[-1][0] == "+919123456789"

    assert _verify(client, first.json()["challengeId"], old_code).status_code == 400
    assert _verify(client, second.json()["challengeId"], sent[-1][1]).status_code == 200


def test_a_confirmed_account_cannot_be_signed_up_again(client, sent):
    body, response = _signup(client)
    _verify(client, response.json()["challengeId"], sent[-1][1])

    _body, again = _signup(client, email=body["email"])
    assert again.status_code == 409


def test_guest_signup_needs_no_code_or_phone(client, sent):
    _body, response = _signup(client, email=f"guest-{uuid4().hex[:8]}@guest.goharit.local", phone=None)
    assert response.status_code == 201
    assert "token" in response.json()
    assert sent == []


def test_with_the_setting_off_signup_gives_a_token_at_once(client, sent, monkeypatch):
    monkeypatch.setenv("CUSTOMER_LOGIN_OTP", "false")
    get_settings.cache_clear()
    _body, response = _signup(client)
    assert "token" in response.json()
    assert sent == []


# --------------------------------------------------------------------- #
# BrandeBuzz sender (HTTP mocked: nothing is really sent)
# --------------------------------------------------------------------- #


def _brandebuzz_settings():
    from solarfit.config import Settings

    return Settings(
        _env_file=None,
        sms_provider="brandebuzz",
        brandebuzz_username="user",
        brandebuzz_password="secret-pw",
        brandebuzz_sender_id="KOLORS",
        brandebuzz_otp_template_id="1107171765315710375",
        brandebuzz_check_delivery=False,
    )


class _FakeResponse:
    def __init__(self, text, status_code=200):
        self.text = text
        self.status_code = status_code


def test_brandebuzz_posts_the_template_text_with_the_code(monkeypatch):
    import httpx

    from solarfit.sms import send_login_code

    seen = {}

    def fake_post(url, data, timeout):
        seen.update(url=url, data=data)
        return _FakeResponse("542834720")

    monkeypatch.setattr(httpx, "post", fake_post)
    send_login_code("+919876543210", "123456", settings=_brandebuzz_settings())

    assert seen["data"]["to"] == "919876543210"
    assert seen["data"]["from"] == "KOLORS"
    assert seen["data"]["templateid"] == "1107171765315710375"
    # Exactly the registered wording, code in place of {#var#}.
    assert seen["data"]["msg"] == "Dear Customer, your OTP for Kolors verification is 123456 - KOLORS"
    # Credentials travel in the body, never the URL.
    assert "secret-pw" not in seen["url"]


def test_brandebuzz_delivery_report_failure_is_a_send_failure(monkeypatch):
    import httpx

    from solarfit import sms
    from solarfit.config import Settings

    monkeypatch.setattr(sms.time, "sleep", lambda _s: None)
    calls = []

    class _Dlr(_FakeResponse):
        def json(self):
            return {
                "JobId": "542834720",
                "Report": [{"DlrCode": "2", "DlrText": "Failed - Header is not registered for the template"}],
            }

    def fake_post(url, data, timeout):
        calls.append(url)
        return _Dlr("") if url.endswith("get_dlr_status.php") else _FakeResponse("542834720")

    monkeypatch.setattr(httpx, "post", fake_post)
    settings = Settings(
        _env_file=None,
        sms_provider="brandebuzz",
        brandebuzz_username="user",
        brandebuzz_password="secret-pw",
        brandebuzz_sender_id="KOLORS",
        brandebuzz_otp_template_id="1107171765315710375",
    )
    with pytest.raises(SmsSendError, match="Header is not registered") as caught:
        sms.send_login_code("+919876543210", "123456", settings=settings)
    assert calls[-1].endswith("/API/get_dlr_status.php")
    assert "secret-pw" not in str(caught.value)


def test_brandebuzz_unreadable_delivery_report_does_not_fail_the_send(monkeypatch):
    import httpx

    from solarfit import sms
    from solarfit.config import Settings

    monkeypatch.setattr(sms.time, "sleep", lambda _s: None)

    def fake_post(url, data, timeout):
        return _FakeResponse("not json") if url.endswith("get_dlr_status.php") else _FakeResponse("542834720")

    monkeypatch.setattr(httpx, "post", fake_post)
    settings = Settings(
        _env_file=None,
        sms_provider="brandebuzz",
        brandebuzz_username="user",
        brandebuzz_password="pw",
        brandebuzz_sender_id="KOLORS",
        brandebuzz_otp_template_id="1107171765315710375",
    )
    sms.send_login_code("+919876543210", "123456", settings=settings)  # no error


def test_brandebuzz_error_text_is_a_failure_and_never_echoes_the_password(monkeypatch):
    import httpx

    from solarfit.sms import send_login_code

    monkeypatch.setattr(httpx, "post", lambda *a, **k: _FakeResponse("Sender Name  can't blank"))
    with pytest.raises(SmsSendError) as caught:
        send_login_code("+919876543210", "123456", settings=_brandebuzz_settings())
    assert "can't blank" in str(caught.value)
    assert "secret-pw" not in str(caught.value)


def test_brandebuzz_network_failure_hides_the_request(monkeypatch):
    import httpx

    from solarfit.sms import send_login_code

    def boom(*a, **k):
        raise httpx.ConnectError("could not reach http://x?password=secret-pw")

    monkeypatch.setattr(httpx, "post", boom)
    with pytest.raises(SmsSendError) as caught:
        send_login_code("+919876543210", "123456", settings=_brandebuzz_settings())
    assert "secret-pw" not in str(caught.value)


def test_brandebuzz_needs_its_credentials():
    from solarfit.config import Settings
    from solarfit.sms import send_login_code

    with pytest.raises(SmsSendError, match="BRANDEBUZZ_USERNAME"):
        send_login_code("+919876543210", "123456", settings=Settings(_env_file=None, sms_provider="brandebuzz"))
