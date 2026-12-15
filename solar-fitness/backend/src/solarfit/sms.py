"""Sending the customer sign-in code by SMS (routers/app_auth.py).

Four senders, picked by Settings.sms_provider:

- "console" (the default): writes the code to the backend log instead of
  sending it. For local development and tests only, so nobody needs an
  SMS account to sign in on their own machine.
- "msg91": MSG91's OTP API (Indian numbers; needs a DLT-approved OTP
  template in the MSG91 account).
- "twilio": Twilio's Messages API.
- "brandebuzz": BrandeBuzz's sms.php (Indian numbers; DLT-registered template).

Phone numbers are kept in E.164 form ("+919876543210"); normalize_phone()
turns what a person types into that form.
"""

from __future__ import annotations

import logging
import re
import time

import httpx

from solarfit.config import Settings, get_settings

__all__ = ["SmsSendError", "mask_phone", "normalize_phone", "send_login_code"]

logger = logging.getLogger(__name__)

_TIMEOUT_S = 10.0
# BrandeBuzz reports a rejected message within about a second; this leaves
# room without making the customer wait long for the "code sent" screen.
_DLR_WAIT_S = 2.0


class SmsSendError(Exception):
    """The SMS provider refused or could not be reached."""


def normalize_phone(raw: str | None, default_country_code: str) -> str | None:
    """`raw` in E.164 form, or None when it is not a plausible mobile number.

    Spaces, dashes, dots and brackets are ignored. A number without a
    leading "+" gets `default_country_code` in front of it, after dropping
    the trunk "0" people often type ("098765 43210" -> "+919876543210").
    A bare 10-digit number that already starts with the country code is
    taken as a local number, never re-read as a country code.
    """
    if not raw:
        return None
    cleaned = re.sub(r"[\s\-().]", "", raw)
    if cleaned.startswith("+"):
        digits = cleaned[1:]
    elif cleaned.startswith("00"):
        digits = cleaned[2:]
    else:
        digits = default_country_code + cleaned.lstrip("0")
    if not digits.isdigit() or not 8 <= len(digits) <= 15 or digits.startswith("0"):
        return None
    # India (+91, no other country code starts with 91): a mobile number
    # is 10 digits starting 6-9.
    if digits.startswith("91") and not re.fullmatch(r"91[6-9]\d{9}", digits):
        return None
    return f"+{digits}"


def mask_phone(phone: str) -> str:
    """What the sign-in screen shows: the country code and the last 4 digits.

    An Indian number reads "+91 ******3210" (this product is India-only).
    Any other number keeps only its last 4 digits ("••••••••3210").
    """
    digits = re.sub(r"\D", "", phone)
    if re.fullmatch(r"91[6-9]\d{9}", digits):
        return f"+91 {'*' * 6}{digits[-4:]}"
    return "•" * max(0, len(digits) - 4) + digits[-4:]


def send_login_code(phone: str, code: str, *, settings: Settings | None = None) -> None:
    """Send `code` to `phone` (E.164). Raises SmsSendError on failure."""
    settings = settings or get_settings()
    provider = settings.sms_provider
    if provider == "console":
        # Deliberately WARNING: the level Python prints by default, so the
        # code shows in the uvicorn terminal without any logging setup.
        logger.warning("[dev SMS, not sent] sign-in code for %s: %s", phone, code)
        return
    if provider == "msg91":
        _send_msg91(phone, code, settings)
        return
    if provider == "twilio":
        _send_twilio(phone, code, settings)
        return
    if provider == "brandebuzz":
        _send_brandebuzz(phone, code, settings)
        return
    raise SmsSendError(f"unknown SMS provider {provider!r}")


