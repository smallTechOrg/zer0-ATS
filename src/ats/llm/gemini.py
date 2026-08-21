"""The Gemini adapter - the ONLY module in the codebase that imports `google.genai`.

Retry/backoff lives here and only here (`spec/agent.md` section 5): 3 attempts, exponential
backoff 1s/4s/16s with jitter, on 429/5xx/timeout only. 401/403 (bad key) and
404/model-not-found are **not** retryable and fail immediately.

Coded against `google-genai` 2.x:
  * `google.genai.Client(api_key=..., http_options=types.HttpOptions(timeout=<ms>))`
  * `client.models.generate_content(model=<slug>, contents=<str>,
        config=types.GenerateContentConfig(...))`
  * `client.models.list(config=types.ListModelsConfig(query_base=True))` -> `Pager[types.Model]`
  * usage on `response.usage_metadata`: `prompt_token_count`, `candidates_token_count`,
    `thoughts_token_count`, `total_token_count`
  * failures raise `google.genai.errors.APIError` with `.code` (int) and `.message`.

The API key is unwrapped from `SecretStr` here and nowhere else, is never logged, never
printed, and never placed in an exception message or detail dict.
"""

from __future__ import annotations

import json
import logging
import random
import time
from typing import Any

import structlog
from google import genai
from google.genai import errors as genai_errors
from google.genai import types as genai_types

from ats.llm.client import LLMRequest, LLMResponse, Tier
from ats.llm.tiers import MODEL_ENV_VAR, resolve_model

__all__ = ["GeminiProvider", "describe_model"]

log = structlog.get_logger(__name__)

#: Attempt count and the spec's backoff ladder, in seconds, before jitter.
MAX_ATTEMPTS = 3
BACKOFF_SECONDS = (1.0, 4.0, 16.0)

#: `detail["kind"]` values the CLI and the Ops surface branch on.
KIND_MISSING_KEY = "missing_key"
KIND_AUTH = "auth"
KIND_MODEL_NOT_FOUND = "model_not_found"
KIND_RATE_LIMITED = "rate_limited"
KIND_TIMEOUT = "timeout"
KIND_UNKNOWN = "unknown"

_RETRYABLE_KINDS = frozenset({KIND_RATE_LIMITED, KIND_TIMEOUT})

_MESSAGES = {
    KIND_MISSING_KEY: (
        "ATS_GEMINI_API_KEY is not set, so no Gemini call can be made. "
        "Add it to .env at the repo root (see .env.example)."
    ),
    KIND_AUTH: (
        "Gemini rejected the API key. Check ATS_GEMINI_API_KEY in .env at the repo root - "
        "the key may be revoked, restricted, or from the wrong project."
    ),
    KIND_MODEL_NOT_FOUND: (
        "Gemini does not recognise that model slug for this API key. "
        "Fix the slug in .env - never in code."
    ),
    KIND_RATE_LIMITED: (
        "Gemini rate-limited or overloaded the request and it still failed after 3 attempts "
        "with 1s/4s/16s backoff."
    ),
    KIND_TIMEOUT: (
        "The Gemini call timed out. Raise ATS_LLM_TIMEOUT_SECONDS in .env if the model is "
        "simply slow."
    ),
    KIND_UNKNOWN: (
        "The Gemini call failed. The provider's own message is in detail.provider_error."
    ),
}


class _AfcNoticeFilter(logging.Filter):
    """Drop the SDK's automatic-function-calling notice, and nothing else.

    `google-genai` logs a WARNING on every direct `generate_content` call suggesting
    `Chat.send_message` instead. This app never passes tools, so the notice is inapplicable
    and would otherwise appear once per LLM call in a production log. The filter matches that
    one message only - every other record from the SDK passes through untouched.
    """

    def filter(self, record: logging.LogRecord) -> bool:
        return "automatic function calling (AFC)" not in record.getMessage()


logging.getLogger("google_genai.models").addFilter(_AfcNoticeFilter())


