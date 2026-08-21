"""Shared test harness.

Responsibilities (scaffold scope only):

* Point the whole test session at ``ATS_TEST_DATABASE_URL`` (``data/ats_test.db``) so no
  test can ever touch the real ``data/ats.db``. SQLite is the *production* engine for this
  app (`spec/architecture.md` -> Stack), so this is the production engine pointed at a
  different file — never a lighter stand-in.
* Create the test database at the start of the session and drop it at the end, as
  `architecture.md` -> Testing conventions requires.
* Make ``data/`` and ``data/logs/`` exist so a clean clone can run the suite.
* Refuse network access from ``tests/unit`` — unit tests are pure and deterministic.

The Playwright server fixture named in the layout arrives with the Phase 1 E2E suite.
"""

from __future__ import annotations

import contextlib
import os
import socket
from collections.abc import Iterator
from pathlib import Path

import pytest

REPO_ROOT = Path(__file__).resolve().parents[1]

#: Fallback used only if ``ATS_TEST_DATABASE_URL`` is absent from the environment; it is
#: the same default ``Settings`` carries, restated here because this must run *before*
#: any application module is imported.
_DEFAULT_TEST_DATABASE_URL = "sqlite:///./data/ats_test.db"


def _test_database_url() -> str:
    return os.environ.get("ATS_TEST_DATABASE_URL", _DEFAULT_TEST_DATABASE_URL).strip()


def _redirect_process_at_the_test_database() -> str:
    """Set ``ATS_DATABASE_URL`` to the test database for the whole process.

    Done at conftest *import* time, which pytest guarantees happens before any test module
    is imported, so nothing can capture the production URL first. A real environment
    variable also outranks any ``.env`` entry in pydantic-settings, so a developer's local
    ``.env`` cannot pull the suite back onto the production file.
    """
    url = _test_database_url()
    os.environ["ATS_DATABASE_URL"] = url
    # The scheduler must never start under test (`architecture.md` -> Operations).
    os.environ["ATS_SCHEDULER_ENABLED"] = "false"
    return url


TEST_DATABASE_URL = _redirect_process_at_the_test_database()


def _sqlite_path(url: str) -> Path | None:
    """Filesystem path behind a SQLite URL, or ``None`` for non-file databases."""
    from sqlalchemy.engine import make_url

    parsed = make_url(url)
    if not parsed.drivername.startswith("sqlite"):
        return None
    if not parsed.database or parsed.database == ":memory:":
        return None
    path = Path(parsed.database).expanduser()
    if not path.is_absolute():
        path = REPO_ROOT / path
    return Path(os.path.normpath(path))


def _remove_sqlite_files(path: Path) -> None:
    """Delete the database file and its WAL/SHM siblings, ignoring what is not there."""
    siblings = (path, path.with_name(path.name + "-wal"), path.with_name(path.name + "-shm"))
    for candidate in siblings:
        with contextlib.suppress(FileNotFoundError):
            candidate.unlink()


@pytest.fixture(scope="session", autouse=True)
def runtime_directories() -> Path:
    """A clean clone has no ``data/`` (it is gitignored) — make it before anything writes."""
    data_dir = REPO_ROOT / "data"
    (data_dir / "logs").mkdir(parents=True, exist_ok=True)
    (data_dir / "files").mkdir(parents=True, exist_ok=True)
    return data_dir


@pytest.fixture(scope="session", autouse=True)
def test_database(runtime_directories: Path) -> Iterator[str]:
    """Create the dedicated test database for the session and drop it afterwards."""
    from ats.db.engine import get_engine, reset_engine

    # Arrange: start from no leftover file, and from an engine that has not yet been built.
    reset_engine()
    path = _sqlite_path(TEST_DATABASE_URL)
    if path is not None:
        path.parent.mkdir(parents=True, exist_ok=True)
        _remove_sqlite_files(path)

    # Act: build the engine and open one connection, which creates the SQLite file.
    engine = get_engine(TEST_DATABASE_URL)
    with engine.connect():
        pass

    yield TEST_DATABASE_URL

    # Teardown: release the file handle first — Windows will not delete an open file.
    reset_engine()
    if path is not None:
        _remove_sqlite_files(path)


@pytest.fixture
def settings():
    """Freshly resolved application settings, uncached between tests."""
    from ats.config import get_settings, reset_settings_cache

    reset_settings_cache()
    resolved = get_settings()
    yield resolved
    reset_settings_cache()


@pytest.fixture
def client():
    """A ``TestClient`` over the real ASGI app built by ``create_app()``."""
    from fastapi.testclient import TestClient

    from ats.web.app import create_app

    with TestClient(create_app()) as test_client:
        yield test_client


#: Loopback is not "the network": asyncio's event loop on Windows builds its self-pipe
#: from a 127.0.0.1 socket pair, and Starlette's TestClient needs that event loop.
_LOOPBACK_HOSTS = {"127.0.0.1", "::1", "localhost", "0.0.0.0", "::"}


def _is_loopback(address: object) -> bool:
    if isinstance(address, tuple) and address:
        return str(address[0]) in _LOOPBACK_HOSTS
    return False


@pytest.fixture(autouse=True)
def no_network_in_unit_tests(request: pytest.FixtureRequest, monkeypatch: pytest.MonkeyPatch):
    """`tests/unit` is pure: any connection that leaves this machine is a test-design bug.

    Integration and E2E suites deliberately talk to the real services the spec names, so
    the guard applies only under ``tests/unit``. Loopback stays open — see above.
    """
    if "unit" not in Path(str(request.node.fspath)).parts:
        yield
        return

    real_connect = socket.socket.connect

    def _refuse(self: socket.socket, address: object, *args: object, **kwargs: object):
        if _is_loopback(address):
            return real_connect(self, address, *args, **kwargs)
        raise AssertionError(
            "tests/unit must not use the network. Move this test to tests/integration, "
            f"or use the labelled stub provider. Attempted connection to {address!r}."
        )

    monkeypatch.setattr(socket.socket, "connect", _refuse)
    yield
    monkeypatch.setattr(socket.socket, "connect", real_connect)
