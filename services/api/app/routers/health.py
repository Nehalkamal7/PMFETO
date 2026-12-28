from fastapi import APIRouter, Depends

from app.core.config import Settings, get_settings

router = APIRouter(tags=["health"])


@router.get("/health")
async def health_check(settings: Settings = Depends(get_settings)) -> dict:
    return {
        "status": "ok",
        "service": settings.app_name,
        "version": settings.app_version,
        "env": settings.app_env,
        "supabase_configured": settings.is_supabase_configured,
        "realtime_provider": "supabase",
    }


@router.get("/api/v1/meta")
async def api_meta(settings: Settings = Depends(get_settings)) -> dict:
    return {
        "name": "pmfetoai",
        "version": settings.app_version,
        "tier": "free",
        "realtime": "supabase_postgres_changes",
        "supported_languages": ["en", "ar"],
    }
