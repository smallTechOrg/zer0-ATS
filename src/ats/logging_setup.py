"""structlog configuration: JSON lines to stdout always, plus a file sink.

Every line carries `timestamp`, `level`, `event` and `trace_id`. `trace_id` defaults to `"-"`
so the key is never missing; request-scoped code binds a real one via `bind_trace_id`.

Secrets are logged by presence only — never a token, never a raw `.env` value.
"""

from __future__ import annotations

import logging
import sys
import uuid
from pathlib import Path
from typing import TYPE_CHECKING, Any

import structlog

if TYPE_CHECKING:  # pragma: no cover - typing only
    from ats.config import Settings

__all__ = [
    "bind_trace_id",
    "clear_trace_id",
    "configure_logging",
    "get_logger",
    "new_trace_id",
]

_HANDLER_TAG = "ats_logging_handler"
_DEFAULT_TRACE_ID = "-"


def _add_default_trace_id(_logger: Any, _method: str, event_dict: dict[str, Any]) -> dict[str, Any]:
    event_dict.setdefault("trace_id", _DEFAULT_TRACE_ID)
    return event_dict


_SHARED_PROCESSORS: list[Any] = [
    structlog.contextvars.merge_contextvars,
    structlog.stdlib.add_log_level,
    structlog.stdlib.add_logger_name,
    structlog.processors.TimeStamper(fmt="iso", utc=True),
    structlog.processors.StackInfoRenderer(),
    structlog.processors.format_exc_info,
    _add_default_trace_id,
]


def _remove_our_handlers(root: logging.Logger) -> None:
    for handler in list(root.handlers):
        if getattr(handler, _HANDLER_TAG, False):
            root.removeHandler(handler)
            handler.close()


def configure_logging(settings: Settings) -> None:
    """Configure structlog + stdlib logging. Idempotent: safe to call more than once."""
    level = getattr(logging, settings.log_level.upper(), logging.INFO)

    formatter = structlog.stdlib.ProcessorFormatter(
        foreign_pre_chain=_SHARED_PROCESSORS,
        processors=[
            structlog.stdlib.ProcessorFormatter.remove_processors_meta,
            structlog.processors.JSONRenderer(),
        ],
    )

    root = logging.getLogger()
    _remove_our_handlers(root)

    stream_handler = logging.StreamHandler(stream=sys.stdout)
    stream_handler.setFormatter(formatter)
    setattr(stream_handler, _HANDLER_TAG, True)
    root.addHandler(stream_handler)

    log_file = Path(settings.log_file)
    if not log_file.is_absolute():
        log_file = Path.cwd() / log_file
    try:
        log_file.parent.mkdir(parents=True, exist_ok=True)
        file_handler = logging.FileHandler(log_file, encoding="utf-8")
        file_handler.setFormatter(formatter)
        setattr(file_handler, _HANDLER_TAG, True)
        root.addHandler(file_handler)
    except OSError as exc:  # the file sink is best-effort; stdout is the contract
        stream_handler.handle(
            logging.LogRecord(
                name="ats.logging_setup",
                level=logging.WARNING,
                pathname=__file__,
                lineno=0,
                msg=f"log_file_unavailable path={log_file} error={exc}",
                args=(),
                exc_info=None,
            )
        )

    root.setLevel(level)

    structlog.configure(
        processors=[
            *_SHARED_PROCESSORS,
            structlog.stdlib.ProcessorFormatter.wrap_for_formatter,
        ],
        logger_factory=structlog.stdlib.LoggerFactory(),
        wrapper_class=structlog.stdlib.BoundLogger,
        cache_logger_on_first_use=False,
    )


def get_logger(name: str) -> Any:
    """A bound structlog logger."""
    return structlog.stdlib.get_logger(name)


def new_trace_id() -> str:
    return uuid.uuid4().hex


def bind_trace_id(trace_id: str) -> None:
    structlog.contextvars.bind_contextvars(trace_id=trace_id)


def clear_trace_id() -> None:
    structlog.contextvars.unbind_contextvars("trace_id")
