"""User analytics for the super admin (GET /app/admin/analytics/users).

Read-only, computed from what is already stored: accounts (users), the checks
they made (sites) and the enquiries they raised (assessments). No tracking is
added, so it can only count what leaves a record — a visitor who never starts
using the app is not counted at all.

A "guest" is the hidden account a visitor gets without signing up
(guest-…@guest.goharit.local). It stands for one browser, not one person.
"""

from __future__ import annotations

from collections import Counter
from datetime import UTC, date, datetime, timedelta, timezone
from typing import Annotated

from fastapi import APIRouter, Depends
from pydantic import BaseModel, ConfigDict
from pydantic.alias_generators import to_camel
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from solarfit.auth_users import AuthenticatedUser, require_role
from solarfit.db import get_session
from solarfit.repositories.assessments import AssessmentRow
from solarfit.repositories.sites import SiteRow
from solarfit.repositories.users import STATUS_PENDING_OTP, UserRow

router = APIRouter(prefix="/app/admin/analytics", tags=["app-admin-analytics"])

_GUEST_EMAIL_SUFFIX = "@guest.goharit.local"
_CUSTOMER_ORG_PREFIX = "individual:"
# Days are counted in India time, where the app's customers are.
_IST = timezone(timedelta(hours=5, minutes=30))
_WINDOW_DAYS = 30
_RECENT_LIMIT = 20


class _CamelModel(BaseModel):
    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True)


class UserTotalsOut(_CamelModel):
    registered_customers: int
    guest_visitors: int
    vendor_users: int
    admins: int
    new_customers: int
    new_guests: int
    active_customers: int


class FunnelOut(_CamelModel):
    """Customers and guests together: how far each one got."""

    visitors: int
    ran_a_check: int
    raised_an_enquiry: int


class DailySignupsOut(_CamelModel):
    day: date
    customers: int
    guests: int


class RecentCustomerOut(_CamelModel):
    id: str
    name: str
    email: str
    joined_at: datetime
    last_login_at: datetime | None
    checks: int
    enquiries: int


class RecentGuestOut(_CamelModel):
    """A guest sign-in. No email: a guest's is generated and means nothing."""

    id: str
    first_visit_at: datetime
    # Set only once the guest has had to sign in again; the first visit
    # signs them in without recording it.
    last_login_at: datetime | None
    checks: int
    enquiries: int


class UserAnalyticsOut(_CamelModel):
    window_days: int
    totals: UserTotalsOut
    funnel: FunnelOut
    daily_signups: list[DailySignupsOut]
    recent_customers: list[RecentCustomerOut]
    recent_guests: list[RecentGuestOut]


def _aware(value: datetime) -> datetime:
    return value if value.tzinfo else value.replace(tzinfo=UTC)


@router.get("/users", response_model=UserAnalyticsOut)
def user_analytics(
    session: Annotated[Session, Depends(get_session)],
    _user: Annotated[AuthenticatedUser, Depends(require_role("admin"))],
) -> UserAnalyticsOut:
    today = datetime.now(_IST).date()
    days = [today - timedelta(days=n) for n in range(_WINDOW_DAYS - 1, -1, -1)]
    window_start = datetime.combine(days[0], datetime.min.time(), tzinfo=_IST)

    users = session.execute(
        select(
            UserRow.id,
            UserRow.role,
            UserRow.name,
            UserRow.email,
            UserRow.created_at,
            UserRow.last_login_at,
            UserRow.status,
        ).order_by(UserRow.created_at.desc())
    ).all()

    checks: dict[str, int] = dict(
        session.execute(
            select(SiteRow.owner_org, func.count(SiteRow.id))
            .where(SiteRow.owner_org.startswith(_CUSTOMER_ORG_PREFIX))
            .group_by(SiteRow.owner_org)
        ).all()
    )
    # A check can be assessed more than once; it is still one enquiry.
    enquiries: dict[str, int] = dict(
        session.execute(
            select(AssessmentRow.owner_org, func.count(func.distinct(AssessmentRow.site_id)))
            .where(
                AssessmentRow.owner_org.startswith(_CUSTOMER_ORG_PREFIX),
                AssessmentRow.enquiry_submitted_at.is_not(None),
            )
            .group_by(AssessmentRow.owner_org)
        ).all()
    )
    recently_checked: set[str] = set(
        session.scalars(
            select(AssessmentRow.owner_org)
            .where(
                AssessmentRow.owner_org.startswith(_CUSTOMER_ORG_PREFIX),
                (AssessmentRow.created_at >= window_start)
                | (AssessmentRow.enquiry_submitted_at >= window_start),
            )
            .distinct()
        )
    )

    roles: Counter[str] = Counter()
    new_customers: Counter[date] = Counter()
    new_guests: Counter[date] = Counter()
    active = visitors = ran_a_check = raised_an_enquiry = 0
    recent: list[RecentCustomerOut] = []
    guests: list[RecentGuestOut] = []

    for row in users:
        # Not an account yet: the sign-up code was never entered.
        if row.status == STATUS_PENDING_OTP:
            continue
        if row.role != "customer":
            roles[row.role] += 1
            continue

        org = f"{_CUSTOMER_ORG_PREFIX}{row.id}"
        guest = row.email.endswith(_GUEST_EMAIL_SUFFIX)
        joined = _aware(row.created_at)
        joined_day = joined.astimezone(_IST).date()

        visitors += 1
        ran_a_check += org in checks
        raised_an_enquiry += org in enquiries

        if guest:
            roles["guest"] += 1
            new_guests[joined_day] += 1
            guests.append(
                RecentGuestOut(
                    id=str(row.id),
                    first_visit_at=joined,
                    last_login_at=row.last_login_at,
                    checks=checks.get(org, 0),
                    enquiries=enquiries.get(org, 0),
                )
            )
            continue

        roles["customer"] += 1
        new_customers[joined_day] += 1
        # Signing up doesn't set last_login_at, so joining counts as activity.
        signed_in = row.last_login_at is not None and _aware(row.last_login_at) >= window_start
        active += joined >= window_start or signed_in or org in recently_checked
        if len(recent) < _RECENT_LIMIT:
            recent.append(
                RecentCustomerOut(
                    id=str(row.id),
                    name=row.name,
                    email=row.email,
                    joined_at=joined,
                    last_login_at=row.last_login_at,
                    checks=checks.get(org, 0),
                    enquiries=enquiries.get(org, 0),
                )
            )

    # Latest sign-in first, so a guest who came back rises to the top.
    guests.sort(key=lambda g: _aware(g.last_login_at or g.first_visit_at), reverse=True)

    return UserAnalyticsOut(
        window_days=_WINDOW_DAYS,
        totals=UserTotalsOut(
            registered_customers=roles["customer"],
            guest_visitors=roles["guest"],
            vendor_users=roles["vendor"],
            admins=roles["admin"],
            new_customers=sum(new_customers[d] for d in days),
            new_guests=sum(new_guests[d] for d in days),
            active_customers=active,
        ),
        funnel=FunnelOut(
            visitors=visitors, ran_a_check=ran_a_check, raised_an_enquiry=raised_an_enquiry
        ),
        daily_signups=[
            DailySignupsOut(day=d, customers=new_customers[d], guests=new_guests[d]) for d in days
        ],
        recent_customers=recent,
        recent_guests=guests[:_RECENT_LIMIT],
    )
