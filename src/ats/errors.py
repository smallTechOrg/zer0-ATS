"""The single application error hierarchy and the JSON response envelope shape.

Exceptions and the envelope helper only — no framework handlers, no retry logic.
See `spec/architecture.md` -> Conventions -> Error shape.
"""

from __future__ import annotations

from typing import Any

__all__ = [
    "AppError",
    "IntegrationError",
    "LLMError",
    "NotFoundError",
    "ParseError",
    "ValidationAppError",
]


class AppError(Exception):
    """Base class for every error the application raises deliberately."""

    def __init__(
        self,
        code: str,
        message: str,
        detail: dict[str, Any] | None = None,
        retryable: bool = False,
    ) -> None:
        super().__init__(message)
        self.code = code
        self.message = message
        self.detail: dict[str, Any] = detail or {}
        self.retryable = retryable

    def as_envelope(self) -> dict[str, Any]:
        """The `{"ok": false, "error": {...}}` envelope every JSON route returns."""
        return {
            "ok": False,
            "error": {
                "code": self.code,
                "message": self.message,
                "detail": self.detail,
            },
        }

    def __repr__(self) -> str:
        return (
            f"{type(self).__name__}(code={self.code!r}, message={self.message!r}, "
            f"retryable={self.retryable!r})"
        )


class IntegrationError(AppError):
    """An external system (Gmail, Sheets, Forms, Calendly) failed."""


class LLMError(AppError):
    """The LLM provider failed, timed out, or returned unusable output."""


class ParseError(AppError):
    """Input could not be parsed (resume text, provider JSON, form payload)."""


class ValidationAppError(AppError):
    """Data failed a business-rule or schema validation."""


class NotFoundError(AppError):
    """A requested record does not exist."""
