from datetime import datetime, timezone
from uuid import UUID

from fastapi import APIRouter, Depends, Query, status

from app.core.config import Settings, get_settings
from app.core.security import (
    AuthenticatedUser,
    encrypt_connector_config,
    get_current_user,
)
from app.core.supabase import SupabaseRestClient
from app.schemas.models import ConnectorCreate, ConnectorOut, SyncLogOut

router = APIRouter(prefix="/api/v1/connectors", tags=["connectors"])


def _sanitize_connector(row: dict) -> dict:
    """Strip raw encrypted_config_json from API responses."""
    return {
        "id": row["id"],
        "org_id": row["org_id"],
        "user_id": row.get("user_id"),
        "provider": row["provider"],
        "status": row["status"],
        "has_config": bool(row.get("encrypted_config_json")),
        "sync_interval_sec": row["sync_interval_sec"],
        "last_synced_at": row.get("last_synced_at"),
        "last_error": row.get("last_error"),
        "created_at": row["created_at"],
        "updated_at": row["updated_at"],
    }


@router.get("", response_model=list[ConnectorOut])
async def list_connectors(
    org_id: UUID | None = Query(default=None),
    user: AuthenticatedUser = Depends(get_current_user),
    settings: Settings = Depends(get_settings),
) -> list[dict]:
    sb = SupabaseRestClient(settings, access_token=user.access_token)
    params = {"select": "*", "order": "created_at.desc"}
    if org_id:
        params["org_id"] = f"eq.{org_id}"
    rows = await sb.request("GET", "connectors", params=params)
    return [_sanitize_connector(row) for row in rows]


@router.post("", response_model=ConnectorOut, status_code=status.HTTP_201_CREATED)
async def create_connector(
    payload: ConnectorCreate,
    user: AuthenticatedUser = Depends(get_current_user),
    settings: Settings = Depends(get_settings),
) -> dict:
    encrypted = (
        encrypt_connector_config(payload.config, settings.connector_encryption_key)
        if payload.config
        else ""
    )
    sb = SupabaseRestClient(settings, access_token=user.access_token)
    body = {
        "org_id": str(payload.org_id),
        "user_id": user.id,
        "provider": payload.provider.strip().lower(),
        "status": payload.status,
        "encrypted_config_json": encrypted,
        "sync_interval_sec": payload.sync_interval_sec,
    }
    rows = await sb.request("POST", "connectors", json_body=body, prefer="return=representation")
    return _sanitize_connector(rows[0])


@router.post("/{connector_id}/sync", response_model=SyncLogOut, status_code=status.HTTP_201_CREATED)
async def trigger_connector_sync(
    connector_id: UUID,
    user: AuthenticatedUser = Depends(get_current_user),
    settings: Settings = Depends(get_settings),
) -> dict:
    """Create a sync_logs entry (emits Supabase Realtime event to subscribed clients)."""
    sb = SupabaseRestClient(settings, access_token=user.access_token)
    rows = await sb.request(
        "POST",
        "sync_logs",
        json_body={
            "connector_id": str(connector_id),
            "status": "success",
            "items_synced": 0,
            "error_message": None,
        },
        prefer="return=representation",
    )
    await sb.request(
        "PATCH",
        "connectors",
        params={"id": f"eq.{connector_id}"},
        json_body={
            "last_synced_at": datetime.now(timezone.utc).isoformat(),
            "last_error": None,
        },
    )
    return rows[0]


@router.get("/{connector_id}/logs", response_model=list[SyncLogOut])
async def list_connector_logs(
    connector_id: UUID,
    user: AuthenticatedUser = Depends(get_current_user),
    settings: Settings = Depends(get_settings),
) -> list[dict]:
    sb = SupabaseRestClient(settings, access_token=user.access_token)
    return await sb.request(
        "GET",
        "sync_logs",
        params={
            "select": "*",
            "connector_id": f"eq.{connector_id}",
            "order": "created_at.desc",
            "limit": "50",
        },
    )
