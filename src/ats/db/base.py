"""Declarative base, naming convention, timestamp mixin, and PK helpers.

No models are declared here. Models arrive in Phase 1 under ``ats.db.models`` and
import ``Base`` from this module so that every table shares one ``MetaData``.

The naming convention is the load-bearing part of this file: SQLite cannot ALTER
constraints in place, so Alembic rewrites tables via batch mode. Batch mode can only
reproduce constraints it can *name*, and SQLite auto-names nothing. Declaring the
convention up front — before a single table exists — means every index and constraint
created from Phase 1 onward is nameable and therefore migratable.
"""

from __future__ import annotations

import uuid
from datetime import UTC, datetime
from typing import Any

from sqlalchemy import DateTime, MetaData, String
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column

# ix_ / uq_ / ck_ / fk_ / pk_ — required for Alembic batch mode on SQLite.
NAMING_CONVENTION: dict[str, str] = {
    "ix": "ix_%(table_name)s_%(column_0_N_name)s",
    "uq": "uq_%(table_name)s_%(column_0_N_name)s",
    "ck": "ck_%(table_name)s_%(constraint_name)s",
    "fk": "fk_%(table_name)s_%(column_0_N_name)s_%(referred_table_name)s",
    "pk": "pk_%(table_name)s",
}

metadata_obj = MetaData(naming_convention=NAMING_CONVENTION)


class Base(DeclarativeBase):
    """Shared declarative base for every ORM model in the application."""

    metadata = metadata_obj


def utcnow() -> datetime:
    """Current UTC time as a **naive** datetime.

    Spec convention (`architecture.md` -> Conventions -> Naming): timestamps are stored
    UTC-naive and rendered in ``ATS_TIMEZONE``. Storing an aware datetime in SQLite would
    round-trip inconsistently across drivers, so the tzinfo is dropped at the boundary.
    """
    return datetime.now(UTC).replace(tzinfo=None)


def new_uuid() -> str:
    """A UUIDv4 as a 32-character hex string — the spec's primary-key format."""
    return uuid.uuid4().hex


def uuid_pk(**kwargs: Any) -> Mapped[str]:
    """Standard primary-key column: ``String(32)`` holding a UUIDv4 hex string."""
    return mapped_column(String(32), primary_key=True, default=new_uuid, **kwargs)


class TimestampMixin:
    """``created_at`` / ``updated_at``, UTC-naive, defaulted in Python."""

    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=False), default=utcnow, nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=False), default=utcnow, onupdate=utcnow, nullable=False
    )


__all__ = [
    "NAMING_CONVENTION",
    "Base",
    "TimestampMixin",
    "metadata_obj",
    "new_uuid",
    "utcnow",
    "uuid_pk",
]
