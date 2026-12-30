from __future__ import annotations

import json
from datetime import datetime, timezone
from typing import Any
from uuid import UUID

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, UploadFile, status

from app.core.config import Settings, get_settings
from app.core.security import (
    AuthenticatedUser,
    decrypt_connector_config,
    encrypt_connector_config,
    get_current_user,
)
from app.core.supabase import SupabaseRestClient
from app.schemas.models import (
    ConnectorCreate,
    ConnectorOut,
    ConnectorProviderOut,
    ConnectorSyncRequest,
    ConnectorTestRequest,
    ConnectorUpdate,
    SyncLogOut,
)
from app.services.scheduler import (
    record_sync_log,
    resolve_target_project_id,
    run_connector_sync,
    upsert_unified_tasks,
)
from connectors.base import ConnectionTestResult
from connectors.excel_csv import ExcelCsvConnector
from connectors.odoo import detect_odoo_databases, normalize_odoo_url
from connectors.registry import get_connector, list_connector_metadata, resolve_provider_key

router = APIRouter(prefix="/api/v1/connectors", tags=["connectors"])


def _sanitize_connector(row: dict[str, Any]) -> dict[str, Any]:
    """Strip raw encrypted_config_json from API responses so credentials never leak."""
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


@router.get("/providers", response_model=list[ConnectorProviderOut])
async def list_providers() -> list[dict[str, Any]]:
    """Return metadata for all connectors registered in the Universal Connector Hub."""
    return list_connector_metadata()


@router.post("/odoo/detect-db")
async def odoo_detect_db(
    payload: dict[str, Any],
    _user: AuthenticatedUser = Depends(get_current_user),
) -> dict[str, Any]:
    """Normalize any pasted Odoo browser URL and attempt to list databases."""
    raw_url = str(payload.get("url") or "").strip()
    base_url = normalize_odoo_url(raw_url)
    if not base_url:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Please enter an Odoo URL.")
    dbs = await detect_odoo_databases(base_url)
    return {
        "normalized_url": base_url,
        "databases": dbs,
        "message": (
            f"Found {len(dbs)} database(s)."
            if dbs
            else "Database listing is disabled on this Odoo server — check Settings → Technical or ask your Odoo admin for the exact DB name."
        ),
    }


@router.post("/test", response_model=ConnectionTestResult)
async def test_connector_payload(
    payload: ConnectorTestRequest,
    _user: AuthenticatedUser = Depends(get_current_user),
) -> ConnectionTestResult:
    """Validate credentials against a provider before saving a connector."""
    connector = get_connector(payload.provider)
    if connector is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Unknown connector provider: {payload.provider}",
        )
    return await connector.test_connection(payload.config)


@router.get("", response_model=list[ConnectorOut])
async def list_connectors(
    org_id: UUID | None = Query(default=None),
    user: AuthenticatedUser = Depends(get_current_user),
    settings: Settings = Depends(get_settings),
) -> list[dict[str, Any]]:
    sb = SupabaseRestClient(settings, access_token=user.access_token)
    params = {"select": "*", "order": "created_at.desc"}
    if org_id:
        params["org_id"] = f"eq.{org_id}"
    rows = await sb.request("GET", "connectors", params=params)
    return [_sanitize_connector(row) for row in rows or []]


@router.post("", response_model=ConnectorOut, status_code=status.HTTP_201_CREATED)
async def create_connector(
    payload: ConnectorCreate,
    user: AuthenticatedUser = Depends(get_current_user),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    canonical_provider = resolve_provider_key(payload.provider)
    if get_connector(canonical_provider) is None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Unsupported connector provider: {payload.provider}",
        )

    encrypted = (
        encrypt_connector_config(payload.config, settings.connector_encryption_key)
        if payload.config
        else ""
    )
    sb = SupabaseRestClient(settings, access_token=user.access_token)
    body = {
        "org_id": str(payload.org_id),
        "user_id": user.id,
        "provider": canonical_provider,
        "status": payload.status,
        "encrypted_config_json": encrypted,
        "sync_interval_sec": payload.sync_interval_sec,
    }
    rows = await sb.request("POST", "connectors", json_body=body, prefer="return=representation")
    return _sanitize_connector(rows[0])


@router.patch("/{connector_id}", response_model=ConnectorOut)
async def update_connector(
    connector_id: UUID,
    payload: ConnectorUpdate,
    user: AuthenticatedUser = Depends(get_current_user),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    body: dict[str, Any] = {}
    if payload.status is not None:
        body["status"] = payload.status
    if payload.sync_interval_sec is not None:
        body["sync_interval_sec"] = payload.sync_interval_sec
    if payload.config is not None:
        body["encrypted_config_json"] = (
            encrypt_connector_config(payload.config, settings.connector_encryption_key)
            if payload.config
            else ""
        )

    if not body:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="No fields to update.")

    sb = SupabaseRestClient(settings, access_token=user.access_token)
    rows = await sb.request(
        "PATCH",
        "connectors",
        params={"id": f"eq.{connector_id}"},
        json_body=body,
        prefer="return=representation",
    )
    if not rows:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Connector not found.")
    return _sanitize_connector(rows[0])


