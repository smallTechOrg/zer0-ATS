"""`create_app()` — routers, middleware, static files and templates.

Scaffold state: no scheduler, no database, no LLM. The dashboard body is an honest, styled
placeholder panel (see `spec/architecture.md` -> Frontend conventions).
"""

from __future__ import annotations

import time
from pathlib import Path

from fastapi import FastAPI, Request
from fastapi.responses import HTMLResponse
from fastapi.staticfiles import StaticFiles
from fastapi.templating import Jinja2Templates
from starlette.middleware.base import RequestResponseEndpoint
from starlette.responses import Response

from ats import __version__
from ats.config import Settings, get_settings
from ats.logging_setup import (
    bind_trace_id,
    clear_trace_id,
    configure_logging,
    get_logger,
    new_trace_id,
)

_WEB_DIR = Path(__file__).resolve().parent
STATIC_DIR = _WEB_DIR / "static"
TEMPLATES_DIR = _WEB_DIR / "templates"

__all__ = ["STATIC_DIR", "TEMPLATES_DIR", "create_app", "templates"]

templates = Jinja2Templates(directory=str(TEMPLATES_DIR))
log = get_logger("ats.web")


def create_app(settings: Settings | None = None) -> FastAPI:
    """Build the FastAPI application. Safe to call from any working directory."""
    settings = settings or get_settings()
    configure_logging(settings)

    app = FastAPI(
        title="AI ATS",
        version=__version__,
        docs_url="/api/docs",
        openapi_url="/api/openapi.json",
    )
    app.state.settings = settings
    app.state.templates = templates

    app.mount("/static", StaticFiles(directory=str(STATIC_DIR)), name="static")

    from ats.web.routes import health as health_routes

    app.include_router(health_routes.router)

    @app.middleware("http")
    async def request_logging(request: Request, call_next: RequestResponseEndpoint) -> Response:
        trace_id = request.headers.get("x-trace-id") or new_trace_id()
        bind_trace_id(trace_id)
        started = time.perf_counter()
        try:
            response = await call_next(request)
        except Exception:
            duration_ms = round((time.perf_counter() - started) * 1000, 2)
            log.exception(
                "http_request_failed",
                method=request.method,
                path=request.url.path,
                status=500,
                duration_ms=duration_ms,
                trace_id=trace_id,
            )
            clear_trace_id()
            raise
        duration_ms = round((time.perf_counter() - started) * 1000, 2)
        log.info(
            "http_request",
            method=request.method,
            path=request.url.path,
            status=response.status_code,
            duration_ms=duration_ms,
            trace_id=trace_id,
        )
        response.headers["x-trace-id"] = trace_id
        clear_trace_id()
        return response

    @app.get("/", response_class=HTMLResponse)
    def dashboard(request: Request) -> HTMLResponse:
        return templates.TemplateResponse(
            request=request,
            name="dashboard.html",
            context={"title": "Dashboard", "actor_name": settings.actor_name},
        )

    log.info(
        "app_created",
        env=settings.env,
        version=__version__,
        secrets=settings.secrets_present(),
    )
    return app
