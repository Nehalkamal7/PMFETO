from fastapi import APIRouter, Depends, HTTPException, status

from app.core.config import Settings, get_settings
from app.core.security import AuthenticatedUser, get_current_user
from app.core.supabase import SupabaseRestClient
from app.schemas.models import AppSettingsOut, AppSettingsUpdate

router = APIRouter(prefix="/api/v1/settings", tags=["settings"])


@router.get("", response_model=AppSettingsOut)
async def get_app_settings(
    user: AuthenticatedUser = Depends(get_current_user),
    settings: Settings = Depends(get_settings),
) -> dict:
    sb = SupabaseRestClient(settings, access_token=user.access_token)
    rows = await sb.request("GET", "app_settings", params={"select": "*", "id": "eq.1"})
    if not rows:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="App settings not initialized.")
    return rows[0]


@router.patch("", response_model=AppSettingsOut)
async def update_app_settings(
    payload: AppSettingsUpdate,
    user: AuthenticatedUser = Depends(get_current_user),
    settings: Settings = Depends(get_settings),
) -> dict:
    """Updates global app_settings (RLS enforces super_admin role)."""
    sb = SupabaseRestClient(settings, access_token=user.access_token)
    body = payload.model_dump(mode="json", exclude_none=True)
    body["updated_by"] = user.id
    rows = await sb.request(
        "PATCH",
        "app_settings",
        params={"id": "eq.1"},
        json_body=body,
        prefer="return=representation",
    )
    if not rows:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only super_admin can update global app settings.",
        )
    return rows[0]
