from __future__ import annotations

import asyncio
import logging
from datetime import datetime, timezone
from typing import Any
from urllib.parse import quote

from app.core.config import Settings
from app.core.security import decrypt_connector_config
from app.core.supabase import SupabaseRestClient
from connectors.base import UnifiedTaskSchema, parse_datetime
from connectors.registry import get_connector

logger = logging.getLogger("pmfetoai.scheduler")


async def resolve_target_project_id(
    sb: SupabaseRestClient,
    org_id: str,
    config: dict[str, Any],
    override_project_id: str | None = None,
) -> str | None:
    """Resolve destination project_id from override, connector config, or first active project."""
    candidate = override_project_id or config.get("target_project_id") or config.get("project_id_target")
    if candidate:
        return str(candidate)

    rows = await sb.request(
        "GET",
        "projects",
        params={
            "select": "id",
            "org_id": f"eq.{org_id}",
            "status": "eq.active",
            "order": "created_at.asc",
            "limit": "1",
        },
    )
    if rows:
        return str(rows[0]["id"])
    return None


async def upsert_unified_tasks(
    sb: SupabaseRestClient,
    *,
    org_id: str,
    project_id: str,
    tasks: list[UnifiedTaskSchema],
    created_by: str | None = None,
) -> int:
    """
    Idempotently upsert normalized tasks into Supabase public.tasks.
    Uses lookup + insert/patch instead of raw ON CONFLICT so partial unique indexes
    (WHERE external_id IS NOT NULL) always behave predictably in PostgREST.
    """
    if not tasks:
        return 0

    by_source: dict[str, list[UnifiedTaskSchema]] = {}
    no_ext_id: list[UnifiedTaskSchema] = []

    for task in tasks:
        if task.external_id:
            by_source.setdefault(task.source_platform, []).append(task)
        else:
            no_ext_id.append(task)

    synced_count = 0

    # 1. Insert tasks without external_id directly
    if no_ext_id:
        rows = [
            item.to_supabase_row(org_id=org_id, project_id=project_id, created_by=created_by)
            for item in no_ext_id
        ]
        await sb.request("POST", "tasks", json_body=rows)
        synced_count += len(rows)

    # 2. Deduplicate & upsert tasks with external_id per source_platform
    for source_platform, items in by_source.items():
        # Deduplicate inside the same batch (latest wins)
        deduped: dict[str, UnifiedTaskSchema] = {}
        for item in items:
            if item.external_id:
                deduped[item.external_id] = item

        ext_ids = list(deduped.keys())
        existing_map: dict[str, str] = {}

        # Query existing task IDs in chunks of 100
        for start in range(0, len(ext_ids), 100):
            chunk = ext_ids[start : start + 100]
            quoted = ",".join(f'"{quote(eid, safe="")}"' for eid in chunk)
            rows = await sb.request(
                "GET",
                "tasks",
                params={
                    "select": "id,external_id",
                    "org_id": f"eq.{org_id}",
                    "source_platform": f"eq.{source_platform}",
                    "external_id": f"in.({quoted})",
                },
            )
            for row in rows or []:
                if row.get("external_id") and row.get("id"):
                    existing_map[str(row["external_id"])] = str(row["id"])

        new_rows: list[dict[str, Any]] = []
        for ext_id, task in deduped.items():
            row_payload = task.to_supabase_row(
                org_id=org_id,
                project_id=project_id,
                created_by=created_by,
            )
            if ext_id in existing_map:
                task_db_id = existing_map[ext_id]
                patch_payload = {
                    k: v
                    for k, v in row_payload.items()
                    if k not in ("org_id", "project_id", "created_by")
                }
                await sb.request(
                    "PATCH",
                    "tasks",
                    params={"id": f"eq.{task_db_id}"},
                    json_body=patch_payload,
                )
                synced_count += 1
            else:
                new_rows.append(row_payload)

        if new_rows:
            await sb.request("POST", "tasks", json_body=new_rows)
            synced_count += len(new_rows)

    return synced_count


async def record_sync_log(
    sb: SupabaseRestClient,
    *,
    connector_id: str,
    status: str,
    items_synced: int = 0,
    error_message: str | None = None,
) -> dict[str, Any]:
    rows = await sb.request(
        "POST",
        "sync_logs",
        json_body={
            "connector_id": connector_id,
            "status": status,
            "items_synced": max(0, int(items_synced)),
            "error_message": error_message[:2000] if error_message else None,
        },
        prefer="return=representation",
    )
    return rows[0] if rows else {}


