from contextlib import asynccontextmanager
from collections.abc import AsyncIterator

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.core.config import get_settings
from app.routers import (
    admin,
    briefing,
    connectors,
    health,
    projects,
    settings as app_settings_router,
    tasks,
    webhooks,
    workspaces,
)
from app.services.scheduler import SyncScheduler

cfg = get_settings()
scheduler = SyncScheduler(cfg)


@asynccontextmanager
async def lifespan(_app: FastAPI) -> AsyncIterator[None]:
    if cfg.sync_scheduler_enabled:
        scheduler.start()
    try:
        yield
    finally:
        await scheduler.stop()


app = FastAPI(
    title="pmfetoai API",
    version=cfg.app_version,
    description=(
        "Universal Connector Hub & multi-tenant project management API for pmfetoai. "
        "Powered by FastAPI + Supabase Free Tier (Auth, Postgres RLS, Realtime)."
    ),
    lifespan=lifespan,
)

# Explicitly allow localhost Next.js and Tauri desktop origins
default_origins = {
    "http://localhost:3000",
    "http://127.0.0.1:3000",
    "tauri://localhost",
    "http://tauri.localhost",
    "https://tauri.localhost",
}
allowed_origins = sorted(default_origins.union(cfg.cors_origin_list))

app.add_middleware(
    CORSMiddleware,
    allow_origins=allowed_origins,
    allow_credentials=True,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type", "X-Requested-With", "X-Webhook-Secret", "X-Bridge-Secret"],
)

app.include_router(health.router)
app.include_router(workspaces.router)
app.include_router(projects.router)
app.include_router(tasks.router)
app.include_router(connectors.router)
app.include_router(webhooks.router)
app.include_router(admin.router)
app.include_router(briefing.router)
app.include_router(app_settings_router.router)
