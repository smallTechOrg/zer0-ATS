"""The provider-agnostic LLM boundary: tiers, request/response models, protocol, factory.

`spec/architecture.md` -> Stack -> "LLM boundary": *"Internal `LLMClient` protocol in
`ats.llm.client`; tier chosen by name (`fast` / `scoring`), model slug from env. App code
never imports the vendor SDK."*

That last sentence is enforced mechanically: **this module must contain no vendor import at
any scope, not even a lazy one at module level.** The concrete adapter is imported inside
`get_llm_client()` so that importing this module never pulls the vendor package in.

Nothing here knows a model slug. Slugs live in `.env` and are resolved in exactly one place
(`ats.llm.tiers.resolve_model`). A slug that 404s is fixed in `.env`, never in code.
"""

from __future__ import annotations

from enum import StrEnum
from typing import Any, Protocol, runtime_checkable

from pydantic import BaseModel, ConfigDict, Field

__all__ = [
    "LLMClient",
    "LLMRequest",
    "LLMResponse",
    "Tier",
    "get_llm_client",
]


class Tier(StrEnum):
    """The two model tiers the spec defines. There are no others.

    `fast`    -> classify, extract, role-tiebreak, outbound drafts, digest
    `scoring` -> criteria scoring, debrief calibration
    """

    FAST = "fast"
    SCORING = "scoring"


class LLMRequest(BaseModel):
    """One call to the boundary. Every field a provider adapter is allowed to see."""

    model_config = ConfigDict(frozen=True, extra="forbid")

    prompt: str = Field(description="The user-turn content sent to the model.")
    tier: Tier = Field(description="Which tier resolves the model slug for this call.")
    node: str = Field(
        default="unknown",
        description="Pipeline node label, carried into every log line for this call.",
    )
    system: str | None = Field(default=None, description="Optional system instruction.")
    response_mime_type: str | None = Field(
        default=None,
        description="e.g. 'application/json' to force structured output.",
    )
    response_schema: Any | None = Field(
        default=None,
        description="Optional response schema (JSON schema dict or a pydantic model class).",
    )
    max_output_tokens: int | None = Field(
        default=None,
        description="Overrides ATS_LLM_MAX_OUTPUT_TOKENS for this call only.",
    )
    temperature: float | None = Field(default=None, description="Provider default when omitted.")


class LLMResponse(BaseModel):
    """The outcome of one call. Token counts are the provider's own, never estimated."""

    model_config = ConfigDict(frozen=True, extra="forbid")

    text: str = Field(description="The model's text output.")
    model: str = Field(
        description="The RESOLVED slug actually used for this call, exactly as sent."
    )
    tier: Tier
    provider: str = Field(description="'gemini' or 'stub'.")
    input_tokens: int = 0
    output_tokens: int = 0
    total_tokens: int = 0
    duration_ms: int = 0
    attempts: int = Field(default=1, description="Attempts made, including the successful one.")
    raw_json: dict[str, Any] | None = Field(
        default=None,
        description="Parsed provider JSON when response_mime_type was JSON; else None.",
    )


@runtime_checkable
class LLMClient(Protocol):
    """What every provider adapter must offer. The pipeline depends on this and nothing else."""

    def generate(self, request: LLMRequest) -> LLMResponse:
        """Run one completion. Raises `ats.errors.LLMError` on any unrecoverable failure."""
        ...

    def list_models(self) -> list[str]:
        """Model names this credential actually grants. Empty for the stub."""
        ...


def get_llm_client(settings: Any | None = None) -> LLMClient:
    """Build the LLM client the current configuration calls for.

    `ATS_LLM_PROVIDER=auto` (the default) picks the real provider when
    `ATS_GEMINI_API_KEY` is present and the visibly-labelled stub otherwise.

    Imports of the concrete adapter are deliberately local so that this module stays free of
    any vendor dependency.
    """
    import structlog

    from ats.config import get_settings

    resolved_settings = settings if settings is not None else get_settings()
    provider = resolved_settings.resolved_llm_provider

    log = structlog.get_logger(__name__)
    # Presence boolean only - the key value is never logged, printed, or raised.
    log.info(
        "llm_client_selected",
        provider=provider,
        api_key_present=bool(resolved_settings.has_gemini_api_key),
    )

    if provider == "gemini":
        from ats.llm.gemini import GeminiProvider

        return GeminiProvider(resolved_settings)

    from ats.llm.stub import StubProvider

    return StubProvider(resolved_settings)
