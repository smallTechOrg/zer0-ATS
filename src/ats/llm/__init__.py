"""The provider-agnostic LLM boundary.

`client` defines the protocol and the request/response models, `tiers` is the only place a
tier becomes a model slug, `gemini` is the only module that imports the vendor SDK, and
`stub` is the visibly-labelled offline fallback.

Import `get_llm_client` from here; never import a provider module directly.
"""

from __future__ import annotations

from ats.llm.client import (
    LLMClient,
    LLMRequest,
    LLMResponse,
    Tier,
    get_llm_client,
)
from ats.llm.tiers import estimate_cost_usd, resolve_model, resolve_prices

__all__ = [
    "LLMClient",
    "LLMRequest",
    "LLMResponse",
    "Tier",
    "estimate_cost_usd",
    "get_llm_client",
    "resolve_model",
    "resolve_prices",
]
