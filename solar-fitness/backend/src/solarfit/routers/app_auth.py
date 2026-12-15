from __future__ import annotations

import logging
import math
from datetime import UTC, datetime, timedelta
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException, Request, status
from pydantic import BaseModel, ConfigDict, Field
from pydantic.alias_generators import to_camel
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from solarfit.auth import check_rate_limit
from solarfit.auth_users import (
    AuthenticatedUser,
    create_access_token,
    current_user,
    hash_password,
    verify_password,
)
from solarfit.config import get_settings
from solarfit.db import get_session, session_scope
from solarfit.repositories import audit as audit_repo
from solarfit.repositories import login_otps as otp_repo
from solarfit.repositories import users as users_repo
from solarfit.repositories.login_otps import LoginOtpRow
from solarfit.repositories.users import STATUS_PENDING_OTP, UserRow
from solarfit.routers.common import actor_audit_fields, request_audit_meta
from solarfit.sms import SmsSendError, mask_phone, normalize_phone, send_login_code

router = APIRouter(prefix="/app/auth", tags=["app-auth"])
logger = logging.getLogger(__name__)

MIN_PASSWORD_LENGTH = 8

# Deliberately simple — a permissive shape check, not full RFC 5322
# validation. pydantic's EmailStr needs the email-validator package,
# which isn't a dependency of this project; a bad address still just
# fails to receive anything, so a shape check is enough at this boundary.
_EMAIL_PATTERN = r"^[^@\s]+@[^@\s]+\.[^@\s]+$"

# Login attempts are keyed by the email being attempted, not a stable
# caller identity (there isn't one before login succeeds) — same
# fixed-window counter auth.py's API-key path already uses, reused as-is
# rather than reinventing rate limiting for this second auth surface.
LOGIN_RATE_LIMIT_PER_MINUTE = 10

# SMS code a customer enters once, when creating their account
# (Settings.customer_login_otp). A code works for OTP_CODE_TTL and
# OTP_MAX_ATTEMPTS wrong guesses; the whole attempt, resends included, for
# OTP_CHALLENGE_TTL and OTP_MAX_SENDS codes. After that the customer starts
# again. Signing in to a confirmed account never asks for a code.
OTP_CODE_TTL = timedelta(minutes=5)
OTP_CHALLENGE_TTL = timedelta(minutes=15)
OTP_MAX_ATTEMPTS = 5
OTP_MAX_SENDS = 5
OTP_RESEND_COOLDOWN = timedelta(seconds=30)
OTP_SMS_PER_MINUTE = 3

# Matches routers/app_checks.py::_GUEST_EMAIL_SUFFIX: the hidden guest
# accounts (frontend lib/api/auth.ts) sign in with a stored password and
# have no phone, so they never get the SMS step.
_GUEST_EMAIL_SUFFIX = "@guest.goharit.local"

_SIGN_IN_AGAIN = "This sign-in has expired. Please sign in again."


class _CamelModel(BaseModel):
    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True)


class SignupRequest(_CamelModel):
    email: str = Field(pattern=_EMAIL_PATTERN, max_length=255)
    password: str = Field(min_length=MIN_PASSWORD_LENGTH)
    name: str = Field(min_length=1, max_length=255)
    owner_org: str = Field(min_length=1, max_length=255)
    # Where the sign-up code goes; required when a code is asked for.
    phone: str | None = Field(default=None, max_length=32)


class LoginRequest(_CamelModel):
    email: str = Field(pattern=_EMAIL_PATTERN, max_length=255)
    password: str


class ChangePasswordRequest(_CamelModel):
    current_password: str
    new_password: str = Field(min_length=MIN_PASSWORD_LENGTH)


class UserOut(_CamelModel):
    id: str
    email: str
    role: str
    name: str
    owner_org: str | None
    vendor_id: str | None
    tier: str | None
    status: str | None
    billing_contact_email: str | None
    created_at: datetime


class AuthResponse(_CamelModel):
    token: str
    user: UserOut


