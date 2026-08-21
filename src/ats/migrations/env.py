"""Alembic environment.

Two things here are not optional:

1. The URL comes from ``ats.config`` (via ``ats.db.engine``), never from ``alembic.ini``.
2. ``render_as_batch=True`` — SQLite cannot ``ALTER COLUMN`` / ``DROP COLUMN``; batch mode
   makes later phases' migrations expressible at all. Combined with the naming convention
   on ``Base.metadata``, constraints stay reproducible across table rebuilds.
"""

from __future__ import annotations

import os
from logging.config import fileConfig

from alembic import context
from sqlalchemy import Connection

from ats.db.base import Base
from ats.db.engine import create_db_engine, ensure_sqlite_directory

config = context.config

if config.config_file_name is not None:
    fileConfig(config.config_file_name)

# Empty at the scaffold gate — no models exist yet. Phase 1 populates it by importing
# `ats.db.models`, which registers every table on this same MetaData.
target_metadata = Base.metadata


def _resolve_url() -> str:
    """`-x db_url=...` > ATS_DATABASE_URL > ats.config default."""
    x_args = context.get_x_argument(as_dictionary=True)
    override = x_args.get("db_url") or os.environ.get("ATS_DATABASE_URL")
    if override:
        return override

    from ats.db.engine import get_database_url

    return get_database_url()


def _configure(**kwargs: object) -> None:
    context.configure(
        target_metadata=target_metadata,
        render_as_batch=True,  # mandatory for SQLite
        compare_type=True,
        compare_server_default=True,
        **kwargs,  # type: ignore[arg-type]
    )


def run_migrations_offline() -> None:
    """Emit SQL to stdout without a DBAPI connection."""
    url = _resolve_url()
    _configure(url=url, literal_binds=True, dialect_opts={"paramstyle": "named"})

    with context.begin_transaction():
        context.run_migrations()


def _run(connection: Connection) -> None:
    _configure(connection=connection)
    with context.begin_transaction():
        context.run_migrations()


def run_migrations_online() -> None:
    """Run migrations against a live connection.

    Reuses ``ats.db.engine.create_db_engine`` so the WAL/foreign-key pragmas and the
    ``data/`` directory creation are identical to the application's own engine.
    """
    url = _resolve_url()
    ensure_sqlite_directory(url)
    connectable = create_db_engine(url)

    try:
        with connectable.connect() as connection:
            _run(connection)
    finally:
        connectable.dispose()


if context.is_offline_mode():
    run_migrations_offline()
else:
    run_migrations_online()
