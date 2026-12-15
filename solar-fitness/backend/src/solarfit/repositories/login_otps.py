"""One new customer account waiting for its SMS code (routers/app_auth.py).

A row is made when a customer signs up (or signs in without having entered
the code yet), and is used up when the right code is entered. Only a keyed hash of the code is
stored, never the code itself. Starting a new sign-in throws away the
user's earlier unfinished ones, so at most one code works at a time.
"""

from __future__ import annotations

import hashlib
import hmac
import secrets
import uuid
from datetime import datetime

from sqlalchemy import DateTime, ForeignKey, Integer, String, delete, func
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import Mapped, Session, mapped_column

from solarfit.db import Base

__all__ = [
    "LoginOtpRow",
    "code_matches",
    "create_challenge",
    "get_challenge",
    "hash_code",
    "new_code",
]

CODE_DIGITS = 6


class LoginOtpRow(Base):
    __tablename__ = "login_otp_challenges"

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, server_default=func.gen_random_uuid()
    )
    user_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True
    )
    # Where the current code went (E.164). NULL until a code is sent.
    phone: Mapped[str | None] = mapped_column(String(32), nullable=True)
    code_hash: Mapped[str | None] = mapped_column(String(64), nullable=True)
    # The current code stops working at code_expires_at; the whole sign-in
    # (resends included) at expires_at.
    code_expires_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    attempts: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    send_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    last_sent_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    consumed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )


def new_code() -> str:
    return f"{secrets.randbelow(10**CODE_DIGITS):0{CODE_DIGITS}d}"


def hash_code(secret: str, challenge_id: uuid.UUID, code: str) -> str:
    """HMAC, keyed with the server secret and bound to the challenge, so a
    leaked table row cannot be brute-forced offline from 10^6 codes."""
    message = f"{challenge_id}:{code}".encode()
    return hmac.new(secret.encode(), message, hashlib.sha256).hexdigest()


def code_matches(secret: str, row: LoginOtpRow, code: str) -> bool:
    if row.code_hash is None:
        return False
    return hmac.compare_digest(row.code_hash, hash_code(secret, row.id, code))


def create_challenge(session: Session, *, user_id: uuid.UUID, expires_at: datetime) -> LoginOtpRow:
    session.execute(delete(LoginOtpRow).where(LoginOtpRow.user_id == user_id))
    row = LoginOtpRow(user_id=user_id, expires_at=expires_at, attempts=0, send_count=0)
    session.add(row)
    session.flush()
    return row


def get_challenge(session: Session, challenge_id: str) -> LoginOtpRow | None:
    try:
        key = uuid.UUID(str(challenge_id))
    except ValueError:
        return None
    return session.get(LoginOtpRow, key)
