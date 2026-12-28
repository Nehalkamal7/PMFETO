from fastapi import APIRouter, Depends, status

from app.core.config import Settings, get_settings
from app.core.security import AuthenticatedUser, get_current_user
from app.core.supabase import SupabaseRestClient
from app.schemas.models import OrganizationCreate, OrganizationOut

router = APIRouter(prefix="/api/v1/workspaces", tags=["workspaces"])


@router.get("", response_model=list[OrganizationOut])
async def list_workspaces(
    user: AuthenticatedUser = Depends(get_current_user),
    settings: Settings = Depends(get_settings),
) -> list[dict]:
    sb = SupabaseRestClient(settings, access_token=user.access_token)
    return await sb.request("GET", "organizations", params={"select": "*", "order": "created_at.asc"})


@router.post("", response_model=OrganizationOut, status_code=status.HTTP_201_CREATED)
async def create_workspace(
    payload: OrganizationCreate,
    user: AuthenticatedUser = Depends(get_current_user),
    settings: Settings = Depends(get_settings),
) -> dict:
    sb = SupabaseRestClient(settings, access_token=user.access_token)
    return await sb.rpc(
        "create_organization_with_owner",
        {"p_name": payload.name, "p_slug": payload.slug},
    )
