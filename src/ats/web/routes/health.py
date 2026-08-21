"""`GET /health` — liveness plus a redacted view of which secrets are configured."""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter
from fastapi.responses import JSONResponse

from ats import __version__
from ats.web.deps import SettingsDep

router = APIRouter(tags=["health"])


@router.get("/health")
def health(settings: SettingsDep) -> JSONResponse:
    """Always the standard envelope. `secrets` reports presence only, never a value."""
    data: dict[str, Any] = {
        "status": "ok",
        "env": settings.env,
        "version": __version__,
        "secrets": settings.secrets_present(),
    }
    return JSONResponse(status_code=200, content={"ok": True, "data": data})
