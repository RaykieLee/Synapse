"""Independently deployable FastAPI ASGI entrypoint for the Synapse Model Gateway microservice."""

from __future__ import annotations

from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.core.config import settings
from app.modules.gateway.application.alert_service import (
    configure_standalone_alert_dispatcher,
)
from app.modules.gateway.interfaces.internal_admin_routes import (
    router as internal_admin_router,
)
from app.modules.gateway.interfaces.openai_routes import router as openai_router


@asynccontextmanager
async def lifespan(_app: FastAPI):
    configure_standalone_alert_dispatcher()
    yield


app = FastAPI(
    title="Synapse Model Gateway (Standalone)",
    version="1.0.0",
    lifespan=lifespan,
)

if settings.all_cors_origins:
    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.all_cors_origins,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )


@app.get("/health")
def health() -> dict[str, str]:
    return {"status": "ok", "service": "synapse-model-gateway"}


app.include_router(openai_router)
app.include_router(internal_admin_router)
