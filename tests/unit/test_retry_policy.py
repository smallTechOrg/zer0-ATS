"""The 429 split in `spec/architecture.md` -> `## Retry Policy`, driven through real code.

A rate-limit 429 self-clears, so it is retried 3x with backoff. A cap/quota-exhausted 429
never self-clears, so retrying it burns three calls and ~21s of backoff per queued message
and delays the only actionable signal — it must fail on the **first** response.

These tests drive `GeminiProvider.generate()` itself and fake only the *transport*: the
provider's own `google.genai.errors.ClientError`, raised out of `models.generate_content`
with a real Gemini 429 body. Nothing here mocks the classifier, so a classifier that stopped
being called, or stopped being consulted by the retry loop, fails the test.
"""

from __future__ import annotations

from typing import Any

import pytest
from google.genai import errors as genai_errors

from ats.config import Settings
from ats.errors import LLMError
from ats.llm import gemini as gemini_module
from ats.llm.client import LLMRequest, Tier
from ats.llm.gemini import GeminiProvider

#: Verbatim body Google returned to this project's own key on 2026-08-21 (see NOTES.md).
CAP_BODY = {
    "error": {
        "code": 429,
        "status": "RESOURCE_EXHAUSTED",
        "message": "Your project has exceeded its monthly spending cap.",
    }
}

#: A per-minute quota 429 — the transient kind, which clears on its own.
RATE_LIMIT_BODY = {
    "error": {
        "code": 429,
        "status": "RESOURCE_EXHAUSTED",
        "message": (
            "Quota exceeded for quota metric 'Generate requests per minute' of service "
            "'generativelanguage.googleapis.com'."
        ),
        "details": [
            {
                "@type": "type.googleapis.com/google.rpc.QuotaFailure",
                "violations": [
                    {"quotaMetric": "generate_requests_per_model_per_minute"},
                ],
            }
        ],
    }
}


class _FailingTransport:
    """Stands in for `client.models.generate_content` — the transport call, nothing above it.

    Everything between this and the assertions (classification, retryability, the backoff
    loop, the `LLMError` construction) is the real shipped code.
    """

    def __init__(self, error: Exception) -> None:
        self._error = error
        self.calls = 0

    def __call__(self, **_kwargs: Any) -> Any:
        self.calls += 1
        raise self._error


@pytest.fixture
def sleeps(monkeypatch: pytest.MonkeyPatch) -> list[float]:
    """Record the backoff instead of serving it, so a 3x retry test takes milliseconds."""
    recorded: list[float] = []
    monkeypatch.setattr(gemini_module.time, "sleep", recorded.append)
    return recorded


def _provider_raising(error: Exception, monkeypatch: pytest.MonkeyPatch) -> tuple[Any, Any]:
    """A real `GeminiProvider` whose transport always raises `error`."""
    settings = Settings(_env_file=None, gemini_api_key="test-key-not-a-real-credential")
    provider = GeminiProvider(settings)
    transport = _FailingTransport(error)
    monkeypatch.setattr(provider._client.models, "generate_content", transport)
    return provider, transport


def _request() -> LLMRequest:
    return LLMRequest(prompt="ping", tier=Tier.FAST, node="retry_policy_test")


def test_a_spending_cap_429_fails_on_the_first_attempt_and_is_never_retried(
    monkeypatch: pytest.MonkeyPatch, sleeps: list[float]
) -> None:
    # Arrange — the exact failure this project is currently sitting in.
    error = genai_errors.ClientError(429, CAP_BODY)
    provider, transport = _provider_raising(error, monkeypatch)

    # Act
    with pytest.raises(LLMError) as raised:
        provider.generate(_request())

    # Assert — one call, no backoff, non-retryable, and the spec's error code.
    assert transport.calls == 1, "a cap 429 must not be retried"
    assert sleeps == []
    assert raised.value.retryable is False
    assert raised.value.code == "provider_quota_exhausted"
    assert raised.value.detail["kind"] == gemini_module.KIND_QUOTA_EXHAUSTED
    assert raised.value.detail["attempts"] == 1

    # Assert — the provider's own message reaches the operator verbatim.
    assert "monthly spending cap" in raised.value.message
    assert "monthly spending cap" in raised.value.detail["provider_error"]


def test_a_rate_limit_429_is_retried_three_times_with_the_backoff_ladder(
    monkeypatch: pytest.MonkeyPatch, sleeps: list[float]
) -> None:
    # Arrange — a per-minute quota 429, which does self-clear.
    error = genai_errors.ClientError(429, RATE_LIMIT_BODY)
    provider, transport = _provider_raising(error, monkeypatch)

    # Act
    with pytest.raises(LLMError) as raised:
        provider.generate(_request())

    # Assert — three attempts, two waits between them, on the 1s/4s ladder (+/-25% jitter).
    assert transport.calls == gemini_module.MAX_ATTEMPTS == 3
    assert len(sleeps) == 2
    assert 0.75 <= sleeps[0] <= 1.25
    assert 3.0 <= sleeps[1] <= 5.0

    # Assert — classified as the transient kind, so the error queue can offer a re-run.
    assert raised.value.retryable is True
    assert raised.value.detail["kind"] == gemini_module.KIND_RATE_LIMITED
    assert raised.value.detail["attempts"] == 3


def test_an_unrecognised_429_defaults_to_rate_limit_and_is_retried(
    monkeypatch: pytest.MonkeyPatch, sleeps: list[float]
) -> None:
    # Arrange — a 429 whose body says nothing the classifier recognises.
    error = genai_errors.ClientError(429, {"error": {"code": 429, "message": "Try later."}})
    provider, transport = _provider_raising(error, monkeypatch)

    # Act
    with pytest.raises(LLMError) as raised:
        provider.generate(_request())

    # Assert — the spec's stated default: retry, because failing fast on a blip loses work.
    assert transport.calls == 3
    assert raised.value.retryable is True
    assert raised.value.detail["kind"] == gemini_module.KIND_RATE_LIMITED
