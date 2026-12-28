from __future__ import annotations

import hashlib
import hmac
from datetime import datetime
from typing import Any

from connectors.base import (
    BaseConnector,
    ConnectionTestResult,
    SyncBatchResult,
    UnifiedTaskSchema,
    WebhookResult,
    lower_headers,
    normalize_priority,
    normalize_status,
    parse_datetime,
)


class WhatsAppBridgeConnector(BaseConnector):
    """
    Free-tier WhatsApp ingestion bridge.
    Receives summarized messages or extracted action items from a browser extension
    or self-hosted external bot — requires NO paid WhatsApp Cloud API.
    """

    provider = "whatsapp_bridge"
    display_name = "WhatsApp Bridge"
    description = (
        "Receive summarized WhatsApp messages or action items from a browser extension "
        "or external bot without paying for WhatsApp Cloud API."
    )
    supports_pull = False
    supports_webhook = True
    supports_file_upload = False
    required_config_fields = ()

    async def test_connection(self, config: dict[str, Any]) -> ConnectionTestResult:
        has_secret = bool(str(config.get("webhook_secret") or "").strip())
        return ConnectionTestResult(
            ok=True,
            message="WhatsApp Bridge webhook endpoint is ready.",
            details={"secret_configured": has_secret},
        )

    async def pull_updates(
        self,
        config: dict[str, Any],
        since_timestamp: datetime | None = None,
    ) -> SyncBatchResult:
        return SyncBatchResult(
            items=[],
            raw_count=0,
            warnings=[
                "WhatsApp Bridge is push-only. Send payloads to POST /api/v1/webhooks/whatsapp_bridge/{connector_id}."
            ],
        )

    def _verify_secret(self, headers: dict[str, str], config: dict[str, Any] | None) -> bool:
        expected = str((config or {}).get("webhook_secret") or "").strip()
        if not expected:
            return True
        norm_headers = lower_headers(headers)
        provided = (
            norm_headers.get("x-bridge-secret")
            or norm_headers.get("x-webhook-secret")
            or norm_headers.get("authorization", "").removeprefix("Bearer ").strip()
        )
        if not provided:
            return False
        return hmac.compare_digest(provided, expected)

    async def handle_webhook(
        self,
        payload: dict[str, Any],
        headers: dict[str, str],
        config: dict[str, Any] | None = None,
    ) -> WebhookResult:
        if not self._verify_secret(headers, config):
            return WebhookResult(accepted=False, message="Invalid bridge secret.")

        tasks: list[UnifiedTaskSchema] = []

        # Batch of messages from an extension/bot digest
        messages = payload.get("messages")
        if isinstance(messages, list):
            for msg in messages:
                if isinstance(msg, dict):
                    tasks.append(self.normalize_item(msg, config))
        elif isinstance(payload.get("action_items"), list) and payload["action_items"]:
            # Summarized message containing multiple extracted action items
            chat_name = str(payload.get("chat_name") or payload.get("group") or "WhatsApp")
            sender = payload.get("sender") or payload.get("from")
            base_id = str(payload.get("message_id") or "")
            for idx, item in enumerate(payload["action_items"]):
                if isinstance(item, str) and item.strip():
                    item_dict: dict[str, Any] = {
                        "summary": item.strip(),
                        "text": payload.get("summary") or payload.get("text") or "",
                        "chat_name": chat_name,
                        "sender": sender,
                        "message_id": f"{base_id}:{idx}" if base_id else None,
                        "timestamp": payload.get("timestamp"),
                    }
                    tasks.append(self.normalize_item(item_dict, config))
                elif isinstance(item, dict):
                    merged = {
                        "chat_name": chat_name,
                        "sender": sender,
                        "timestamp": payload.get("timestamp"),
                        **item,
                    }
                    tasks.append(self.normalize_item(merged, config))
        else:
            tasks.append(self.normalize_item(payload, config))

        return WebhookResult(
            accepted=len(tasks) > 0,
            tasks=tasks,
            message=f"Captured {len(tasks)} task(s) from WhatsApp Bridge.",
        )

    def normalize_item(
        self,
        raw_item: dict[str, Any],
        config: dict[str, Any] | None = None,
    ) -> UnifiedTaskSchema:
        chat_name = str(raw_item.get("chat_name") or raw_item.get("group") or "").strip()
        sender = str(raw_item.get("sender") or raw_item.get("from") or raw_item.get("author") or "").strip()
        summary = str(raw_item.get("title") or raw_item.get("summary") or "").strip()
        body = str(raw_item.get("text") or raw_item.get("message") or raw_item.get("description") or "").strip()

        title = summary or (body.splitlines()[0][:240] if body else f"WhatsApp message ({chat_name or 'chat'})")
        if chat_name and not title.startswith(f"[{chat_name}]") and (config or {}).get("prefix_chat_name", False):
            title = f"[{chat_name}] {title}"[:240]

        ext_id = raw_item.get("message_id") or raw_item.get("external_id") or raw_item.get("id")
        if not ext_id:
            digest_src = f"{chat_name}:{sender}:{title}:{raw_item.get('timestamp') or ''}"
            ext_id = hashlib.sha256(digest_src.encode("utf-8")).hexdigest()[:24]

        return UnifiedTaskSchema(
            title=title,
            description=body if body != title else "",
            status=normalize_status(raw_item.get("status") or "todo"),
            priority=normalize_priority(raw_item.get("priority") or "medium"),
            assignee_name=str(raw_item.get("assignee_name") or sender or "") or None,
            due_date=parse_datetime(raw_item.get("due_date")),
            source_platform=self.provider,
            external_id=str(ext_id),
            metadata_json={
                "chat_name": chat_name or None,
                "sender": sender or None,
                "received_at": raw_item.get("timestamp"),
                "bridge_client": raw_item.get("client") or "external_bridge",
            },
        )
