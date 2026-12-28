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

NOTION_API_BASE = "https://api.notion.com/v1"
NOTION_VERSION = "2022-06-28"


def _extract_property_value(prop: dict[str, Any] | None) -> Any:
    if not isinstance(prop, dict):
        return None
    ptype = prop.get("type")
    if ptype == "title":
        return "".join(part.get("plain_text", "") for part in prop.get("title", []))
    if ptype == "rich_text":
        return "".join(part.get("plain_text", "") for part in prop.get("rich_text", []))
    if ptype == "status":
        status_obj = prop.get("status")
        return status_obj.get("name") if isinstance(status_obj, dict) else None
    if ptype == "select":
        sel_obj = prop.get("select")
        return sel_obj.get("name") if isinstance(sel_obj, dict) else None
    if ptype == "multi_select":
        return [item.get("name") for item in prop.get("multi_select", []) if item.get("name")]
    if ptype == "people":
        names = [p.get("name") or p.get("person", {}).get("email") for p in prop.get("people", [])]
        return ", ".join(n for n in names if n) or None
    if ptype == "date":
        date_obj = prop.get("date")
        return date_obj.get("start") if isinstance(date_obj, dict) else None
    if ptype == "checkbox":
        return "done" if prop.get("checkbox") else "todo"
    if ptype == "number":
        return prop.get("number")
    if ptype == "url":
        return prop.get("url")
    if ptype == "email":
        return prop.get("email")
    return None


def _find_property(properties: dict[str, Any], candidates: tuple[str, ...], prop_type: str | None = None) -> Any:
    lowered = {k.lower(): v for k, v in properties.items()}
    for name in candidates:
        if name.lower() in lowered:
            return _extract_property_value(lowered[name.lower()])
    if prop_type:
        for prop in properties.values():
            if isinstance(prop, dict) and prop.get("type") == prop_type:
                return _extract_property_value(prop)
    return None


class NotionConnector(BaseConnector):
    provider = "notion"
    display_name = "Notion"
    description = "Sync Notion databases and pages via the official Notion REST API."
    supports_pull = True
    supports_webhook = True
    supports_file_upload = False
    required_config_fields = ("api_key", "database_id")

    def _headers(self, config: dict[str, Any]) -> dict[str, str]:
        api_key = str(config.get("api_key") or "").strip()
        if not api_key:
            raise ValueError("Notion api_key is required.")
        return {
            "Authorization": f"Bearer {api_key}",
            "Notion-Version": NOTION_VERSION,
            "Content-Type": "application/json",
        }

    async def test_connection(self, config: dict[str, Any]) -> ConnectionTestResult:
        try:
            headers = self._headers(config)
            database_id = str(config.get("database_id") or "").strip()
            endpoint = f"{NOTION_API_BASE}/databases/{database_id}" if database_id else f"{NOTION_API_BASE}/users/me"
            async with httpx.AsyncClient(timeout=15.0) as client:
                response = await client.get(endpoint, headers=headers)
                response.raise_for_status()
                data = response.json()
            title_parts = data.get("title") or []
            db_title = "".join(p.get("plain_text", "") for p in title_parts) if isinstance(title_parts, list) else None
            return ConnectionTestResult(
                ok=True,
                message=f"Connected to Notion ({db_title or data.get('name') or 'OK'}).",
                details={"id": data.get("id"), "object": data.get("object")},
            )
        except Exception as exc:
            return ConnectionTestResult(ok=False, message=f"Notion connection failed: {exc}")

    async def pull_updates(
        self,
        config: dict[str, Any],
        since_timestamp: datetime | None = None,
    ) -> SyncBatchResult:
        headers = self._headers(config)
        database_id = str(config.get("database_id") or "").strip()
        if not database_id:
            raise ValueError("Notion database_id is required to pull updates.")

        body: dict[str, Any] = {"page_size": 100}
        if since_timestamp:
            body["filter"] = {
                "timestamp": "last_edited_time",
                "last_edited_time": {"after": since_timestamp.isoformat()},
            }

        tasks: list[UnifiedTaskSchema] = []
        raw_count = 0
        next_cursor: str | None = None

        async with httpx.AsyncClient(timeout=20.0) as client:
            for _ in range(10):  # bounded pagination (up to 1000 pages per sync)
                if next_cursor:
                    body["start_cursor"] = next_cursor
                response = await client.post(
                    f"{NOTION_API_BASE}/databases/{database_id}/query",
                    headers=headers,
                    json=body,
                )
                response.raise_for_status()
                data = response.json()
                results = data.get("results") or []
                raw_count += len(results)
                for page in results:
                    tasks.append(self.normalize_item(page, config))
                if not data.get("has_more"):
                    next_cursor = None
                    break
                next_cursor = data.get("next_cursor")

        return SyncBatchResult(items=tasks, cursor=next_cursor, raw_count=raw_count)

    async def handle_webhook(
        self,
        payload: dict[str, Any],
        headers: dict[str, str],
        config: dict[str, Any] | None = None,
    ) -> WebhookResult:
        if "verification_token" in payload and not payload.get("data"):
            return WebhookResult(
                accepted=True,
                message="Notion webhook verification received.",
                challenge_response={"verification_token": payload["verification_token"]},
            )
        page_data = payload.get("data") if isinstance(payload.get("data"), dict) else payload
        if isinstance(page_data, dict) and (page_data.get("properties") or page_data.get("id")):
            return WebhookResult(accepted=True, tasks=[self.normalize_item(page_data, config)])
        return WebhookResult(accepted=False, message="No Notion page object found in webhook payload.")

    def normalize_item(
        self,
        raw_item: dict[str, Any],
        config: dict[str, Any] | None = None,
    ) -> UnifiedTaskSchema:
        props = raw_item.get("properties") if isinstance(raw_item.get("properties"), dict) else {}
        mapping = (config or {}).get("property_mapping") or {}

        def pick(field: str, defaults: tuple[str, ...], fallback_type: str | None = None) -> Any:
            if mapping.get(field) and mapping[field] in props:
                return _extract_property_value(props[mapping[field]])
            return _find_property(props, defaults, prop_type=fallback_type)

        title = pick("title", ("Name", "Title", "Task", "Summary"), fallback_type="title") or raw_item.get("title") or "Untitled Notion page"
        description = pick("description", ("Description", "Notes", "Details")) or ""
        status_val = pick("status", ("Status", "Stage", "State"), fallback_type="status")
        priority_val = pick("priority", ("Priority", "Urgency", "Level"))
        assignee = pick("assignee_name", ("Assignee", "Owner", "Assigned"), fallback_type="people")
        due_val = pick("due_date", ("Due", "Due Date", "Deadline"), fallback_type="date")

        return UnifiedTaskSchema(
            title=str(title),
            description=str(description),
            status=normalize_status(status_val),
            priority=normalize_priority(priority_val),
            assignee_name=str(assignee) if assignee else None,
            due_date=parse_datetime(due_val),
            source_platform=self.provider,
            external_id=str(raw_item.get("id") or "") or None,
            metadata_json={
                "url": raw_item.get("url"),
                "last_edited_time": raw_item.get("last_edited_time"),
                "archived": raw_item.get("archived", False),
            },
        )