class OtpChallengeResponse(_CamelModel):
    """The answer to signing up: now enter the SMS code. No token yet —
    /otp/verify issues it. /login answers this too for an account whose
    code was never entered."""

    otp_required: Literal[True] = True
    challenge_id: str
    # Last 4 digits of the number the code went to. None: the account has
    # no usable phone, so the customer must give one via /otp/send first.
    phone_hint: str | None
    code_sent: bool
    resend_in_seconds: int


class OtpSendRequest(_CamelModel):
    challenge_id: str
    # Only read when the account has no usable phone of its own; a number
    # sent for an account that has one is ignored, so knowing the password
    # is never enough to redirect the code to another phone.
    phone: str | None = Field(default=None, max_length=32)


class OtpVerifyRequest(_CamelModel):
    challenge_id: str
    code: str = Field(pattern=r"^\d{6}$")


def _user_out(row: UserRow) -> UserOut:
    return UserOut(
        id=str(row.id),
        email=row.email,
        role=row.role,
        name=row.name,
        owner_org=row.owner_org,
        vendor_id=str(row.vendor_id) if row.vendor_id else None,
        tier=row.tier,
        status=row.status,
        billing_contact_email=row.billing_contact_email,
        created_at=row.created_at,
    )


@router.post(
    "/signup",
    response_model=AuthResponse | OtpChallengeResponse,
    status_code=status.HTTP_201_CREATED,
)
def signup(
    payload: SignupRequest, request: Request, session: Annotated[Session, Depends(get_session)]
) -> AuthResponse | OtpChallengeResponse:
    """Self-service — customer role only, hardcoded here regardless of
    anything a client might send. Admin and vendor accounts are
    provisioned elsewhere, not through this endpoint.

    With Settings.customer_login_otp, a new account has to prove its phone:
    the answer is an OtpChallengeResponse and /otp/verify issues the token.
    Signing up again for an account that never entered its code starts it
    over (nothing can belong to it: it was never given a token).

    owner_org is a free-text company/account name: signing up with one
    that already exists joins it as an additional seat (see
    repositories/users.py::list_by_owner_org) rather than erroring —
    there's no separate "create an org" step to fail against.
    """
    needs_code = _otp_applies("customer", payload.email)
    phone = (payload.phone or "").strip() or None
    send_to = normalize_phone(phone, get_settings().sms_default_country_code)
    if needs_code and send_to is None:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Enter a valid 10-digit mobile number.")

    fields = {
        "password_hash": hash_password(payload.password),
        "name": payload.name,
        "owner_org": payload.owner_org,
        "phone": phone,
        "status": STATUS_PENDING_OTP if needs_code else "active",
    }
    duplicate = HTTPException(status.HTTP_409_CONFLICT, "an account with this email already exists")
    row = users_repo.get_by_email(session, payload.email)
    if row is None:
        try:
            row = users_repo.create_user(session, email=payload.email, role="customer", **fields)
        except IntegrityError as exc:
            session.rollback()
            raise duplicate from exc
    elif row.status == STATUS_PENDING_OTP:
        for key, value in fields.items():
            setattr(row, key, value)
        session.flush()
    else:
        raise duplicate

    if needs_code:
        now = datetime.now(UTC)
        challenge = otp_repo.create_challenge(session, user_id=row.id, expires_at=now + OTP_CHALLENGE_TTL)
        _send_code(session, request, row, challenge, send_to, now)
        session.commit()
        return _challenge_response(challenge, now)

    # Explicit commit here, not left to get_session()'s post-yield teardown:
    # FastAPI runs yield-dependency cleanup for sync (threadpool) routes
    # after the response has already been sent to the client, so a fast
    # client (e.g. a browser firing an immediate follow-up call with the
    # new bearer token) can lose the race against the commit and see
    # "invalid or expired token" on a brand-new, correctly-issued token —
    # reproduced via a Playwright-driven signup immediately followed by a
    # PATCH /app/customer/profile call. Committing before we return closes
    # that window for the one flow guaranteed to have an immediate
    # follow-up request (signup -> profile update -> home).
    session.commit()

    token = create_access_token(str(row.id), row.role)
    return AuthResponse(token=token, user=_user_out(row))


