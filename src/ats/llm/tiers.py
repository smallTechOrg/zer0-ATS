"""Tier -> model slug and tier -> price resolution. The ONLY place a tier becomes a slug.

`spec/agent.md` §4.1: *"Tier->slug resolution lives in `llm/tiers.py`, driven entirely by
env."* No slug is hardcoded here or anywhere else in the codebase - not as a default, not as
a fallback. The slugs in `spec/architecture.md` -> Model tiers are **assumed and unverified**;
`uv run python -m ats.cli verify-llm` is what proves them. A wrong slug is corrected by
editing `.env`, never by editing code.
"""

from __future__ import annotations

from typing import Any

from ats.llm.client import Tier

__all__ = [
    "MODEL_ENV_VAR",
    "estimate_cost_usd",
    "resolve_model",
    "resolve_prices",
]

#: The env var that controls each tier's slug - used verbatim in user-facing error messages.
MODEL_ENV_VAR: dict[Tier, str] = {
    Tier.FAST: "ATS_LLM_MODEL_FAST",
    Tier.SCORING: "ATS_LLM_MODEL_SCORING",
}

_MODEL_FIELD: dict[Tier, str] = {
    Tier.FAST: "llm_model_fast",
    Tier.SCORING: "llm_model_scoring",
}

_PRICE_FIELDS: dict[Tier, tuple[str, str]] = {
    Tier.FAST: ("llm_price_fast_input_per_mtok", "llm_price_fast_output_per_mtok"),
    Tier.SCORING: ("llm_price_scoring_input_per_mtok", "llm_price_scoring_output_per_mtok"),
}

_TOKENS_PER_MTOK = 1_000_000.0


def _clean(raw: str) -> str:
    """Strip an inline `# comment` and surrounding whitespace/quotes from a `.env` value.

    `ATS_LLM_MODEL_FAST=some-slug  # fast tier` must not yield a slug with a trailing comment.
    """
    return raw.split("#", 1)[0].strip().strip("'\"").strip()


def resolve_model(tier: Tier, settings: Any) -> str:
    """The model slug configured for `tier`. Raises `LLMError` when it is empty."""
    from ats.errors import LLMError

    tier = Tier(tier)
    env_var = MODEL_ENV_VAR[tier]
    raw = getattr(settings, _MODEL_FIELD[tier], None)
    slug = _clean(raw) if isinstance(raw, str) else ""
    if not slug:
        raise LLMError(
            code="llm_model_unconfigured",
            message=(
                f"No model slug is configured for the '{tier.value}' tier. "
                f"Set {env_var} in .env (see .env.example), then re-run "
                f"`uv run python -m ats.cli verify-llm`."
            ),
            detail={"kind": "model_not_found", "tier": tier.value, "env_var": env_var},
            retryable=False,
        )
    return slug


def resolve_prices(tier: Tier, settings: Any) -> tuple[float, float]:
    """`(input_usd_per_mtok, output_usd_per_mtok)` for `tier`.

    These are config-only placeholders driving an **approximate** USD figure; the token
    counts themselves are exact and authoritative (`spec/architecture.md` -> Environment
    Variables).
    """
    tier = Tier(tier)
    input_field, output_field = _PRICE_FIELDS[tier]
    return float(getattr(settings, input_field)), float(getattr(settings, output_field))


def estimate_cost_usd(
    tier: Tier,
    input_tokens: int,
    output_tokens: int,
    settings: Any,
) -> float:
    """Approximate USD for one call. Pure arithmetic - no DB, no I/O.

    Persisting the per-call `llm_call` ledger row is `ats.llm.cost` (Phase 1), not this module.
    """
    input_price, output_price = resolve_prices(tier, settings)
    return (
        max(int(input_tokens), 0) * input_price + max(int(output_tokens), 0) * output_price
    ) / _TOKENS_PER_MTOK
