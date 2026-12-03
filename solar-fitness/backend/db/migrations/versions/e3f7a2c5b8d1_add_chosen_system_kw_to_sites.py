"""add chosen system size to sites

The system size (kW) the customer picked on the "What's on your roof"
step, from the recommendation and the options around it
(engine/system_size.py). When set, the assessment sizes the system to it
instead of to the electricity bill — still never beyond what the roof
and the other physical/regulatory limits allow.

Additive and nullable: existing rows stay NULL and are sized exactly as
before.

Revision ID: e3f7a2c5b8d1
Revises: d6e2b9f4a1c3
Create Date: 2026-12-03

"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "e3f7a2c5b8d1"
down_revision: str | Sequence[str] | None = "d6e2b9f4a1c3"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("sites", sa.Column("chosen_system_kw", sa.Float(), nullable=True))


def downgrade() -> None:
    op.drop_column("sites", "chosen_system_kw")