@router.post("/login", response_model=AuthResponse | OtpChallengeResponse)
def login(
    payload: LoginRequest, request: Request, session: Annotated[Session, Depends(get_session)]
) -> AuthResponse | OtpChallengeResponse:
    """Email and password, and the token straight away. The one exception:
    a customer who signed up but never entered the SMS code gets an
    OtpChallengeResponse, to finish creating the account."""
    allowed, _remaining = check_rate_limit(f"login:{payload.email}", LOGIN_RATE_LIMIT_PER_MINUTE)
    if not allowed:
        raise HTTPException(
            status.HTTP_429_TOO_MANY_REQUESTS,
            f"rate limit of {LOGIN_RATE_LIMIT_PER_MINUTE}/min exceeded",
            headers={"Retry-After": "60"},
        )

    row = users_repo.get_by_email(session, payload.email)
    # Same message whether the email is unknown or the password is wrong —
    # distinguishing them tells an attacker which of their guesses is a
    # real account, the same anti-enumeration reasoning auth.py already
    # applies to unknown-vs-revoked API keys.
    if row is None or not verify_password(payload.password, row.password_hash):
        # Own transaction, committed before raising: get_session()'s
        # teardown rolls back on any exception out of this function (see
        # db.py::session_scope), which would otherwise silently discard
        # the very audit row a failed-login attempt exists to record.
        with session_scope() as audit_session:
            audit_repo.write_audit_log(
                audit_session,
                actor=payload.email,
                action="auth.login_failed",
                target=payload.email,
                details=f"failed login attempt for {payload.email}",
                actor_id=str(row.id) if row is not None else None,
                actor_type=row.role if row is not None else None,
                actor_role=row.role if row is not None else None,
                entity_type="user",
                entity_id=str(row.id) if row is not None else payload.email,
                **request_audit_meta(request),
            )
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "invalid email or password")

    if row.status == STATUS_PENDING_OTP and _otp_applies(row.role, row.email):
        now = datetime.now(UTC)
        challenge = otp_repo.create_challenge(session, user_id=row.id, expires_at=now + OTP_CHALLENGE_TTL)
        phone = _account_phone(row)
        if phone is not None:
            _send_code(session, request, row, challenge, phone, now)
        # Committed before returning, for the same reason as signup() above:
        # the very next request (/otp/send or /otp/verify) must find the row.
        session.commit()
        return _challenge_response(challenge, now)

    return _complete_login(session, request, row, how="password")


@router.post("/otp/send", response_model=OtpChallengeResponse)
def send_otp(
    payload: OtpSendRequest, request: Request, session: Annotated[Session, Depends(get_session)]
) -> OtpChallengeResponse:
    """Send the sign-in code: again ("Resend code"), or for the first time
    to the number a customer without a phone on their account just gave."""
    now = datetime.now(UTC)
    challenge, row = _open_challenge(session, payload.challenge_id, now)

    phone = _account_phone(row)
    if phone is None:
        if payload.phone is None and challenge.phone:
            # "Resend code" after the customer already gave a number for this
            # sign-in: it sends no phone, so reuse the one they proved they
            # typed. (A number sent again, valid or not, is read below, so a
            # typo can still be corrected.)
            phone = challenge.phone
        else:
            phone = normalize_phone(payload.phone, get_settings().sms_default_country_code)
            if phone is None:
                raise HTTPException(status.HTTP_400_BAD_REQUEST, "Enter a valid 10-digit mobile number.")

    wait = _resend_in(challenge, now)
    if wait > 0:
        raise HTTPException(
            status.HTTP_429_TOO_MANY_REQUESTS,
            f"Please wait {wait} seconds before asking for another code.",
            headers={"Retry-After": str(wait)},
        )
    if challenge.send_count >= OTP_MAX_SENDS:
        raise HTTPException(status.HTTP_429_TOO_MANY_REQUESTS, "Too many codes sent. Please sign in again.")

    _send_code(session, request, row, challenge, phone, now)
    session.commit()
    return _challenge_response(challenge, now)


