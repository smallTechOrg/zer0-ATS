"""Scaffold smoke tests: the skeleton boots, serves, styles, configures, and connects.

These assert real behaviour of the shipped scaffold, not that imports succeed. Each one
would fail if the corresponding piece of the scaffold regressed:

* the JSON envelope shape and its secret-redaction rule
* the dashboard actually rendering its labelled stub *and* its stylesheet
* settings defaults holding with no `.env` at all
* the keyless boot resolving to the visibly-labelled stub provider
* model slugs being config-driven rather than hardcoded
* the production (SQLite) engine building against the test database and connecting

No network, no key, no `.env` required (`spec/architecture.md` -> Testing conventions).
"""

from __future__ import annotations

import os

import pytest
from sqlalchemy import text

from ats.config import Settings
from ats.db.engine import get_engine
from ats.llm.client import Tier, get_llm_client
from ats.llm.stub import STUB_BANNER
from ats.llm.tiers import resolve_model

_ENV_PREFIX = "ATS_"


@pytest.fixture
def pristine_settings(monkeypatch: pytest.MonkeyPatch) -> Settings:
    """Settings as they resolve on a clean clone: no `ATS_*` in the environment, no `.env`.

    The suite itself exports `ATS_DATABASE_URL` (see `tests/conftest.py`), so the variables
    must be cleared explicitly for the "defaults hold" assertions to mean anything.
    """
    for name in list(os.environ):
        if name.startswith(_ENV_PREFIX):
            monkeypatch.delenv(name, raising=False)
    return Settings(_env_file=None)


def test_health_endpoint_returns_the_ok_envelope_without_leaking_secrets(client) -> None:
    # Arrange / Act
    response = client.get("/health")

    # Assert — envelope shape exactly as `architecture.md` -> Error shape defines it.
    assert response.status_code == 200
    payload = response.json()
    assert set(payload) == {"ok", "data"}
    assert payload["ok"] is True

    data = payload["data"]
    assert isinstance(data, dict)
    assert data["status"] == "ok"

    # Assert — secrets are reported by PRESENCE ONLY. Every value must be a bool, and the
    # word "key"/"secret"/"token" must never carry a string payload.
    secrets = data["secrets"]
    assert secrets, "health must report which secrets are configured"
    assert all(isinstance(value, bool) for value in secrets.values()), secrets
    assert "gemini_api_key" in secrets

    body = response.text.lower()
    for leaked in ("aizasy", "client_secret=", "bearer "):
        assert leaked not in body


def test_dashboard_renders_its_labelled_stub_panel_and_links_the_stylesheet(client) -> None:
    # Act
    response = client.get("/")

    # Assert — a real HTML page, not a JSON error.
    assert response.status_code == 200
    assert response.headers["content-type"].startswith("text/html")

    html = response.text
    assert "/static/css/app.css" in html
    # The literal text `architecture.md` -> Frontend conventions mandates for every stub.
    assert "Not built yet" in html
    assert "stub-panel" in html


def test_the_stylesheet_the_dashboard_links_is_served_and_is_not_empty(client) -> None:
    # Act
    response = client.get("/static/css/app.css")

    # Assert — an unstyled 200 is a failed scaffold, so assert real CSS, not just status.
    assert response.status_code == 200
    css = response.text
    assert len(css.strip()) > 200, "app.css is served but effectively empty"
    assert "{" in css and "}" in css
    assert ".stub-panel" in css, "the stub panel the dashboard renders has no styling"


def test_settings_fall_back_to_the_spec_defaults_when_no_env_file_exists(
    pristine_settings: Settings,
) -> None:
    # Assert — the documented defaults, which the README and .env.example both restate.
    assert pristine_settings.port == 8787
    assert pristine_settings.host == "127.0.0.1"
    assert pristine_settings.env == "local"
    assert pristine_settings.database_url == "sqlite:///./data/ats.db"
    assert pristine_settings.database_url.startswith("sqlite")
    assert pristine_settings.test_database_url == "sqlite:///./data/ats_test.db"
    assert pristine_settings.log_file == "data/logs/ats.jsonl"


def test_with_no_api_key_the_boundary_returns_a_visibly_labelled_stub(
    pristine_settings: Settings,
) -> None:
    # Arrange — a clean clone has no key at all.
    assert pristine_settings.has_gemini_api_key is False
    assert pristine_settings.resolved_llm_provider == "stub"

    # Act
    llm = get_llm_client(pristine_settings)
    from ats.llm.client import LLMRequest

    reply = llm.generate(LLMRequest(prompt="anything", tier=Tier.FAST, node="smoke"))

    # Assert — the output announces itself as a stub, so it can never pass for a real answer.
    assert reply.provider == "stub"
    assert STUB_BANNER in reply.text
    assert "STUB" in reply.text
    assert "node=smoke" in reply.text
    assert llm.list_models() == []


def test_the_model_slug_for_each_tier_comes_from_settings_and_is_never_hardcoded(
    pristine_settings: Settings,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # Arrange — sentinels that appear nowhere in the codebase.
    monkeypatch.setattr(pristine_settings, "llm_model_fast", "sentinel-fast-slug-0001")
    monkeypatch.setattr(pristine_settings, "llm_model_scoring", "sentinel-scoring-slug-0002")

    # Act
    fast = resolve_model(Tier.FAST, pristine_settings)
    scoring = resolve_model(Tier.SCORING, pristine_settings)

    # Assert — the resolver returns configuration, not a baked-in default.
    assert fast == "sentinel-fast-slug-0001"
    assert scoring == "sentinel-scoring-slug-0002"
    assert fast != scoring


def test_the_production_sqlite_engine_builds_against_the_test_database_and_connects(
    test_database: str,
) -> None:
    # Act — SQLite IS the production engine here, so this exercises the real path.
    engine = get_engine(test_database)

    # Assert — pointed at the test file, and a connection genuinely opens.
    assert engine.url.drivername.startswith("sqlite")
    assert "ats_test" in str(engine.url)
    with engine.connect() as connection:
        assert connection.execute(text("select 1")).scalar_one() == 1
        assert connection.execute(text("pragma foreign_keys")).scalar_one() == 1