@router.delete("/{connector_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_connector(
    connector_id: UUID,
    user: AuthenticatedUser = Depends(get_current_user),
    settings: Settings = Depends(get_settings),
) -> None:
    sb = SupabaseRestClient(settings, access_token=user.access_token)
    await sb.request("DELETE", "connectors", params={"id": f"eq.{connector_id}"})


@router.post("/{connector_id}/test", response_model=ConnectionTestResult)
async def test_saved_connector(
    connector_id: UUID,
    user: AuthenticatedUser = Depends(get_current_user),
    settings: Settings = Depends(get_settings),
) -> ConnectionTestResult:
    """Decrypt a saved connector's credentials and run its live connection test."""
    sb = SupabaseRestClient(settings, access_token=user.access_token)
    rows = await sb.request("GET", "connectors", params={"select": "*", "id": f"eq.{connector_id}"})
    if not rows:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Connector not found.")

    row = rows[0]
    connector = get_connector(str(row["provider"]))
    if connector is None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Unsupported connector provider: {row['provider']}",
        )

    encrypted_cfg = str(row.get("encrypted_config_json") or "")
    config = (
        decrypt_connector_config(encrypted_cfg, settings.connector_encryption_key)
        if encrypted_cfg
        else {}
    )
    return await connector.test_connection(config)


@router.post("/{connector_id}/sync", response_model=SyncLogOut, status_code=status.HTTP_201_CREATED)
async def trigger_connector_sync(
    connector_id: UUID,
    payload: ConnectorSyncRequest | None = None,
    user: AuthenticatedUser = Depends(get_current_user),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    """Manual 'Sync Now' trigger: pulls updates, upserts tasks, and records a sync_logs entry."""
    sb = SupabaseRestClient(settings, access_token=user.access_token)
    rows = await sb.request("GET", "connectors", params={"select": "*", "id": f"eq.{connector_id}"})
    if not rows:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Connector not found.")

    return await run_connector_sync(
        rows[0],
        settings,
        access_token=user.access_token,
        target_project_id=str(payload.project_id) if payload and payload.project_id else None,
    )


@router.post("/{connector_id}/upload", response_model=SyncLogOut, status_code=status.HTTP_201_CREATED)
async def upload_excel_csv_tasks(
    connector_id: UUID,
    file: UploadFile = File(...),
    project_id: str | None = Form(default=None),
    column_mapping: str | None = Form(default=None),
    user: AuthenticatedUser = Depends(get_current_user),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    """Parse an uploaded .csv or .xlsx file, upsert tasks into Supabase, and log to sync_logs."""
    sb = SupabaseRestClient(settings, access_token=user.access_token)
    rows = await sb.request("GET", "connectors", params={"select": "*", "id": f"eq.{connector_id}"})
    if not rows:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Connector not found.")

    row = rows[0]
    org_id = str(row["org_id"])

    encrypted_cfg = str(row.get("encrypted_config_json") or "")
    saved_config = (
        decrypt_connector_config(encrypted_cfg, settings.connector_encryption_key)
        if encrypted_cfg and settings.connector_encryption_key
        else {}
    )

    if column_mapping:
        try:
            parsed_mapping = json.loads(column_mapping)
        except json.JSONDecodeError as exc:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Invalid column_mapping JSON: {exc}",
            ) from exc
        if not isinstance(parsed_mapping, dict):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="column_mapping must be a JSON object.",
            )
        saved_config = {**saved_config, "column_mapping": parsed_mapping}

    target_project = await resolve_target_project_id(
        sb, org_id, saved_config, override_project_id=project_id
    )
    if not target_project:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="No active project found. Pass project_id or create a project first.",
        )

    file_bytes = await file.read()
    parser = ExcelCsvConnector()
    try:
        batch = parser.parse_bytes(file_bytes, file.filename or "upload.csv", saved_config)
        synced = await upsert_unified_tasks(
            sb,
            org_id=org_id,
            project_id=target_project,
            tasks=batch.items,
            created_by=user.id,
        )
        log = await record_sync_log(
            sb,
            connector_id=str(connector_id),
            status="success",
            items_synced=synced,
        )
        await sb.request(
            "PATCH",
            "connectors",
            params={"id": f"eq.{connector_id}"},
            json_body={
                "last_synced_at": datetime.now(timezone.utc).isoformat(),
                "last_error": None,
                "status": "active",
            },
        )
        return log
    except Exception as exc:
        err_msg = str(exc)
        await record_sync_log(
            sb,
            connector_id=str(connector_id),
            status="failed",
            items_synced=0,
            error_message=err_msg,
        )
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=err_msg) from exc


@router.get("/{connector_id}/logs", response_model=list[SyncLogOut])
async def list_connector_logs(
    connector_id: UUID,
    user: AuthenticatedUser = Depends(get_current_user),
    settings: Settings = Depends(get_settings),
) -> list[dict[str, Any]]:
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