@router.post("/otp/verify", response_model=AuthResponse)
def verify_otp(
    payload: OtpVerifyRequest, request: Request, session: Annotated[Session, Depends(get_session)]
) -> AuthResponse:
    """The code from the SMS, which confirms the account and is swapped for
    the bearer token. Errors are 400,
    never 401: the frontend treats a 401 as "your session expired"."""
    now = datetime.now(UTC)
    challenge, row = _open_challenge(session, payload.challenge_id, now)
    if challenge.code_hash is None or challenge.code_expires_at is None:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Request a code first.")
    if challenge.code_expires_at <= now:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "This code has expired. Tap “Resend code” for a new one.")

    if not otp_repo.code_matches(get_settings().jwt_secret, challenge, payload.code):
        challenge.attempts += 1
        left = OTP_MAX_ATTEMPTS - challenge.attempts
        if left <= 0:
            challenge.consumed_at = now
        audit_repo.write_audit_log(
            session,
            **_actor(row),
            action="auth.otp_failed",
            target=str(row.id),
            details=f"wrong sign-in code for {row.email} ({challenge.attempts}/{OTP_MAX_ATTEMPTS})",
            entity_type="user",
            entity_id=str(row.id),
            **request_audit_meta(request),
        )
        # Committed before raising: get_session() rolls back on an
        # exception, which would otherwise undo the attempt count.
        session.commit()
        if left <= 0:
            raise HTTPException(status.HTTP_400_BAD_REQUEST, "Too many incorrect codes. Please sign in again.")
        noun = "attempt" if left == 1 else "attempts"
        raise HTTPException(status.HTTP_400_BAD_REQUEST, f"Incorrect code. {left} {noun} left.")

    challenge.consumed_at = now
    if _account_phone(row) is None and challenge.phone:
        # The number the customer just proved they hold becomes the
        # account's phone.
        users_repo.update_profile(session, row.id, phone=challenge.phone)
    response = _complete_login(session, request, row, how="SMS code")
    session.commit()
    return response


def _actor(row: UserRow) -> dict:
    return actor_audit_fields(AuthenticatedUser(id=str(row.id), email=row.email, role=row.role, name=row.name))


def _complete_login(session: Session, request: Request, row: UserRow, *, how: str) -> AuthResponse:
    # A token is about to be issued, so the account is in use from here on and
    # signing up again must no longer be able to start it over.
    if row.status == STATUS_PENDING_OTP:
        row.status = "active"
    users_repo.touch_last_login(session, row.id)
    audit_repo.write_audit_log(
        session,
        **_actor(row),
        action="auth.login",
        target=str(row.id),
        details=f"{row.email} logged in ({how})",
        entity_type="user",
        entity_id=str(row.id),
        **request_audit_meta(request),
    )
    token = create_access_token(str(row.id), row.role)
    return AuthResponse(token=token, user=_user_out(row))


def _otp_applies(role: str, email: str) -> bool:
    return (
        get_settings().customer_login_otp
        and role == "customer"
        and not email.endswith(_GUEST_EMAIL_SUFFIX)
    )


def _account_phone(row: UserRow) -> str | None:
    """The account's own phone in E.164 form, or None when it has none (or
    one too malformed to text)."""
    return normalize_phone(row.phone, get_settings().sms_default_country_code)


def _open_challenge(session: Session, challenge_id: str, now: datetime) -> tuple[LoginOtpRow, UserRow]:
    challenge = otp_repo.get_challenge(session, challenge_id)
    if challenge is None or challenge.consumed_at is not None or challenge.expires_at <= now:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, _SIGN_IN_AGAIN)
    row = users_repo.get_by_id(session, challenge.user_id)
    if row is None:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, _SIGN_IN_AGAIN)
    return challenge, row


