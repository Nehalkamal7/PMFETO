from __future__ import annotations

from datetime import datetime
from typing import Any

import httpx

from connectors.base import (
    BaseConnector,
    ConnectionTestResult,
    SyncBatchResult,
    UnifiedTaskSchema,
    WebhookResult,
    normalize_priority,
    normalize_status,
    parse_datetime,
)

CLICKUP_API_BASE = "https://api.clickup.com/api/v2"

_CLICKUP_PRIORITY_MAP: dict[str, str] = {
    "1": "urgent",
    "2": "high",
    "3": "medium",
    "4": "low",
}


class ClickUpConnector(BaseConnector):
    provider = "clickup"
    display_name = "ClickUp"
    description = "Ingest tasks from ClickUp workspaces, spaces, and lists via API v2."
    supports_pull = True
    supports_webhook = True
    supports_file_upload = False
    required_config_fields = ("api_token", "list_id")

    def _headers(self, config: dict[str, Any]) -> dict[str, str]:
        token = str(config.get("api_token") or "").strip()
        if not token:
            raise ValueError("ClickUp api_token is required.")
        return {"Authorization": token, "Content-Type": "application/json"}

    async def test_connection(self, config: dict[str, Any]) -> ConnectionTestResult:
        try:
            headers = self._headers(config)
            async with httpx.AsyncClient(timeout=15.0) as client:
                response = await client.get(f"{CLICKUP_API_BASE}/user", headers=headers)
                response.raise_for_status()
                user_data = response.json().get("user") or {}
            return ConnectionTestResult(
                ok=True,
                message=f"Connected to ClickUp as {user_data.get('username') or user_data.get('email')}.",
                details={"user_id": user_data.get("id")},
            )
        except Exception as exc:
            return ConnectionTestResult(ok=False, message=f"ClickUp connection failed: {exc}")

    async def _resolve_list_ids(self, client: httpx.AsyncClient, headers: dict[str, str], config: dict[str, Any]) -> list[str]:
        if config.get("list_id"):
            return [str(config["list_id"]).strip()]
        if config.get("space_id"):
            resp = await client.get(f"{CLICKUP_API_BASE}/space/{config['space_id']}/list", headers=headers)
            resp.raise_for_status()
            return [str(item["id"]) for item in resp.json().get("lists", []) if item.get("id")]
        raise ValueError("Provide ClickUp list_id or space_id in connector config.")

    async def pull_updates(
        self,
        config: dict[str, Any],
        since_timestamp: datetime | None = None,
    ) -> SyncBatchResult:
        headers = self._headers(config)
        params: dict[str, str] = {"include_closed": "true", "subtasks": "true"}
        if since_timestamp:
            params["date_updated_gt"] = str(int(since_timestamp.timestamp() * 1000))

        tasks: list[UnifiedTaskSchema] = []
        raw_count = 0

        async with httpx.AsyncClient(timeout=20.0) as client:
            list_ids = await self._resolve_list_ids(client, headers, config)
            for list_id in list_ids:
                page = 0
                while page < 10:
                    response = await client.get(
                        f"{CLICKUP_API_BASE}/list/{list_id}/task",
                        headers=headers,
                        params={**params, "page": str(page)},
                    )
                    response.raise_for_status()
                    batch = response.json().get("tasks") or []
                    if not batch:
                        break
                    raw_count += len(batch)
                    for item in batch:
                        tasks.append(self.normalize_item(item, config))
                    if len(batch) < 100:
                        break
                    page += 1

        return SyncBatchResult(items=tasks, raw_count=raw_count)

    async def handle_webhook(
        self,
        payload: dict[str, Any],
        headers: dict[str, str],
        config: dict[str, Any] | None = None,
    ) -> WebhookResult:
        task_data = payload.get("task") if isinstance(payload.get("task"), dict) else None
        if not task_data and payload.get("task_id"):
            task_data = {
                "id": payload.get("task_id"),
                "name": payload.get("task_name") or f"ClickUp task {payload.get('task_id')}",
                "status": {"status": payload.get("event", "updated")},
            }
        if not task_data:
            return WebhookResult(accepted=False, message="No ClickUp task payload found.")
        return WebhookResult(
            accepted=True,
            tasks=[self.normalize_item(task_data, config)],
            metadata={"event": payload.get("event")},
        )

    def normalize_item(
        self,
        raw_item: dict[str, Any],
        config: dict[str, Any] | None = None,
    ) -> UnifiedTaskSchema:
        status_obj = raw_item.get("status")
        status_label = status_obj.get("status") if isinstance(status_obj, dict) else status_obj

        priority_obj = raw_item.get("priority")
        if isinstance(priority_obj, dict):
            priority_raw = _CLICKUP_PRIORITY_MAP.get(str(priority_obj.get("id")), priority_obj.get("priority"))
        else:
            priority_raw = _CLICKUP_PRIORITY_MAP.get(str(priority_obj), priority_obj)

        assignees = raw_item.get("assignees") or []
        assignee_name = None
        if isinstance(assignees, list) and assignees:
            first = assignees[0]
            if isinstance(first, dict):
                assignee_name = first.get("username") or first.get("email")

        return UnifiedTaskSchema(
            title=str(raw_item.get("name") or "Untitled ClickUp task"),
            description=str(raw_item.get("text_content") or raw_item.get("description") or ""),
            status=normalize_status(status_label),
            priority=normalize_priority(priority_raw),
            assignee_name=assignee_name,
            due_date=parse_datetime(raw_item.get("due_date")),
            source_platform=self.provider,
            external_id=str(raw_item.get("id") or "") or None,
            metadata_json={
                "url": raw_item.get("url"),
                "list": (raw_item.get("list") or {}).get("name") if isinstance(raw_item.get("list"), dict) else None,
                "tags": [t.get("name") for t in raw_item.get("tags", []) if isinstance(t, dict) and t.get("name")],
            },
        )
