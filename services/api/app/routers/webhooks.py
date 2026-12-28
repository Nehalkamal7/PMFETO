from __future__ import annotations

from datetime import datetime, timezone
from typing import Any
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Request, status

from app.core.config import Settings, get_settings
from app.core.security import decrypt_connector_config
from app.core.supabase import SupabaseRestClient
from app.schemas.models import WebhookPreviewRequest
from app.services.scheduler import (
    record_sync_log,
    resolve_target_project_id,
    upsert_unified_tasks,
)
from connectors.registry import get_connector

router = APIRouter(prefix="/api/v1/webhooks", tags=["webhooks"])


@router.post("/preview/{provider}")
async def preview_webhook_normalization(
    provider: str,
    body: WebhookPreviewRequest,
) -> dict[str, Any]:
    """
    Dry-run normalization endpoint for testing custom JSON mappings,
    Slack/Discord payloads, or WhatsApp Bridge messages without writing to Supabase.
    """
    connector = get_connector(provider)
    if connector is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Unknown connector provider: {provider}",
        )
    result = await connector.handle_webhook(body.payload, body.headers, body.config)
    return result.model_dump(mode="json")


@router.post("/{provider}/{connector_id}")
async def receive_connector_webhook(
    provider: str,
    connector_id: UUID,
    request: Request,
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    """
    Universal inbound webhook endpoint for Slack/Discord, WhatsApp Bridge,
    Notion, ClickUp, Jira, Odoo, and Custom Webhooks.
    Requires SUPABASE_SERVICE_ROLE_KEY to look up the target connector and insert tasks.
    """
    connector = get_connector(provider)
    if connector is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Unknown connector provider: {provider}",
        )

    try:
        payload = await request.json()
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Webhook body must be valid JSON.",
        ) from exc

    if not isinstance(payload, dict):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Webhook JSON root must be an object.",
        )

    headers = dict(request.headers.items())

    # Allow provider URL-verification handshakes even before looking up DB state
    if payload.get("type") == "url_verification" and payload.get("challenge"):
        return {"challenge": payload["challenge"]}
    if payload.get("type") == 1 and "token" in payload:
        return {"type": 1}

    sb = SupabaseRestClient(settings, use_service_role=True)
    rows = await sb.request("GET", "connectors", params={"select": "*", "id": f"eq.{connector_id}"})
    if not rows:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Connector not found.")

    row = rows[0]
    org_id = str(row["org_id"])
    encrypted_cfg = str(row.get("encrypted_config_json") or "")
    config = (
        decrypt_connector_config(encrypted_cfg, settings.connector_encryption_key)
        if encrypted_cfg and settings.connector_encryption_key
        else {}
    )

    result = await connector.handle_webhook(payload, headers, config)
    if result.challenge_response is not None:
        return result.challenge_response

    if not result.accepted:
        await record_sync_log(
            sb,
            connector_id=str(connector_id),
            status="failed",
            items_synced=0,
            error_message=result.message,
        )
        status_code = (
            status.HTTP_401_UNAUTHORIZED
            if "secret" in result.message.lower()
            else status.HTTP_400_BAD_REQUEST
        )
        raise HTTPException(status_code=status_code, detail=result.message)

    if not result.tasks:
        return {"accepted": True, "items_synced": 0, "message": result.message}

    project_id = await resolve_target_project_id(sb, org_id, config)
    if not project_id:
        err = "No active project found in workspace for inbound webhook."
        await record_sync_log(
            sb,
            connector_id=str(connector_id),
            status="failed",
            items_synced=0,
            error_message=err,
        )
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=err)

    synced = await upsert_unified_tasks(
        sb,
        org_id=org_id,
        project_id=project_id,
        tasks=result.tasks,
        created_by=row.get("user_id"),
    )

    await record_sync_log(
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

    return {
        "accepted": True,
        "items_synced": synced,
        "message": result.message,
    }
