from uuid import UUID

from fastapi import APIRouter, Depends, Query, status

from app.core.config import Settings, get_settings
from app.core.security import AuthenticatedUser, get_current_user
from app.core.supabase import SupabaseRestClient
from app.schemas.models import ProjectCreate, ProjectOut, ProjectUpdate

router = APIRouter(prefix="/api/v1/projects", tags=["projects"])


@router.get("", response_model=list[ProjectOut])
async def list_projects(
    org_id: UUID | None = Query(default=None),
    user: AuthenticatedUser = Depends(get_current_user),
    settings: Settings = Depends(get_settings),
) -> list[dict]:
    sb = SupabaseRestClient(settings, access_token=user.access_token)
    params = {"select": "*", "order": "created_at.desc"}
    if org_id:
        params["org_id"] = f"eq.{org_id}"
    return await sb.request("GET", "projects", params=params)


@router.post("", response_model=ProjectOut, status_code=status.HTTP_201_CREATED)
async def create_project(
    payload: ProjectCreate,
    user: AuthenticatedUser = Depends(get_current_user),
    settings: Settings = Depends(get_settings),
) -> dict:
    sb = SupabaseRestClient(settings, access_token=user.access_token)
    body = payload.model_dump(mode="json")
    body["created_by"] = user.id
    rows = await sb.request("POST", "projects", json_body=body, prefer="return=representation")
    return rows[0]


@router.patch("/{project_id}", response_model=ProjectOut)
async def update_project(
    project_id: UUID,
    payload: ProjectUpdate,
    user: AuthenticatedUser = Depends(get_current_user),
    settings: Settings = Depends(get_settings),
) -> dict:
    sb = SupabaseRestClient(settings, access_token=user.access_token)
    body = payload.model_dump(mode="json", exclude_none=True)
    rows = await sb.request(
        "PATCH",
        "projects",
        params={"id": f"eq.{project_id}"},
        json_body=body,
        prefer="return=representation",
    )
    return rows[0]


@router.delete("/{project_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_project(
    project_id: UUID,
    user: AuthenticatedUser = Depends(get_current_user),
    settings: Settings = Depends(get_settings),
) -> None:
    sb = SupabaseRestClient(settings, access_token=user.access_token)
    await sb.request("DELETE", "projects", params={"id": f"eq.{project_id}"})
