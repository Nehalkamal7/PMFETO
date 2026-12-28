from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.core.config import get_settings
from app.routers import connectors, health, projects, settings as app_settings_router, tasks, workspaces

cfg = get_settings()

app = FastAPI(
    title="pmfetoai API",
    version=cfg.app_version,
    description=(
        "Multi-tenant project management API for pmfetoai. "
        "Powered by FastAPI + Supabase Free Tier (Auth, Postgres RLS, Realtime)."
    ),
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=cfg.cors_origin_list,
    allow_credentials=True,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type", "X-Requested-With"],
)

app.include_router(health.router)
app.include_router(workspaces.router)
app.include_router(projects.router)
app.include_router(tasks.router)
app.include_router(connectors.router)
app.include_router(app_settings_router.router)
