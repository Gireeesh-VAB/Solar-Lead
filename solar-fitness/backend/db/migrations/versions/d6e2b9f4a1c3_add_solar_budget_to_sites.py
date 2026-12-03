"""add solar budget to sites

The customer's own answer to "what is your budget for solar?", asked on
the check wizard's Review & start step. Stored as entered (whole rupees)
so admins and vendors can see what the customer is ready to spend.

Additive and nullable: the question is optional, existing rows stay NULL,
and every code path that does not set it is untouched.

Revision ID: d6e2b9f4a1c3
Revises: c4a7e1d9b256
Create Date: 2026-12-03

"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "d6e2b9f4a1c3"
down_revision: str | Sequence[str] | None = "c4a7e1d9b256"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("sites", sa.Column("solar_budget_inr", sa.Integer(), nullable=True))


def downgrade() -> None:
    op.drop_column("sites", "solar_budget_inr")