class GeminiProvider:
    """`LLMClient` implementation backed by the Gemini API."""

    provider_name = "gemini"

    def __init__(self, settings: Any | None = None) -> None:
        from ats.config import get_settings
        from ats.errors import LLMError

        self._settings = settings if settings is not None else get_settings()

        secret = getattr(self._settings, "gemini_api_key", None)
        api_key = secret.get_secret_value().strip() if secret is not None else ""
        if not api_key:
            raise LLMError(
                code="llm_missing_api_key",
                message=_MESSAGES[KIND_MISSING_KEY],
                detail={"kind": KIND_MISSING_KEY, "env_var": "ATS_GEMINI_API_KEY"},
                retryable=False,
            )

        # The only place the secret is unwrapped. It is handed straight to the SDK and is
        # never stored on the instance, logged, printed, or embedded in an error.
        self._client = genai.Client(
            api_key=api_key,
            http_options=genai_types.HttpOptions(
                timeout=int(self._settings.llm_timeout_seconds) * 1000
            ),
        )

    # --- LLMClient ----------------------------------------------------------

    def generate(self, request: LLMRequest) -> LLMResponse:
        """One completion, with retry/backoff on transient failures only."""
        from ats.errors import LLMError

        tier = Tier(request.tier)
        model = resolve_model(tier, self._settings)
        config = self._build_config(request)

        last_error: LLMError | None = None
        for attempt in range(1, MAX_ATTEMPTS + 1):
            started = time.perf_counter()
            try:
                response = self._client.models.generate_content(
                    model=model, contents=request.prompt, config=config
                )
            except Exception as exc:  # noqa: BLE001 - classified, then re-raised as LLMError
                duration_ms = int((time.perf_counter() - started) * 1000)
                last_error = self._as_llm_error(exc, tier=tier, model=model)
                log.warning(
                    "llm_call",
                    node=request.node,
                    tier=tier.value,
                    model=model,
                    input_tokens=0,
                    output_tokens=0,
                    duration_ms=duration_ms,
                    attempt=attempt,
                    error=last_error.detail.get("kind", KIND_UNKNOWN),
                )
                if not last_error.retryable or attempt == MAX_ATTEMPTS:
                    last_error.detail["attempts"] = attempt
                    raise last_error from exc
                time.sleep(_backoff_delay(attempt))
                continue

            duration_ms = int((time.perf_counter() - started) * 1000)
            input_tokens, output_tokens, total_tokens = _usage(response, node=request.node)
            text = _response_text(response)
            log.info(
                "llm_call",
                node=request.node,
                tier=tier.value,
                model=model,
                input_tokens=input_tokens,
                output_tokens=output_tokens,
                duration_ms=duration_ms,
                attempt=attempt,
                error=None,
            )
            return LLMResponse(
                text=text,
                model=model,
                tier=tier,
                provider=self.provider_name,
                input_tokens=input_tokens,
                output_tokens=output_tokens,
                total_tokens=total_tokens,
                duration_ms=duration_ms,
                attempts=attempt,
                raw_json=_maybe_json(text, request.response_mime_type),
            )

        # Unreachable: the loop above either returns or raises.
        raise last_error or LLMError(
            code="llm_unknown",
            message=_MESSAGES[KIND_UNKNOWN],
            detail={"kind": KIND_UNKNOWN, "model": model, "tier": tier.value},
            retryable=False,
        )

    def list_models(self) -> list[str]:
        """Every model this API key actually grants, one printable line each."""
        try:
            page = self._client.models.list(config=genai_types.ListModelsConfig(query_base=True))
            return [describe_model(model) for model in page]
        except Exception as exc:  # noqa: BLE001 - classified, then re-raised as LLMError
            raise self._as_llm_error(exc, tier=None, model=None) from exc

    # --- internals ----------------------------------------------------------

    def _build_config(self, request: LLMRequest) -> genai_types.GenerateContentConfig:
        max_output_tokens = (
            request.max_output_tokens
            if request.max_output_tokens is not None
            else int(self._settings.llm_max_output_tokens)
        )
        return genai_types.GenerateContentConfig(
            system_instruction=request.system,
            max_output_tokens=max_output_tokens,
            temperature=request.temperature,
            response_mime_type=request.response_mime_type,
            response_schema=request.response_schema,
        )

    def _as_llm_error(self, exc: Exception, *, tier: Tier | None, model: str | None) -> Any:
        """Classify a provider exception into an `LLMError` with an actionable `detail`."""
        from ats.errors import LLMError

        if isinstance(exc, LLMError):
            return exc

        kind = _classify(exc)
        # `str(exc)` is the provider's own message, reproduced verbatim so the user can act
        # on it. It cannot contain the API key: the SDK sends the key as a header and its
        # error bodies echo only the request path and the server's explanation.
        detail: dict[str, Any] = {"kind": kind, "provider_error": str(exc)}
        if model is not None:
            detail["model"] = model
        if tier is not None:
            detail["tier"] = tier.value
            detail["env_var"] = MODEL_ENV_VAR[tier]

        return LLMError(
            code=f"llm_{kind}",
            message=_MESSAGES[kind],
            detail=detail,
            retryable=kind in _RETRYABLE_KINDS,
        )