async def run_connector_sync(
    connector_row: dict[str, Any],
    settings: Settings,
    *,
    access_token: str | None = None,
    use_service_role: bool = False,
    target_project_id: str | None = None,
) -> dict[str, Any]:
    """
    Execute a single pull-based sync cycle for a connector row:
    1. Decrypt credentials with Fernet
    2. Insert a 'running' sync_logs entry
    3. Pull updates & normalize into UnifiedTaskSchema
    4. Upsert normalized tasks into Supabase
    5. Finalize sync_logs entry & update connectors.last_synced_at / last_error
    """
    connector_id = str(connector_row["id"])
    org_id = str(connector_row["org_id"])
    provider = str(connector_row["provider"])
    last_synced_at = parse_datetime(connector_row.get("last_synced_at"))

    sb = SupabaseRestClient(
        settings,
        access_token=access_token,
        use_service_role=use_service_role,
    )

    connector = get_connector(provider)
    if connector is None:
        msg = f"Unsupported connector provider: {provider}"
        return await record_sync_log(
            sb,
            connector_id=connector_id,
            status="failed",
            items_synced=0,
            error_message=msg,
        )

    log_row = await record_sync_log(
        sb,
        connector_id=connector_id,
        status="running",
        items_synced=0,
    )
    log_id = log_row.get("id")

    try:
        encrypted_cfg = str(connector_row.get("encrypted_config_json") or "")
        config = (
            decrypt_connector_config(encrypted_cfg, settings.connector_encryption_key)
            if encrypted_cfg and settings.connector_encryption_key
            else {}
        )

        project_id = await resolve_target_project_id(
            sb, org_id, config, override_project_id=target_project_id
        )
        if not project_id:
            raise RuntimeError(
                "No active project found in workspace. Create a project or set target_project_id in connector config."
            )

        batch = await connector.pull_updates(config, since_timestamp=last_synced_at)
        items_synced = await upsert_unified_tasks(
            sb,
            org_id=org_id,
            project_id=project_id,
            tasks=batch.items,
            created_by=connector_row.get("user_id"),
        )

        final_status = "partial" if batch.warnings and items_synced > 0 else "success"
        warning_text = "; ".join(batch.warnings) if batch.warnings else None

        updated_log = log_row
        if log_id:
            rows = await sb.request(
                "PATCH",
                "sync_logs",
                params={"id": f"eq.{log_id}"},
                json_body={
                    "status": final_status,
                    "items_synced": items_synced,
                    "error_message": warning_text,
                },
                prefer="return=representation",
            )
            if rows:
                updated_log = rows[0]

        await sb.request(
            "PATCH",
            "connectors",
            params={"id": f"eq.{connector_id}"},
            json_body={
                "last_synced_at": datetime.now(timezone.utc).isoformat(),
                "last_error": None,
            },
        )
        return updated_log

    except Exception as exc:
        err_msg = str(exc)[:2000]
        logger.warning("Sync failed for connector %s (%s): %s", connector_id, provider, err_msg)
        updated_log = log_row
        if log_id:
            rows = await sb.request(
                "PATCH",
                "sync_logs",
                params={"id": f"eq.{log_id}"},
                json_body={
                    "status": "failed",
                    "items_synced": 0,
                    "error_message": err_msg,
                },
                prefer="return=representation",
            )
            if rows:
                updated_log = rows[0]

        await sb.request(
            "PATCH",
            "connectors",
            params={"id": f"eq.{connector_id}"},
            json_body={"last_error": err_msg},
        )
        return updated_log


def _is_connector_due(connector_row: dict[str, Any], now: datetime) -> bool:
    last_synced = parse_datetime(connector_row.get("last_synced_at"))
    if last_synced is None:
        return True
    interval_sec = max(30, int(connector_row.get("sync_interval_sec") or 900))
    return (now - last_synced).total_seconds() >= interval_sec


class SyncScheduler:
    """Lightweight asyncio background scheduler polling active connectors every 30-60 seconds."""

    def __init__(self, settings: Settings) -> None:
        self.settings = settings
        self._task: asyncio.Task[None] | None = None
        self._stop_event = asyncio.Event()

    @property
    def can_run(self) -> bool:
        return bool(
            self.settings.sync_scheduler_enabled
            and self.settings.is_supabase_configured
            and self.settings.supabase_service_role_key
            and self.settings.connector_encryption_key
        )

    def start(self) -> None:
        if self._task is not None:
            return
        if not self.can_run:
            logger.info(
                "SyncScheduler idle: requires SUPABASE_URL, SUPABASE_ANON_KEY, "
                "SUPABASE_SERVICE_ROLE_KEY, and CONNECTOR_ENCRYPTION_KEY."
            )
            return
        self._stop_event.clear()
        self._task = asyncio.create_task(self._loop(), name="pmfetoai-sync-scheduler")
        logger.info(
            "SyncScheduler started (poll interval: %ss).",
            self.settings.sync_poll_interval_sec,
        )

    async def stop(self) -> None:
        if self._task is None:
            return
        self._stop_event.set()
        try:
            await asyncio.wait_for(self._task, timeout=10.0)
        except asyncio.TimeoutError:
            self._task.cancel()
        self._task = None
        logger.info("SyncScheduler stopped.")

    async def _loop(self) -> None:
        poll_interval = max(30, min(60, int(self.settings.sync_poll_interval_sec)))
        while not self._stop_event.is_set():
            try:
                await self.run_tick()
            except Exception as exc:
                logger.exception("SyncScheduler tick failed: %s", exc)
            try:
                await asyncio.wait_for(self._stop_event.wait(), timeout=poll_interval)
            except asyncio.TimeoutError:
                continue

    async def run_tick(self) -> int:
        sb = SupabaseRestClient(self.settings, use_service_role=True)
        connectors = await sb.request(
            "GET",
            "connectors",
            params={"select": "*", "status": "eq.active"},
        )
        now = datetime.now(timezone.utc)
        ran_count = 0
        for row in connectors or []:
            connector = get_connector(str(row.get("provider") or ""))
            if connector is None or not connector.supports_pull:
                continue
            if not _is_connector_due(row, now):
                continue
            await run_connector_sync(row, self.settings, use_service_role=True)
            ran_count += 1
        return ran_count
