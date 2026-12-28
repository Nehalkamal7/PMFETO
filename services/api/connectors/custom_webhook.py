from __future__ import annotations

import hmac
from datetime import datetime
from typing import Any

import httpx

from connectors.base import (
    BaseConnector,
    ConnectionTestResult,
    SyncBatchResult,
    UnifiedTaskSchema,
    WebhookResult,
    extract_dot_path,
    lower_headers,
    normalize_priority,
    normalize_status,
    parse_datetime,
)


class CustomWebhookConnector(BaseConnector):
    """
    Generic JSON mapping connector so users can connect literally any tool
    via inbound webhooks or a polled HTTP JSON endpoint.
    """

    provider = "custom_webhook"
    display_name = "Custom Webhook / JSON"
    description = "Connect any tool using dot-notation JSON field mapping."
    supports_pull = True
    supports_webhook = True
    supports_file_upload = False
    required_config_fields = ()

    async def test_connection(self, config: dict[str, Any]) -> ConnectionTestResult:
        pull_url = str(config.get("pull_url") or "").strip()
        if not pull_url:
            return ConnectionTestResult(
                ok=True,
                message="Custom webhook receiver is ready with configured JSON field mapping.",
                details={"field_mapping": config.get("field_mapping") or {}},
            )
        try:
            req_headers = config.get("pull_headers") if isinstance(config.get("pull_headers"), dict) else {}
            async with httpx.AsyncClient(timeout=15.0) as client:
                response = await client.get(pull_url, headers=req_headers)
                response.raise_for_status()
            return ConnectionTestResult(
                ok=True,
                message=f"Reached custom endpoint ({response.status_code}).",
                details={"status_code": response.status_code},
            )
        except Exception as exc:
            return ConnectionTestResult(ok=False, message=f"Custom endpoint check failed: {exc}")

    async def pull_updates(
        self,
        config: dict[str, Any],
        since_timestamp: datetime | None = None,
    ) -> SyncBatchResult:
        pull_url = str(config.get("pull_url") or "").strip()
        if not pull_url:
            return SyncBatchResult(
                items=[],
                raw_count=0,
                warnings=[
                    "No pull_url configured. Send JSON payloads to POST /api/v1/webhooks/custom_webhook/{connector_id}."
                ],
            )
        req_headers = config.get("pull_headers") if isinstance(config.get("pull_headers"), dict) else {}
        params: dict[str, str] = {}
        if since_timestamp and config.get("since_param"):
            params[str(config["since_param"])] = since_timestamp.isoformat()

        async with httpx.AsyncClient(timeout=20.0) as client:
            response = await client.get(pull_url, headers=req_headers, params=params)
            response.raise_for_status()
            payload = response.json()

        items_list = self._extract_items(payload, config)
        tasks = [self.normalize_item(item, config) for item in items_list]
        return SyncBatchResult(items=tasks, raw_count=len(items_list))

    def _verify_secret(self, headers: dict[str, str], config: dict[str, Any] | None) -> bool:
        expected = str((config or {}).get("webhook_secret") or "").strip()
        if not expected:
            return True
        norm_headers = lower_headers(headers)
        header_name = str((config or {}).get("secret_header") or "x-webhook-secret").lower()
        provided = norm_headers.get(header_name) or norm_headers.get("x-webhook-secret") or ""
        if not provided:
            return False
        return hmac.compare_digest(provided, expected)

    def _extract_items(self, payload: Any, config: dict[str, Any] | None) -> list[dict[str, Any]]:
        items_path = (config or {}).get("items_path")
        target = extract_dot_path(payload, items_path) if items_path else payload
        if isinstance(target, list):
            return [entry for entry in target if isinstance(entry, dict)]
        if isinstance(target, dict):
            return [target]
        return []

    async def handle_webhook(
        self,
        payload: dict[str, Any],
        headers: dict[str, str],
        config: dict[str, Any] | None = None,
    ) -> WebhookResult:
        if not self._verify_secret(headers, config):
            return WebhookResult(accepted=False, message="Invalid webhook secret.")

        items_list = self._extract_items(payload, config)
        if not items_list:
            return WebhookResult(accepted=False, message="No mappable JSON object(s) found in payload.")
        tasks = [self.normalize_item(item, config) for item in items_list]
        return WebhookResult(accepted=True, tasks=tasks, message=f"Mapped {len(tasks)} task(s).")

    def normalize_item(
        self,
        raw_item: dict[str, Any],
        config: dict[str, Any] | None = None,
    ) -> UnifiedTaskSchema:
        cfg = config or {}
        mapping = cfg.get("field_mapping") if isinstance(cfg.get("field_mapping"), dict) else {}
        static_fields = cfg.get("static_fields") if isinstance(cfg.get("static_fields"), dict) else {}

        def field(name: str, fallback_keys: tuple[str, ...]) -> Any:
            if mapping.get(name):
                val = extract_dot_path(raw_item, str(mapping[name]))
                if val is not None:
                    return val
            for key in fallback_keys:
                if key in raw_item and raw_item[key] is not None:
                    return raw_item[key]
            return static_fields.get(name)

        source_name = str(cfg.get("source_name") or static_fields.get("source_platform") or self.provider)
        title = field("title", ("title", "name", "summary", "subject", "task")) or "Webhook item"
        description = field("description", ("description", "body", "details", "notes", "text")) or ""
        status_raw = field("status", ("status", "state", "stage"))
        priority_raw = field("priority", ("priority", "urgency", "severity"))
        assignee = field("assignee_name", ("assignee_name", "assignee", "owner", "author"))
        due_raw = field("due_date", ("due_date", "due", "deadline"))
        ext_id = field("external_id", ("external_id", "id", "key", "event_id"))

        return UnifiedTaskSchema(
            title=str(title),
            description=str(description),
            status=normalize_status(status_raw),
            priority=normalize_priority(priority_raw),
            assignee_name=str(assignee) if assignee is not None else None,
            due_date=parse_datetime(due_raw),
            source_platform=source_name,
            external_id=str(ext_id) if ext_id is not None else None,
            metadata_json={"raw": raw_item},
        )
