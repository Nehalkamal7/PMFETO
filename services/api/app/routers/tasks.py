from uuid import UUID

from fastapi import APIRouter, Depends, Query, status

from app.core.config import Settings, get_settings
from app.core.security import AuthenticatedUser, get_current_user
from app.core.supabase import SupabaseRestClient
from app.schemas.models import TaskCreate, TaskOut, TaskStatus, TaskUpdate

router = APIRouter(prefix="/api/v1/tasks", tags=["tasks"])


@router.get("", response_model=list[TaskOut])
async def list_tasks(
    org_id: UUID | None = Query(default=None),
    project_id: UUID | None = Query(default=None),
    task_status: TaskStatus | None = Query(default=None, alias="status"),
    user: AuthenticatedUser = Depends(get_current_user),
    settings: Settings = Depends(get_settings),
) -> list[dict]:
    sb = SupabaseRestClient(settings, access_token=user.access_token)
    params = {"select": "*", "order": "updated_at.desc"}
    if org_id:
        params["org_id"] = f"eq.{org_id}"
    if project_id:
        params["project_id"] = f"eq.{project_id}"
    if task_status:
        params["status"] = f"eq.{task_status}"
    return await sb.request("GET", "tasks", params=params)


@router.post("", response_model=TaskOut, status_code=status.HTTP_201_CREATED)
async def create_task(
    payload: TaskCreate,
    user: AuthenticatedUser = Depends(get_current_user),
    settings: Settings = Depends(get_settings),
) -> dict:
    sb = SupabaseRestClient(settings, access_token=user.access_token)
    body = payload.model_dump(mode="json")
    body["created_by"] = user.id
    rows = await sb.request("POST", "tasks", json_body=body, prefer="return=representation")
    return rows[0]


@router.patch("/{task_id}", response_model=TaskOut)
async def update_task(
    task_id: UUID,
    payload: TaskUpdate,
    user: AuthenticatedUser = Depends(get_current_user),
    settings: Settings = Depends(get_settings),
) -> dict:
    sb = SupabaseRestClient(settings, access_token=user.access_token)
    body = payload.model_dump(mode="json", exclude_none=True)
    rows = await sb.request(
        "PATCH",
        "tasks",
        params={"id": f"eq.{task_id}"},
        json_body=body,
        prefer="return=representation",
    )
    return rows[0]


@router.delete("/{task_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_task(
    task_id: UUID,
    user: AuthenticatedUser = Depends(get_current_user),
    settings: Settings = Depends(get_settings),
) -> None:
    sb = SupabaseRestClient(settings, access_token=user.access_token)
    await sb.request("DELETE", "tasks", params={"id": f"eq.{task_id}"})
