"""`uv run python -m ats` — serve the dashboard on ATS_HOST:ATS_PORT."""

from __future__ import annotations

import uvicorn

from ats.config import get_settings
from ats.logging_setup import configure_logging, get_logger


def main() -> None:
    settings = get_settings()
    configure_logging(settings)
    get_logger("ats").info(
        "server_starting", host=settings.host, port=settings.port, env=settings.env
    )
    uvicorn.run(
        "ats.web.app:create_app",
        factory=True,
        host=settings.host,
        port=settings.port,
        log_level=settings.log_level.lower(),
        reload=False,
    )


if __name__ == "__main__":
    main()
