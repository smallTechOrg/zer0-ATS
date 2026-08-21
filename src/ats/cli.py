"""`uv run python -m ats.cli <command>` - the operator CLI.

The scaffold ships exactly one command: **`verify-llm`**, the key-and-slug validation gate
that `spec/roadmap.md` -> Scaffold Gate requires before any build work. It makes one minimal
**real** Gemini call per configured tier and prints the resolved slug, latency, and token
counts.

Later commands (`google-auth`, `poll-once` in Phase 1, `healthcheck` in Phase 5) slot into
the `_SUBCOMMANDS` registry below without touching `main()`.

Two invariants hold for every command:

* **No API key value is ever printed.** Presence is reported as `present` / `MISSING`.
* **No traceback ever reaches the user.** `main()` renders every failure as an actionable
  block and returns a non-zero exit code.
"""

from __future__ import annotations

import argparse
import sys
from collections.abc import Callable
from typing import Any

__all__ = ["build_parser", "main"]

_PROG = "python -m ats.cli"

#: Where to get a key. Printed in the missing-key block.
_KEY_URL = "https://aistudio.google.com/apikey"

#: The exact `.env` line the user should copy.
_KEY_ENV_LINE = "ATS_GEMINI_API_KEY=your-key-here"


# ---------------------------------------------------------------------------
# output helpers
# ---------------------------------------------------------------------------


def _out(line: str = "") -> None:
    print(line)


def _err(line: str = "") -> None:
    print(line, file=sys.stderr)


def _rule(char: str = "-", width: int = 68) -> str:
    return char * width


def _field(label: str, value: str, width: int = 16) -> str:
    return f"  {label + ':':<{width}} {value}"


def _quiet_logging() -> None:
    """Send structlog output to stderr so it never corrupts a command's stdout report.

    `ats.logging_setup` (the app's real configuration) owns this in a running app; the CLI
    only sets a floor when nothing has configured structlog yet.
    """
    try:
        import logging

        import structlog

        if structlog.is_configured():
            return
        structlog.configure(
            processors=[
                structlog.processors.add_log_level,
                structlog.processors.TimeStamper(fmt="iso"),
                structlog.processors.JSONRenderer(),
            ],
            wrapper_class=structlog.make_filtering_bound_logger(logging.WARNING),
            logger_factory=structlog.WriteLoggerFactory(file=sys.stderr),
            cache_logger_on_first_use=True,
        )
    except Exception:  # noqa: BLE001 - logging setup must never break a command
        pass


# ---------------------------------------------------------------------------
# actionable failure blocks
# ---------------------------------------------------------------------------


def _print_missing_key_block(*, provider: str | None = None) -> None:
    """The path that runs on a fresh clone. It must leave the user knowing exactly what to do."""
    _out()
    _out(_rule("="))
    _out("  CANNOT VERIFY - ATS_GEMINI_API_KEY is not set")
    _out(_rule("="))
    _out()
    _out("  verify-llm makes one real Gemini call per tier. Without an API key there is")
    _out("  nothing to verify.")
    if provider == "stub":
        _out()
        _out("  With no key configured the LLM boundary resolves to the labelled stub")
        _out("  provider. verify-llm will NOT fall back to it: a stubbed pass is not a pass,")
        _out("  and passing this gate on canned text would hide a broken key or a dead")
        _out("  model slug until the first real applicant email arrived.")
    _out()
    _out("  Fix it:")
    _out()
    _out("    1. Get a Google AI API key (free tier available):")
    _out(f"         {_KEY_URL}")
    _out()
    _out("    2. Create a file named  .env  in the repo root - the same directory as")
    _out("       pyproject.toml - and add this line:")
    _out()
    _out(f"         {_KEY_ENV_LINE}")
    _out()
    _out("       .env is gitignored and must never be committed. .env.example lists every")
    _out("       supported variable; copy it to .env and fill in the values.")
    _out()
    _out("    3. Re-run:")
    _out()
    _out(f"         uv run {_PROG} verify-llm")
    _out()
    _out("  Then, if a model slug is rejected, list what the key actually grants:")
    _out()
    _out(f"         uv run {_PROG} verify-llm --list-models")
    _out()
    _out(_rule("="))
    _out()