def _resend_in(challenge: LoginOtpRow, now: datetime) -> int:
    if challenge.last_sent_at is None:
        return 0
    return max(0, math.ceil((challenge.last_sent_at + OTP_RESEND_COOLDOWN - now).total_seconds()))


def _challenge_response(challenge: LoginOtpRow, now: datetime) -> OtpChallengeResponse:
    return OtpChallengeResponse(
        challenge_id=str(challenge.id),
        phone_hint=mask_phone(challenge.phone) if challenge.phone else None,
        code_sent=challenge.code_hash is not None,
        resend_in_seconds=_resend_in(challenge, now),
    )


def _send_code(
    session: Session,
    request: Request,
    row: UserRow,
    challenge: LoginOtpRow,
    phone: str,
    now: datetime,
) -> None:
    """New code for `challenge`, texted to `phone`. Any earlier code stops
    working. 503 when the SMS cannot be sent (nothing is saved then)."""
    # Per account across all its sign-ins, so repeated logins cannot be
    # used to fire off paid SMS in bulk.
    allowed, _remaining = check_rate_limit(f"otp-sms:{row.id}", OTP_SMS_PER_MINUTE)
    if not allowed:
        raise HTTPException(
            status.HTTP_429_TOO_MANY_REQUESTS,
            "Too many codes requested. Please wait a minute and try again.",
            headers={"Retry-After": "60"},
        )
    code = otp_repo.new_code()
    try:
        send_login_code(phone, code)
    except SmsSendError as exc:
        logger.error("sign-in SMS for user %s failed: %s", row.id, exc)
        raise HTTPException(
            status.HTTP_503_SERVICE_UNAVAILABLE,
            "We couldn't send the code by SMS. Please try again in a moment.",
        ) from exc

    challenge.phone = phone
    challenge.code_hash = otp_repo.hash_code(get_settings().jwt_secret, challenge.id, code)
    challenge.code_expires_at = now + OTP_CODE_TTL
    challenge.attempts = 0
    challenge.send_count += 1
    challenge.last_sent_at = now
    audit_repo.write_audit_log(
        session,
        **_actor(row),
        action="auth.otp_sent",
        target=str(row.id),
        details=f"sign-in code sent by SMS to {mask_phone(phone)}",
        entity_type="user",
        entity_id=str(row.id),
        **request_audit_meta(request),
    )
    session.flush()


@router.get("/me", response_model=UserOut)
def me(
    user: Annotated[AuthenticatedUser, Depends(current_user)],
    session: Annotated[Session, Depends(get_session)],
) -> UserOut:
    row = users_repo.get_by_id(session, user.id)
    if row is None:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "invalid or expired token")
    return _user_out(row)


@router.post("/change-password", status_code=status.HTTP_204_NO_CONTENT)
def change_password(
    payload: ChangePasswordRequest,
    request: Request,
    user: Annotated[AuthenticatedUser, Depends(current_user)],
    session: Annotated[Session, Depends(get_session)],
) -> None:
    """Role-agnostic — any authenticated user (vendor Settings page is
    the first caller, but nothing here is vendor-specific).

    Note this does NOT invalidate the bearer token already in the
    caller's browser: auth is fully stateless (no session/revocation
    store — see auth_users.py's module docstring), so an old token stays
    valid until it naturally expires regardless of a password change.
    That's an existing property of the whole auth system, not something
    this endpoint could fix on its own.
    """
    row = users_repo.get_by_id(session, user.id)
    if row is None or not verify_password(payload.current_password, row.password_hash):
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "current password is incorrect")
    users_repo.update_password(session, user.id, password_hash=hash_password(payload.new_password))
    audit_repo.write_audit_log(
        session,
        **actor_audit_fields(user),
        action="auth.password_changed",
        target=user.id,
        details=f"{user.email} changed their password",
        entity_type="user",
        entity_id=user.id,
        **request_audit_meta(request),
    )
