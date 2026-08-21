"""baseline (intentionally empty)

This revision creates NO tables. It exists so that the migration chain, the
``alembic_version`` table, and the ``alembic upgrade head`` / ``alembic current``
commands are real and wired at the scaffold gate rather than asserted to work later.

The real schema lands in Phase 1 as ``0002_*`` (see `spec/roadmap.md` -> Phase 1,
slice P1-A). Do not add tables here.

Revision ID: 0001
Revises:
Create Date: 2026-08-21
"""

from __future__ import annotations

from collections.abc import Sequence

revision: str = "0001"
down_revision: str | None = None
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    """No-op: the baseline is an empty database."""


def downgrade() -> None:
    """No-op: nothing was created."""