def _print_llm_error_block(error: Any, *, tier_label: str | None = None) -> None:
    """Render an `LLMError` as a clean, actionable block, keyed off `detail["kind"]`."""
    detail = getattr(error, "detail", {}) or {}
    kind = detail.get("kind", "unknown")

    if kind == "missing_key":
        _print_missing_key_block()
        return

    model = detail.get("model")
    env_var = detail.get("env_var")
    provider_error = detail.get("provider_error")

    _out()
    _out(_rule("="))
    _out(f"  FAILED - {_HEADLINES.get(kind, 'the Gemini call did not succeed')}")
    _out(_rule("="))
    _out()
    if tier_label:
        _out(_field("tier", tier_label))
    if model:
        _out(_field("model slug", model))
    if env_var:
        _out(_field("set by", f"{env_var}  (in .env)"))
    _out()
    for line in _wrap(getattr(error, "message", str(error))):
        _out(f"  {line}")

    if kind == "model_not_found":
        _out()
        _out("  The slug in .env is not a model this API key can call. It may have been")
        _out("  renamed, retired, or never existed. Correct it in .env - NEVER in code:")
        _out("  the slug is configuration, and a code edit would hide the next rename.")
        _out()
        _out("  See exactly what this key grants:")
        _out()
        _out(f"    uv run {_PROG} verify-llm --list-models")
    elif kind == "auth":
        _out()
        _out("  Google rejected the credential itself, so no slug will work until it is")
        _out("  fixed. Check ATS_GEMINI_API_KEY in .env at the repo root: the key may be")
        _out("  revoked, IP/referrer-restricted, or from a project without the Gemini API")
        _out("  enabled. Generate a fresh key at:")
        _out()
        _out(f"    {_KEY_URL}")
        _out()
        _out("  (The key value is deliberately not shown here.)")
    elif kind == "timeout":
        _out()
        _out("  The call was already retried 3 times with 1s/4s/16s backoff before giving")
        _out("  up. Raise ATS_LLM_TIMEOUT_SECONDS in .env if this model is simply slow.")
    elif kind == "rate_limited":
        _out()
        _out("  The call was already retried 3 times with 1s/4s/16s backoff before giving")
        _out("  up, so this is not a transient blip. Read Google's message below: a")
        _out("  per-minute rate limit clears on its own, but an exhausted quota or a")
        _out("  project spending cap does not - raise it at https://ai.studio/spend or")
        _out("  wait for the billing period to roll over. ATS_LLM_TIMEOUT_SECONDS in .env")
        _out("  controls the per-call deadline, not this.")

    if provider_error:
        _out()
        _out("  Google's own error message, verbatim:")
        _out()
        for line in str(provider_error).splitlines() or [""]:
            _out(f"    {line}")
    _out()
    _out(_rule("="))
    _out()


_HEADLINES = {
    "auth": "the API key was rejected by Google",
    "model_not_found": "the configured model slug does not exist for this key",
    "rate_limited": "Google rate-limited or overloaded the request",
    "timeout": "the request timed out",
    "unknown": "the Gemini call did not succeed",
}


def _wrap(text: str, width: int = 74) -> list[str]:
    import textwrap

    return textwrap.wrap(" ".join(str(text).split()), width=width) or [""]


# ---------------------------------------------------------------------------
# verify-llm
# ---------------------------------------------------------------------------


def _resolve_provider(settings: Any) -> str:
    """`"gemini"` or `"stub"`, treating a misconfiguration as "no usable provider"."""
    try:
        return str(settings.resolved_llm_provider)
    except Exception:  # noqa: BLE001 - a config error here means the same thing to the user
        return "stub"


def _verify_one_tier(client: Any, tier: Any, settings: Any) -> bool:
    """Make one minimal real call on `tier`, print the report block, return pass/fail."""
    from ats.errors import LLMError
    from ats.llm.client import LLMRequest
    from ats.llm.tiers import MODEL_ENV_VAR, estimate_cost_usd, resolve_model

    env_var = MODEL_ENV_VAR[tier]
    try:
        slug = resolve_model(tier, settings)
    except LLMError as exc:
        _out(f"[{tier.value}] FAIL")
        _print_llm_error_block(exc, tier_label=tier.value)
        return False

    _out(f"[{tier.value}] calling {slug} ...")
    request = LLMRequest(
        prompt="Reply with the single word: ok",
        tier=tier,
        node="verify_llm",
        max_output_tokens=16,
        temperature=0.0,
    )
    try:
        response = client.generate(request)
    except LLMError as exc:
        _out(f"[{tier.value}] FAIL")
        _print_llm_error_block(exc, tier_label=tier.value)
        return False

    cost = estimate_cost_usd(tier, response.input_tokens, response.output_tokens, settings)
    reply = " ".join(response.text.split())[:60] or "(empty)"

    _out()
    _out(_field("tier", tier.value))
    _out(_field("model slug", f"{response.model}   (from {env_var})"))
    _out(_field("latency", f"{response.duration_ms} ms"))
    _out(
        _field(
            "tokens",
            f"input {response.input_tokens}  /  output {response.output_tokens}"
            f"  /  total {response.total_tokens}",
        )
    )
    _out(_field("est. cost", f"~${cost:.6f} USD (approximate - prices are config)"))
    _out(_field("attempts", str(response.attempts)))
    _out(_field("reply", reply))
    _out()
    _out(f"[{tier.value}] PASS")
    _out()
    return True


