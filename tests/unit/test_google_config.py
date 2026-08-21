"""Google settings resolve to the spec's defaults, and no credential is required to boot.

`spec/architecture.md` -> `## Environment Variables` (Google sections) owns the names and
defaults; `### Secret resolution` owns the rule that **every credential is optional at load
and mandatory at the point of use**. The keyless boot is a *supported state*, not a
degraded accident, so it is asserted here rather than assumed.
"""

from __future__ import annotations

import os

import pytest

from ats.config import Settings
from ats.errors import ValidationAppError

_ENV_PREFIX = "ATS_"


@pytest.fixture
def pristine_settings(monkeypatch: pytest.MonkeyPatch) -> Settings:
    """Settings as they resolve on a clean clone: no `ATS_*` in the environment, no `.env`."""
    for name in list(os.environ):
        if name.startswith(_ENV_PREFIX):
            monkeypatch.delenv(name, raising=False)
    return Settings(_env_file=None)


def test_google_identity_settings_default_to_the_service_account_impersonation_model(
    pristine_settings: Settings,
) -> None:
    # Assert — the primary path is domain-wide delegation, not the demoted OAuth fallback.
    assert pristine_settings.google_auth_mode == "service_account"
    assert pristine_settings.resolved_google_auth_mode == "service_account"
    assert pristine_settings.google_service_account_file == "./.secrets/ats-service-account.json"
    # The mailbox to impersonate is per-installation, so it has no default.
    assert pristine_settings.google_impersonate_user is None
    # The hiring address is the Google Group, which is what the query anchors on.
    assert pristine_settings.google_group_address == "contact@smalltech.in"


def test_the_gmail_settings_scope_ingestion_to_group_mail_and_send_as_the_group(
    pristine_settings: Settings,
) -> None:
    # Assert — `me` is the impersonated subject, never the group.
    assert pristine_settings.gmail_user_id == "me"

    # Assert — the query is anchored on the group address on every disjunct, which is what
    # keeps the ATS out of the rest of a real person's mailbox.
    query = pristine_settings.gmail_query
    for disjunct in ("to:contact@smalltech.in", "cc:contact@smalltech.in"):
        assert disjunct in query
    assert "list:contact@smalltech.in" in query
    assert "-in:chats" in query and "-in:sent" in query

    # Assert — one namespaced label, and the group address as the outbound From.
    assert pristine_settings.gmail_label_processed == "ATS/Processed"
    assert pristine_settings.gmail_send_as == "contact@smalltech.in"
    assert pristine_settings.gmail_lookback_days == 30


def test_the_fallback_user_oauth_variables_exist_but_are_unset_by_default(
    pristine_settings: Settings,
) -> None:
    # Assert — retained so the option is not lost, but nothing depends on them by default.
    assert pristine_settings.google_client_id is None
    assert pristine_settings.google_client_secret is None
    assert pristine_settings.google_token_file == "./.secrets/google_token.json"


def test_the_app_configures_cleanly_with_no_google_credentials_at_all(
    pristine_settings: Settings,
) -> None:
    # Assert — no exception was raised building Settings, and the incomplete state is
    # reported honestly rather than crashing the boot.
    assert pristine_settings.has_google_credentials is False
    assert pristine_settings.has_gemini_api_key is False
    assert pristine_settings.resolved_llm_provider == "stub"


def test_google_credentials_read_as_configured_once_the_two_required_vars_are_set(
    monkeypatch: pytest.MonkeyPatch, pristine_settings: Settings
) -> None:
    # Arrange — a path and a subject; nothing on disk is opened by this property.
    monkeypatch.setattr(pristine_settings, "google_impersonate_user", "someone@smalltech.in")

    # Assert
    assert pristine_settings.has_google_credentials is True


def test_the_fallback_mode_asks_for_the_oauth_client_instead_of_the_key_file(
    monkeypatch: pytest.MonkeyPatch, pristine_settings: Settings
) -> None:
    # Arrange — the documented fallback, selected by env.
    monkeypatch.setattr(pristine_settings, "google_auth_mode", "user_oauth")

    # Assert — an impersonation subject is not what this path needs...
    monkeypatch.setattr(pristine_settings, "google_impersonate_user", "someone@smalltech.in")
    assert pristine_settings.has_google_credentials is False

    # ...the desktop OAuth client is.
    monkeypatch.setattr(pristine_settings, "google_client_id", "id.apps.googleusercontent.com")
    monkeypatch.setattr(pristine_settings, "google_client_secret", "not-a-real-secret")
    assert pristine_settings.has_google_credentials is True


def test_an_unknown_auth_mode_fails_loudly_and_names_the_variable(
    monkeypatch: pytest.MonkeyPatch, pristine_settings: Settings
) -> None:
    # Arrange
    monkeypatch.setattr(pristine_settings, "google_auth_mode", "domain_wide")

    # Act / Assert — a typed AppError naming the variable, never a KeyError or a silent default.
    with pytest.raises(ValidationAppError) as raised:
        _ = pristine_settings.resolved_google_auth_mode
    assert raised.value.detail["variable"] == "ATS_GOOGLE_AUTH_MODE"
    assert "service_account" in raised.value.message


def test_an_inline_comment_in_a_dotenv_value_never_leaks_into_an_enum_like_setting() -> None:
    # Arrange / Act — `.env` files routinely carry trailing comments.
    settings = Settings(
        _env_file=None,
        google_auth_mode="service_account   # primary",
        gmail_send_as="contact@smalltech.in  # the group",
    )

    # Assert
    assert settings.google_auth_mode == "service_account"
    assert settings.gmail_send_as == "contact@smalltech.in"


def test_the_model_slugs_default_to_the_verified_slugs_not_the_dead_ones(
    pristine_settings: Settings,
) -> None:
    # Assert — `gemini-3.1-flash` / `gemini-3.1-pro` returned 404 NOT_FOUND on a real call.
    assert pristine_settings.llm_model_fast == "gemini-3.7-flash"
    assert pristine_settings.llm_model_scoring == "gemini-3.1-pro-preview"
