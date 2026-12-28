from __future__ import annotations

from typing import Any
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, status

from app.core.config import Settings, get_settings
from app.core.security import AuthenticatedUser, require_super_admin
from app.core.supabase import SupabaseRestClient
from app.schemas.models import AdminUserOut, AdminUserUpdate, AppSettingsOut, AppSettingsUpdate, SyncLogOut
from app.services.scheduler import run_connector_sync

router = APIRouter(
    prefix="/api/v1/admin",
    tags=["admin"],
    dependencies=[Depends(require_super_admin)],
)


@router.get("/overview")
async def get_admin_overview(
    user: AuthenticatedUser = Depends(require_super_admin),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    sb = SupabaseRestClient(settings, access_token=user.access_token)
    profiles = await sb.request("GET", "profiles", params={"select": "id,status,role"})
    orgs = await sb.request("GET", "organizations", params={"select": "id"})
    connectors = await sb.request("GET", "connectors", params={"select": "id,status"})
    failed_logs = await sb.request(
        "GET",
        "sync_logs",
        params={"select": "id", "status": "eq.failed", "limit": "500"},
    )

    profile_list = profiles or []
    return {
        "total_users": len(profile_list),
        "active_users": sum(1 for p in profile_list if p.get("status", "active") == "active"),
        "suspended_users": sum(1 for p in profile_list if p.get("status") == "suspended"),
        "total_workspaces": len(orgs or []),
        "active_connectors": sum(1 for c in (connectors or []) if c.get("status") == "active"),
        "failed_syncs": len(failed_logs or []),
    }


@router.get("/users", response_model=list[AdminUserOut])
async def list_users(
    search: str | None = Query(default=None),
    role: str | None = Query(default=None),
    account_status: str | None = Query(default=None, alias="status"),
    user: AuthenticatedUser = Depends(require_super_admin),
    settings: Settings = Depends(get_settings),
) -> list[dict[str, Any]]:
    sb = SupabaseRestClient(settings, access_token=user.access_token)
    params: dict[str, str] = {"select": "*", "order": "created_at.desc"}
    if role:
        params["role"] = f"eq.{role}"
    if account_status:
        params["status"] = f"eq.{account_status}"

    profiles = await sb.request("GET", "profiles", params=params)
    memberships = await sb.request("GET", "organization_members", params={"select": "user_id,org_id"})

    workspace_counts: dict[str, int] = {}
    for mem in memberships or []:
        uid = str(mem.get("user_id") or "")
        if uid:
            workspace_counts[uid] = workspace_counts.get(uid, 0) + 1

    term = (search or "").strip().lower()
    results: list[dict[str, Any]] = []
    for row in profiles or []:
        if term:
            hay = f"{row.get('full_name', '')} {row.get('email', '')}".lower()
            if term not in hay:
                continue
        results.append(
            {
                **row,
                "status": row.get("status") or "active",
                "workspace_count": workspace_counts.get(str(row["id"]), 0),
            }
        )
    return results


@router.patch("/users/{user_id}", response_model=AdminUserOut)
async def update_user(
    user_id: UUID,
    payload: AdminUserUpdate,
    admin: AuthenticatedUser = Depends(require_super_admin),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    if str(user_id) == admin.id:
        if payload.role is not None and payload.role != "super_admin":
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Cannot demote your own super_admin account.",
            )
        if payload.status == "suspended":
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Cannot suspend your own super_admin account.",
            )

    body = payload.model_dump(mode="json", exclude_none=True)
    if not body:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="No fields to update.")

    sb = SupabaseRestClient(settings, access_token=admin.access_token)
    rows = await sb.request(
        "PATCH",
        "profiles",
        params={"id": f"eq.{user_id}"},
        json_body=body,
        prefer="return=representation",
    )
    if not rows:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User not found.")

    memberships = await sb.request(
        "GET",
        "organization_members",
        params={"select": "org_id", "user_id": f"eq.{user_id}"},
    )
    row = rows[0]
    return {
        **row,
        "status": row.get("status") or "active",
        "workspace_count": len(memberships or []),
    }


@router.get("/sync-logs", response_model=list[SyncLogOut])
async def list_all_sync_logs(
    sync_status: str | None = Query(default=None, alias="status"),
    limit: int = Query(default=100, ge=1, le=500),
    admin: AuthenticatedUser = Depends(require_super_admin),
    settings: Settings = Depends(get_settings),
) -> list[dict[str, Any]]:
    sb = SupabaseRestClient(settings, access_token=admin.access_token)
    params: dict[str, str] = {
        "select": "*",
        "order": "created_at.desc",
        "limit": str(limit),
    }
    if sync_status:
        params["status"] = f"eq.{sync_status}"
    return await sb.request("GET", "sync_logs", params=params)


@router.post("/sync-logs/{log_id}/retry", response_model=SyncLogOut, status_code=status.HTTP_201_CREATED)
async def retry_sync_log(
    log_id: UUID,
    admin: AuthenticatedUser = Depends(require_super_admin),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    """Retry the connector sync associated with a failed sync_logs entry."""
    sb = SupabaseRestClient(settings, access_token=admin.access_token)
    logs = await sb.request("GET", "sync_logs", params={"select": "*", "id": f"eq.{log_id}", "limit": "1"})
    if not logs:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Sync log not found.")

    connector_id = logs[0].get("connector_id")
    connectors = await sb.request(
        "GET",
        "connectors",
        params={"select": "*", "id": f"eq.{connector_id}", "limit": "1"},
    )
    if not connectors:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Connector not found.")

    return await run_connector_sync(
        connectors[0],
        settings,
        access_token=admin.access_token,
        use_service_role=bool(settings.supabase_service_role_key),
    )


@router.patch("/settings", response_model=AppSettingsOut)
async def update_platform_settings(
    payload: AppSettingsUpdate,
    admin: AuthenticatedUser = Depends(require_super_admin),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    sb = SupabaseRestClient(settings, access_token=admin.access_token)
    body = payload.model_dump(mode="json", exclude_none=True)
    body["updated_by"] = admin.id
    rows = await sb.request(
        "PATCH",
        "app_settings",
        params={"id": "eq.1"},
        json_body=body,
        prefer="return=representation",
    )
    if not rows:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="app_settings singleton row not initialized.",
        )
    return rows[0]
