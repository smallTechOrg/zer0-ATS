"""Application settings, loaded from the environment and `.env`.

Every variable in `spec/architecture.md` -> `## Environment Variables` is declared here with
the spec's default. Field names are the variable name minus the `ATS_` prefix, lowercased.

The application boots with no `.env` file and no key set: secrets default to `None` and the
LLM provider resolves to the labelled stub. A key that is *configured but absent* fails
loudly (see `resolved_llm_provider`).
"""

from __future__ import annotations

from functools import lru_cache
from typing import Any

from pydantic import SecretStr, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

from ats.errors import ValidationAppError

__all__ = [
    "Settings",
    "get_settings",
    "reset_settings_cache",
]

#: Fields whose value is enum-like or otherwise sensitive to stray `.env` inline comments.
_TRIMMED_FIELDS = (
    "env",
    "llm_provider",
    "log_level",
    "timezone",
    "gmail_user_id",
    "gmail_label_processed",
    "sheets_tab_name",
)

#: Secret-bearing fields, reported by presence only — never by value.
_SECRET_FIELDS = (
    "gemini_api_key",
    "google_client_id",
    "google_client_secret",
    "calendly_api_token",
    "dashboard_password",
    "session_secret",
)


class Settings(BaseSettings):
    """Typed access to every `ATS_*` variable."""

    model_config = SettingsConfigDict(
        env_prefix="ATS_",
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    # --- Core ---------------------------------------------------------------
    env: str = "local"
    host: str = "127.0.0.1"
    port: int = 8787
    timezone: str = "UTC"
    log_level: str = "INFO"
    log_file: str = "data/logs/ats.jsonl"
    database_url: str = "sqlite:///./data/ats.db"
    test_database_url: str = "sqlite:///./data/ats_test.db"
    file_storage_dir: str = "./data/files"
    actor_name: str = "Founder"

    # --- LLM ----------------------------------------------------------------
    gemini_api_key: SecretStr | None = None
    llm_provider: str = "auto"
    llm_model_fast: str = "gemini-3.1-flash"
    llm_model_scoring: str = "gemini-3.1-pro"
    llm_max_output_tokens: int = 8192
    llm_timeout_seconds: int = 120
    llm_daily_cost_limit_usd: float = 5.00
    llm_price_fast_input_per_mtok: float = 0.30
    llm_price_fast_output_per_mtok: float = 2.50
    llm_price_scoring_input_per_mtok: float = 2.00
    llm_price_scoring_output_per_mtok: float = 12.00

    # --- Google -------------------------------------------------------------
    google_client_id: str | None = None
    google_client_secret: SecretStr | None = None
    google_token_file: str = "./.secrets/google_token.json"
    gmail_user_id: str = "me"
    gmail_query: str = "in:inbox -in:chats -from:me"
    gmail_lookback_days: int = 30
    gmail_label_processed: str = "ATS/Processed"
    poll_interval_minutes: int = 15
    poll_max_messages_per_run: int = 100
    ingest_concurrency: int = 4
    sheets_spreadsheet_id: str | None = None
    sheets_tab_name: str = "Candidates"
    sheets_sync_interval_minutes: int = 15
    screening_form_id: str | None = None
    screening_form_url: str | None = None
    feedback_form_id: str | None = None
    feedback_form_url: str | None = None
    forms_poll_interval_minutes: int = 30

    # --- Calendly -----------------------------------------------------------
    calendly_api_token: SecretStr | None = None
    calendly_user_uri: str | None = None
    calendly_event_type_url: str | None = None
    calendly_poll_interval_minutes: int = 30

    # --- Operations ---------------------------------------------------------
    scheduler_enabled: bool = True
    outbound_enabled: bool = True
    stall_threshold_days: int = 3
    digest_enabled: bool = False
    digest_to_email: str | None = None
    digest_hour_local: int = 8
    deploy_url: str | None = None
    dashboard_password: SecretStr | None = None
    session_secret: SecretStr | None = None

    # --- Validators ---------------------------------------------------------

    @field_validator(*_TRIMMED_FIELDS, mode="before")
    @classmethod
    def _strip_inline_comment(cls, value: Any) -> Any:
        """Drop an inline `# comment` and surrounding whitespace from enum-like values."""
        if isinstance(value, str):
            return value.split("#")[0].strip()
        return value

    # --- Resolved properties ------------------------------------------------

    @property
    def resolved_llm_provider(self) -> str:
        """`"gemini"` or `"stub"` — the provider the LLM boundary should actually use.

        `auto` picks the real provider when a key is present and the stub otherwise.
        An explicit `gemini` with no key is a configuration mistake and fails loudly.
        """
        provider = self.llm_provider.lower()
        has_key = self.has_gemini_api_key
        if provider == "stub":
            return "stub"
        if provider == "gemini":
            if not has_key:
                raise ValidationAppError(
                    code="config_missing_key",
                    message=(
                        "ATS_LLM_PROVIDER=gemini but ATS_GEMINI_API_KEY is not set. "
                        "Add ATS_GEMINI_API_KEY to .env (see .env.example), or set "
                        "ATS_LLM_PROVIDER=auto to fall back to the labelled stub."
                    ),
                    detail={"variable": "ATS_GEMINI_API_KEY", "source": ".env"},
                )
            return "gemini"
        if provider == "auto":
            return "gemini" if has_key else "stub"
        raise ValidationAppError(
            code="config_invalid_value",
            message=(
                f"ATS_LLM_PROVIDER must be one of auto|gemini|stub, got {self.llm_provider!r}. "
                "Fix it in .env."
            ),
            detail={"variable": "ATS_LLM_PROVIDER", "source": ".env"},
        )

    @property
    def has_gemini_api_key(self) -> bool:
        return _is_present(self.gemini_api_key)

    def secrets_present(self) -> dict[str, bool]:
        """Presence booleans for every secret-bearing field — never a value."""
        return {name: _is_present(getattr(self, name)) for name in _SECRET_FIELDS}


def _is_present(value: SecretStr | str | None) -> bool:
    if value is None:
        return False
    raw = value.get_secret_value() if isinstance(value, SecretStr) else value
    return bool(raw.strip())


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    """The process-wide settings singleton."""
    return Settings()


def reset_settings_cache() -> None:
    """Test seam — drop the cached settings so the next `get_settings()` re-reads the env."""
    get_settings.cache_clear()
