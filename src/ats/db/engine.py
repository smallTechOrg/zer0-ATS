"""SQLAlchemy engine, session factory, and the ``reset_engine()`` test seam.

SQLite is the production engine for this app (`architecture.md` -> Stack), so there is
exactly one engine construction path and tests run on it — pointed at
``ATS_TEST_DATABASE_URL`` rather than at a different database technology.

Everything here is lazy: the engine is built on first use, never at import time, so
module import order (config, migrations, web app) can never deadlock or half-initialise.
"""

from __future__ import annotations

import os
import sqlite3
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path

from sqlalchemy import Engine, create_engine, event
from sqlalchemy.engine import URL, make_url
from sqlalchemy.orm import Session, sessionmaker

_engine: Engine | None = None
_session_factory: sessionmaker[Session] | None = None


def get_database_url(url: str | None = None) -> str:
    """Resolve the database URL.

    Precedence: explicit argument > ``ats.config`` settings (which itself reads
    ``ATS_DATABASE_URL`` from the environment / ``.env``). The URL has exactly one
    source of truth; it is deliberately *not* duplicated into ``alembic.ini``.
    """
    if url:
        return url

    # Imported lazily: `ats.config` is owned by another module and may import logging
    # setup; keeping this inside the function makes import order irrelevant.
    from ats.config import get_settings

    return str(get_settings().database_url)


def ensure_sqlite_directory(url: str | URL) -> Path | None:
    """Create the parent directory of a SQLite file if it does not exist.

    ``data/`` is gitignored, so on a clean clone the directory is simply absent and
    SQLite would fail with "unable to open database file" rather than creating it.
    Returns the resolved database path, or ``None`` for non-file databases
    (in-memory, or a non-SQLite backend).
    """
    parsed = make_url(url) if isinstance(url, str) else url
    if not parsed.drivername.startswith("sqlite"):
        return None

    database = parsed.database
    if not database or database == ":memory:":
        return None

    path = Path(database).expanduser()
    if not path.is_absolute():
        path = Path.cwd() / path
    path = Path(os.path.normpath(path))
    path.parent.mkdir(parents=True, exist_ok=True)
    return path


def _apply_sqlite_pragmas(dbapi_connection: object, _connection_record: object) -> None:
    """WAL + foreign keys, applied to every new connection.

    WAL is required by the spec (one writer process, concurrent dashboard reads).
    ``foreign_keys`` is OFF by default in SQLite, which would silently void every
    relationship constraint the schema declares from Phase 1 onward.
    """
    if not isinstance(dbapi_connection, sqlite3.Connection):
        return
    cursor = dbapi_connection.cursor()
    try:
        cursor.execute("PRAGMA journal_mode=WAL")
        cursor.execute("PRAGMA foreign_keys=ON")
        cursor.execute("PRAGMA synchronous=NORMAL")
        cursor.execute("PRAGMA busy_timeout=5000")
    finally:
        cursor.close()


def create_db_engine(url: str | None = None) -> Engine:
    """Build a fresh Engine for ``url`` without touching module-level state."""
    resolved = get_database_url(url)
    parsed = make_url(resolved)
    ensure_sqlite_directory(parsed)

    connect_args: dict[str, object] = {}
    if parsed.drivername.startswith("sqlite"):
        # The scheduler thread and request handlers share the engine's pool.
        connect_args["check_same_thread"] = False

    engine = create_engine(
        parsed,
        future=True,
        pool_pre_ping=True,
        connect_args=connect_args,
    )

    if parsed.drivername.startswith("sqlite"):
        event.listen(engine, "connect", _apply_sqlite_pragmas)

    return engine


def get_engine(url: str | None = None) -> Engine:
    """Return the process-wide Engine, creating it on first use.

    Passing ``url`` when an engine already exists for a *different* URL rebuilds it —
    this is how ``tests/conftest.py`` points the process at ``ATS_TEST_DATABASE_URL``
    without mutating global environment state.
    """
    global _engine, _session_factory

    if _engine is not None:
        if url is None or make_url(url) == _engine.url:
            return _engine
        reset_engine()

    _engine = create_db_engine(url)
    _session_factory = sessionmaker(bind=_engine, autoflush=False, expire_on_commit=False)
    return _engine


def get_session_factory(url: str | None = None) -> sessionmaker[Session]:
    """Return the sessionmaker bound to the current Engine."""
    get_engine(url)
    assert _session_factory is not None  # noqa: S101 - set in lockstep with _engine
    return _session_factory


def reset_engine() -> None:
    """Dispose of the current Engine and clear the cached factory.

    The test seam named in `architecture.md` -> Layout. Also the correct way to release
    the SQLite file handle before deleting a test database on Windows, where an open
    handle makes the file undeletable.
    """
    global _engine, _session_factory

    if _engine is not None:
        _engine.dispose()
    _engine = None
    _session_factory = None


@contextmanager
def get_session(url: str | None = None) -> Iterator[Session]:
    """Transactional session scope: commit on success, roll back on any exception."""
    session = get_session_factory(url)()
    try:
        yield session
        session.commit()
    except Exception:
        session.rollback()
        raise
    finally:
        session.close()


class SessionLocal:
    """Callable shim so ``SessionLocal()`` works without eager engine construction.

    Declared as a class rather than a module-level ``sessionmaker`` instance because the
    engine must not be built at import time; the call site's ergonomics are identical.
    """

    def __new__(cls, url: str | None = None) -> Session:  # type: ignore[misc]
        return get_session_factory(url)()


__all__ = [
    "SessionLocal",
    "create_db_engine",
    "ensure_sqlite_directory",
    "get_database_url",
    "get_engine",
    "get_session",
    "get_session_factory",
    "reset_engine",
]
