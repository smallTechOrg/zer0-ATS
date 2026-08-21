"""Prompt files, loaded from disk at runtime.

This package holds `.md` prompt files, not Python. It exists as a package only so the
prompts ship inside the wheel and can be located relative to `__file__`.

The version-bump protocol and the cache-key relationship are documented in `README.md`
alongside this module. The prompt files themselves arrive with the phases that use them
(Phase 1 onwards) - the scaffold ships the protocol, not the prompts.
"""

from __future__ import annotations

from pathlib import Path

__all__ = ["PROMPTS_DIR"]

#: Directory holding the `.md` prompt files.
PROMPTS_DIR = Path(__file__).resolve().parent