def _send_brandebuzz(phone: str, code: str, settings: Settings) -> None:
    """BrandeBuzz's sms.php. It answers with a bare number (the message id)
    when it accepts the message and with a short text ("Sender Name can't
    blank") when it does not.

    Sent as a POST body, not a query string: the account password must not
    end up in a URL that proxies and request logs record. The gateway is
    plain http only (https does not answer), so this is still unencrypted
    on the wire.
    """
    if not (
        settings.brandebuzz_username
        and settings.brandebuzz_password
        and settings.brandebuzz_sender_id
        and settings.brandebuzz_otp_template_id
    ):
        raise SmsSendError(
            "BRANDEBUZZ_USERNAME, BRANDEBUZZ_PASSWORD, BRANDEBUZZ_SENDER_ID and "
            "BRANDEBUZZ_OTP_TEMPLATE_ID must be set"
        )
    message = settings.brandebuzz_otp_template.replace("{#var#}", code)
    try:
        response = httpx.post(
            settings.brandebuzz_api_url,
            data={
                "username": settings.brandebuzz_username,
                "password": settings.brandebuzz_password,
                "from": settings.brandebuzz_sender_id,
                "to": phone.lstrip("+"),
                "msg": message,
                "templateid": settings.brandebuzz_otp_template_id,
            },
            timeout=_TIMEOUT_S,
        )
    except httpx.HTTPError as exc:
        # The type only: some httpx errors quote the request, and this one
        # carries the account password.
        raise SmsSendError(f"BrandeBuzz request failed ({type(exc).__name__})") from None
    body = response.text.strip()
    if response.status_code >= 400 or not body.isdigit():
        raise SmsSendError(f"BrandeBuzz refused the message: HTTP {response.status_code} {body[:120]!r}")
    logger.info("BrandeBuzz accepted the sign-in SMS to %s as message id %s", mask_phone(phone), body)
    if settings.brandebuzz_check_delivery:
        _check_brandebuzz_delivery(body, phone, settings)


def _check_brandebuzz_delivery(job_id: str, phone: str, settings: Settings) -> None:
    """Raise SmsSendError if BrandeBuzz's delivery report already says the
    operator rejected the message. Anything unclear (no report yet, the
    lookup failing, an unfamiliar reply) is NOT an error: only a report
    that starts with "Failed" counts, and the code is left to arrive."""
    time.sleep(_DLR_WAIT_S)
    try:
        response = httpx.post(
            settings.brandebuzz_api_url.rsplit("/", 1)[0] + "/get_dlr_status.php",
            data={
                "username": settings.brandebuzz_username,
                "password": settings.brandebuzz_password,
                "job_id": job_id,
            },
            timeout=_TIMEOUT_S,
        )
        reports = response.json().get("Report") or []
    except (httpx.HTTPError, ValueError, AttributeError):
        return
    for report in reports:
        text = str(report.get("DlrText") or "")
        if text.lower().startswith("failed"):
            raise SmsSendError(f"BrandeBuzz message {job_id} to {mask_phone(phone)} was rejected: {text[:160]}")


def _send_msg91(phone: str, code: str, settings: Settings) -> None:
    if not settings.msg91_auth_key or not settings.msg91_template_id:
        raise SmsSendError("MSG91_AUTH_KEY and MSG91_TEMPLATE_ID must be set")
    try:
        response = httpx.post(
            "https://control.msg91.com/api/v5/otp",
            params={
                "template_id": settings.msg91_template_id,
                "mobile": phone.lstrip("+"),
                "otp": code,
            },
            headers={"authkey": settings.msg91_auth_key, "accept": "application/json"},
            timeout=_TIMEOUT_S,
        )
        body = response.json()
    except (httpx.HTTPError, ValueError) as exc:
        raise SmsSendError(f"MSG91 request failed: {exc}") from exc
    if response.status_code >= 400 or body.get("type") != "success":
        raise SmsSendError(f"MSG91 refused the message: {body.get('message', response.status_code)}")


def _send_twilio(phone: str, code: str, settings: Settings) -> None:
    sid, token, sender = settings.twilio_account_sid, settings.twilio_auth_token, settings.twilio_from_number
    if not sid or not token or not sender:
        raise SmsSendError("TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN and TWILIO_FROM_NUMBER must be set")
    try:
        response = httpx.post(
            f"https://api.twilio.com/2010-04-01/Accounts/{sid}/Messages.json",
            data={
                "From": sender,
                "To": phone,
                "Body": f"{code} is your Goharit sign-in code. It expires in 5 minutes. Do not share it.",
            },
            auth=(sid, token),
            timeout=_TIMEOUT_S,
        )
    except httpx.HTTPError as exc:
        raise SmsSendError(f"Twilio request failed: {exc}") from exc
    if response.status_code >= 400:
        raise SmsSendError(f"Twilio refused the message: HTTP {response.status_code} {response.text[:200]}")
