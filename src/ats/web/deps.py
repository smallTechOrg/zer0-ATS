"""Request-scoped FastAPI dependencies.

The database-session dependency arrives in Phase 1 with the persistence slice; nothing here
imports `ats.db`.
"""

from __future__ import annotations

from typing import Annotated

from fastapi import Depends

from ats.config import Settings, get_settings

__all__ = ["ActorDep", "SettingsDep", "current_actor", "get_request_settings"]


def get_request_settings() -> Settings:
    """The settings for this request (cached process-wide; a seam for test overrides)."""
    return get_settings()


SettingsDep = Annotated[Settings, Depends(get_request_settings)]


def current_actor(settings: SettingsDep) -> str:
    """The human actor recorded on audited actions.

    Phase 5 replaces this with the logged-in user; until then it is `ATS_ACTOR_NAME`.
    """
    return settings.actor_name


ActorDep = Annotated[str, Depends(current_actor)]