def cmd_verify_llm(args: argparse.Namespace) -> int:
    """One minimal real Gemini call per configured tier. Exit 0 only if every tier passed."""
    from ats.config import get_settings
    from ats.errors import LLMError
    from ats.llm.client import Tier, get_llm_client

    settings = get_settings()
    api_key_present = bool(settings.has_gemini_api_key)
    provider = _resolve_provider(settings)

    _out(_rule("="))
    _out("  verify-llm - Gemini key and model-slug validation")
    _out(_rule("="))
    _out(_field("api key", "present" if api_key_present else "MISSING"))
    _out(_field("provider", provider))
    _out(_rule("="))

    # A stubbed pass is not a pass: refuse before any client is built.
    if not api_key_present or provider != "gemini":
        _print_missing_key_block(provider=provider)
        return 2

    client = get_llm_client(settings)

    if args.list_models:
        _out()
        _out("Models this API key grants:")
        _out()
        try:
            names = client.list_models()
        except LLMError as exc:
            _print_llm_error_block(exc)
            return 2
        if not names:
            _out("  (none - the key is valid but grants no models)")
        for name in names:
            _out(f"  {name}")
        _out()
        _out("Copy the slug you want into .env as ATS_LLM_MODEL_FAST /")
        _out("ATS_LLM_MODEL_SCORING - never into code.")
        _out()
        return 0

    tiers = [Tier(args.tier)] if args.tier else list(Tier)

    results: dict[str, bool] = {}
    for tier in tiers:
        results[tier.value] = _verify_one_tier(client, tier, settings)

    _out(_rule("="))
    _out("  Summary")
    _out(_rule("="))
    for name, passed in results.items():
        _out(_field(name, "PASS" if passed else "FAIL"))
    _out(_rule("="))

    if all(results.values()):
        _out("  verify-llm PASSED - every configured tier answered on a real call.")
        _out(_rule("="))
        _out()
        return 0

    failed = ", ".join(name for name, passed in results.items() if not passed)
    _out(f"  verify-llm FAILED - tier(s): {failed}")
    _out("  Fix the reported cause in .env, then re-run. Do not proceed on an")
    _out("  unverified model slug.")
    _out(_rule("="))
    _out()
    return 1


def _register_verify_llm(subparsers: Any) -> None:
    parser = subparsers.add_parser(
        "verify-llm",
        help="Make one minimal real Gemini call per tier and report slug, latency, tokens.",
        description=(
            "Validates ATS_GEMINI_API_KEY and the configured model slugs against the live "
            "Gemini API - the scaffold gate's key-and-slug check. Never falls back to the "
            "stub provider: a stubbed pass is not a pass."
        ),
    )
    parser.add_argument(
        "--tier",
        choices=["fast", "scoring"],
        default=None,
        help="Verify only this tier. Default: both.",
    )
    parser.add_argument(
        "--list-models",
        action="store_true",
        help="List the models this API key actually grants, then exit without calling one.",
    )
    parser.set_defaults(handler=cmd_verify_llm)


#: Subcommand registry. Phase 1 adds `google-auth` and `poll-once`; Phase 5 `healthcheck`.
_SUBCOMMANDS: tuple[Callable[[Any], None], ...] = (_register_verify_llm,)


# ---------------------------------------------------------------------------
# entry point
# ---------------------------------------------------------------------------


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog=_PROG,
        description="AI ATS operator commands.",
    )
    subparsers = parser.add_subparsers(dest="command", metavar="<command>")
    for register in _SUBCOMMANDS:
        register(subparsers)
    return parser


def main(argv: list[str] | None = None) -> int:
    """Entry point for both `python -m ats.cli` and the `ats` console script.

    Returns a process exit code and never lets an exception escape as a traceback.
    """
    _quiet_logging()
    parser = build_parser()
    args = parser.parse_args(argv)

    handler = getattr(args, "handler", None)
    if handler is None:
        parser.print_help()
        return 2

    try:
        return int(handler(args))
    except KeyboardInterrupt:
        _err("\nInterrupted.")
        return 130
    except Exception as exc:  # noqa: BLE001 - the CLI's whole job is to not show a traceback
        from ats.errors import AppError

        if isinstance(exc, AppError):
            _print_llm_error_block(exc)
            return 2
        _out()
        _out(_rule("="))
        _out("  UNEXPECTED ERROR")
        _out(_rule("="))
        _out()
        for line in _wrap(f"{type(exc).__name__}: {exc}"):
            _out(f"  {line}")
        _out()
        _out("  This is a bug in the ATS, not a configuration problem. Re-run with")
        _out("  ATS_LOG_LEVEL=DEBUG for the structured log, and report it.")
        _out(_rule("="))
        _out()
        return 3


if __name__ == "__main__":
    raise SystemExit(main())
