"""The Gemini adapter - the ONLY module in the codebase that imports `google.genai`.

Retry/backoff lives here and only here. The policy is owned by
`spec/architecture.md` -> `## Retry Policy` and restated in `spec/agent.md` section 5:

  * 5xx / timeout / connection reset -> 3 attempts, exponential backoff 1s/4s/16s, jittered.
  * **Rate-limit 429** (per-minute/per-second quota) -> the same 3 attempts. It self-clears.
  * **Cap/quota-exhausted 429** (project spending cap, billing cap, exhausted daily or
    lifetime quota) -> **zero retries, fail fast on the first response**, carrying the
    provider's own message verbatim. A spending cap never self-clears, so retrying burns
    three calls and ~21s of backoff per queued message and delays the only useful signal.
  * 401/403 (bad or revoked key) and 404 (model slug does not exist) -> not retryable.

The two 429 classes are told apart by `_classify_429`, which reads the provider's own error
payload (status, message, and any `QuotaFailure`/`ErrorInfo` detail). **An unrecognised 429
defaults to rate-limit and is retried**, because wrongly failing fast on a transient blip
loses work, while the cap case is the one that can be detected positively.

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
KIND_QUOTA_EXHAUSTED = "quota_exhausted"
KIND_TIMEOUT = "timeout"
KIND_UNKNOWN = "unknown"

#: Only these are retried. A cap/quota-exhausted 429 is deliberately absent.
_RETRYABLE_KINDS = frozenset({KIND_RATE_LIMITED, KIND_TIMEOUT})

#: `AppError.code` for a kind, where the spec names the code explicitly.
_ERROR_CODES = {KIND_QUOTA_EXHAUSTED: "provider_quota_exhausted"}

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
    KIND_QUOTA_EXHAUSTED: (
        "Gemini refused the call because the project's quota or spending cap is exhausted. "
        "This never clears on its own, so it was NOT retried. Raise the cap at "
        "https://ai.studio/spend, or wait for the billing period to roll over."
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
        provider_error = str(exc)
        detail: dict[str, Any] = {"kind": kind, "provider_error": provider_error}
        if model is not None:
            detail["model"] = model
        if tier is not None:
            detail["tier"] = tier.value
            detail["env_var"] = MODEL_ENV_VAR[tier]

        message = _MESSAGES[kind]
        if kind == KIND_QUOTA_EXHAUSTED:
            # The spec requires the provider's own message verbatim on the cap path - it is
            # the only text that names which cap, on which project.
            detail["retryable"] = False
            provider_message = str(getattr(exc, "message", "") or "").strip()
            if provider_message:
                message = f"{message} Google's own message: {provider_message}"

        return LLMError(
            code=_ERROR_CODES.get(kind, f"llm_{kind}"),
            message=message,
            detail=detail,
            retryable=kind in _RETRYABLE_KINDS,
        )


#: Positive evidence that a 429 is a standing cap rather than a moment of congestion:
#: a spending/billing cap, a suspended or billing-disabled consumer, or an exhausted
#: daily/lifetime quota metric. Matched against the provider's whole error payload.
_CAP_SIGNALS = (
    "spending cap",
    "spending limit",
    "billing cap",
    "budget",
    "billing_disabled",
    "billing disabled",
    "billingnotenabled",
    "consumer_suspended",
    "account_suspended",
    "suspended",
    "perday",
    "per_day",
    "per day",
    "daily limit",
    "daily quota",
    "lifetime",
    "monthly",
)

#: Evidence that a 429 is the per-minute/per-second kind, which does self-clear.
_RATE_SIGNALS = (
    "per minute",
    "perminute",
    "per_minute",
    "persecond",
    "per_second",
    "per second",
    "rate limit",
    "rate_limit",
    "too many requests",
    "overloaded",
    "retry after",
    "retry-after",
)


def _error_blob(exc: Exception) -> str:
    """Everything the provider told us about a failure, lowercased, as one searchable string.

    `google.genai.errors.APIError` carries the parsed body on `.details` (which holds the
    `status`, `message`, and any `QuotaFailure` / `ErrorInfo` entries with their `reason`
    and `quotaMetric`), and `str(exc)` already embeds it. Both are folded in so the
    classifier never has to guess at a status subfield that may not exist on a given SDK
    version or transport error.
    """
    parts = [type(exc).__name__, str(exc), str(getattr(exc, "status", "") or "")]
    message = getattr(exc, "message", None)
    if isinstance(message, str):
        parts.append(message)
    details = getattr(exc, "details", None)
    if details is not None and not isinstance(details, str):
        try:
            parts.append(json.dumps(details, default=str))
        except (TypeError, ValueError):
            parts.append(repr(details))
    elif isinstance(details, str):
        parts.append(details)
    return " ".join(parts).lower()


def _classify_429(blob: str) -> str:
    """Split a 429 into `quota_exhausted` (fail fast) or `rate_limited` (retry).

    `spec/architecture.md` -> `## Retry Policy` owns this decision. A cap is detected
    **positively**; anything unrecognised falls through to `rate_limited` and is retried,
    because wrongly failing fast on a transient blip loses work while a wrongly-retried cap
    costs only the backoff we are trying to save.
    """
    if any(signal in blob for signal in _RATE_SIGNALS):
        return KIND_RATE_LIMITED
    if any(signal in blob for signal in _CAP_SIGNALS):
        return KIND_QUOTA_EXHAUSTED
    if "quota" in blob and "exceed" in blob:
        return KIND_QUOTA_EXHAUSTED
    return KIND_RATE_LIMITED


def _classify(exc: Exception) -> str:
    """Map a provider exception onto one of the `detail["kind"]` values."""
    code = getattr(exc, "code", None)
    status = str(getattr(exc, "status", "") or "").lower()
    blob = _error_blob(exc)

    if isinstance(code, int):
        if code in (401, 403):
            return KIND_AUTH
        if code == 404:
            return KIND_MODEL_NOT_FOUND
        if code == 429:
            return _classify_429(blob)
        if code in (408, 504):
            return KIND_TIMEOUT
        if 500 <= code < 600:
            return KIND_RATE_LIMITED

    if "timeout" in blob or "timed out" in blob or "deadline" in status:
        return KIND_TIMEOUT
    if "api key" in blob or "unauthenticated" in status or "permission_denied" in status:
        return KIND_AUTH
    if "not_found" in status or "not found" in blob or "is not supported" in blob:
        return KIND_MODEL_NOT_FOUND
    if "resource_exhausted" in status or "rate limit" in blob or "quota" in blob:
        return _classify_429(blob)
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