def _classify(exc: Exception) -> str:
    """Map a provider exception onto one of the `detail["kind"]` values."""
    code = getattr(exc, "code", None)
    status = str(getattr(exc, "status", "") or "").lower()
    text = f"{type(exc).__name__} {exc}".lower()

    if isinstance(code, int):
        if code in (401, 403):
            return KIND_AUTH
        if code == 404:
            return KIND_MODEL_NOT_FOUND
        if code == 429:
            return KIND_RATE_LIMITED
        if code in (408, 504):
            return KIND_TIMEOUT
        if 500 <= code < 600:
            return KIND_RATE_LIMITED

    if "timeout" in text or "timed out" in text or "deadline" in status:
        return KIND_TIMEOUT
    if "api key" in text or "unauthenticated" in status or "permission_denied" in status:
        return KIND_AUTH
    if "not_found" in status or "not found" in text or "is not supported" in text:
        return KIND_MODEL_NOT_FOUND
    if "resource_exhausted" in status or "rate limit" in text or "quota" in text:
        return KIND_RATE_LIMITED
    if isinstance(exc, genai_errors.ServerError):
        return KIND_RATE_LIMITED
    return KIND_UNKNOWN


def _backoff_delay(attempt: int) -> float:
    """1s / 4s / 16s with +/-25% jitter, per `spec/architecture.md` -> Error shape."""
    base = BACKOFF_SECONDS[min(attempt, len(BACKOFF_SECONDS)) - 1]
    return base * random.uniform(0.75, 1.25)


def _usage(response: Any, *, node: str) -> tuple[int, int, int]:
    """Real token counts off `usage_metadata`. Never estimated.

    `thoughts_token_count` is billed as output, so it is added to `candidates_token_count`.
    `total_token_count` is taken verbatim.
    """
    usage = getattr(response, "usage_metadata", None)
    if usage is None:
        log.warning("llm_usage_metadata_absent", node=node)
        return 0, 0, 0
    prompt = int(getattr(usage, "prompt_token_count", 0) or 0)
    candidates = int(getattr(usage, "candidates_token_count", 0) or 0)
    thoughts = int(getattr(usage, "thoughts_token_count", 0) or 0)
    total = int(getattr(usage, "total_token_count", 0) or 0)
    return prompt, candidates + thoughts, total


def _response_text(response: Any) -> str:
    """The model's text, tolerating a response whose only parts are non-text."""
    text = getattr(response, "text", None)
    return text if isinstance(text, str) else ""


def _maybe_json(text: str, response_mime_type: str | None) -> dict[str, Any] | None:
    """Parse the payload only when JSON was explicitly requested; never raises."""
    if not text or response_mime_type != "application/json":
        return None
    try:
        parsed = json.loads(text)
    except ValueError:
        return None
    return parsed if isinstance(parsed, dict) else None


def describe_model(model: Any) -> str:
    """One printable line per granted model: name, display name, supported actions."""
    parts = [str(getattr(model, "name", None) or "<unnamed>")]
    display_name = getattr(model, "display_name", None)
    if display_name:
        parts.append(f"({display_name})")
    actions = getattr(model, "supported_actions", None)
    if actions:
        parts.append(f"[{', '.join(str(action) for action in actions)}]")
    return "  ".join(parts)
