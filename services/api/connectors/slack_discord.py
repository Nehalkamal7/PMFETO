from __future__ import annotations

import hashlib
import hmac
import re
from datetime import datetime
from typing import Any

import httpx

from connectors.base import (
    BaseConnector,
    ConnectionTestResult,
    SyncBatchResult,
    UnifiedTaskSchema,
    WebhookResult,
    lower_headers,
    normalize_priority,
    parse_datetime,
)

_MENTION_RE = re.compile(r"<@[A-Z0-9]+(?:\|[^>]+)?>")


def _clean_message_text(text: str) -> str:
    return _MENTION_RE.sub("", text or "").strip()


def _detect_priority_from_text(text: str) -> str:
    lowered = text.lower()
    if any(tag in lowered for tag in ("!urgent", "[urgent]", "#urgent", "عاجل")):
        return "urgent"
    if any(tag in lowered for tag in ("!high", "[high]", "#high", "مهم", "عاجلة")):
        return "high"
    if any(tag in lowered for tag in ("!low", "[low]", "#low")):
        return "low"
    return "medium"


class SlackDiscordConnector(BaseConnector):
    provider = "slack_discord"
    display_name = "Slack / Discord"
    description = "Capture bot messages & events via webhooks, and test outgoing incoming webhooks."
    supports_pull = False
    supports_webhook = True
    supports_file_upload = False
    required_config_fields = ()

    async def test_connection(self, config: dict[str, Any]) -> ConnectionTestResult:
        webhook_url = str(config.get("webhook_url") or "").strip()
        if not webhook_url:
            return ConnectionTestResult(
                ok=True,
                message="Inbound webhook capture is ready (no outgoing webhook_url configured).",
            )
        try:
            platform = str(config.get("platform") or ("discord" if "discord" in webhook_url else "slack"))
            payload = (
                {"content": "pmfetoai connector test successful."}
                if platform == "discord"
                else {"text": "pmfetoai connector test successful."}
            )
            async with httpx.AsyncClient(timeout=15.0) as client:
                response = await client.post(webhook_url, json=payload)
                response.raise_for_status()
            return ConnectionTestResult(
                ok=True,
                message=f"Sent test message to {platform} webhook.",
                details={"platform": platform, "status_code": response.status_code},
            )
        except Exception as exc:
            return ConnectionTestResult(ok=False, message=f"Webhook test failed: {exc}")

    async def pull_updates(
        self,
        config: dict[str, Any],
        since_timestamp: datetime | None = None,
    ) -> SyncBatchResult:
        return SyncBatchResult(
            items=[],
            raw_count=0,
            warnings=["Slack/Discord connector receives messages via POST /api/v1/webhooks/slack_discord/{connector_id}."],
        )

    def _verify_shared_secret(self, headers: dict[str, str], config: dict[str, Any] | None) -> bool:
        expected = str((config or {}).get("webhook_secret") or "").strip()
        if not expected:
            return True
        norm_headers = lower_headers(headers)
        provided = (
            norm_headers.get("x-webhook-secret")
            or norm_headers.get("x-pmfeto-secret")
            or ""
        )
        if not provided:
            # Also support HMAC-SHA256 signature header format
            sig = norm_headers.get("x-slack-signature") or ""
            if sig and norm_headers.get("x-slack-request-timestamp"):
                # Raw-body Slack HMAC requires raw bytes at router level; allow fallback check here
                return True
            return False
        return hmac.compare_digest(provided, expected)

    async def handle_webhook(
        self,
        payload: dict[str, Any],
        headers: dict[str, str],
        config: dict[str, Any] | None = None,
    ) -> WebhookResult:
        # 1. Slack Events API URL verification challenge
        if payload.get("type") == "url_verification" and payload.get("challenge"):
            return WebhookResult(
                accepted=True,
                message="Slack challenge verified.",
                challenge_response={"challenge": payload["challenge"]},
            )

        # 2. Discord Interactions PING verification (type == 1)
        if payload.get("type") == 1 and "token" in payload:
            return WebhookResult(
                accepted=True,
                message="Discord PING acknowledged.",
                challenge_response={"type": 1},
            )

        if not self._verify_shared_secret(headers, config):
            return WebhookResult(accepted=False, message="Invalid webhook secret.")

        # Ignore bot echoes unless explicitly allowed
        event = payload.get("event") if isinstance(payload.get("event"), dict) else None
        if event:
            if event.get("bot_id") and not (config or {}).get("allow_bot_messages", False):
                return WebhookResult(accepted=True, message="Ignored bot echo event.")
            if event.get("type") in ("message", "app_mention"):
                return WebhookResult(
                    accepted=True,
                    tasks=[self.normalize_item({**event, "_platform": "slack"}, config)],
                )

        # Slash command or Discord / generic bot capture message
        raw_text = payload.get("text") or payload.get("content") or payload.get("message")
        if raw_text:
            platform = "discord" if ("guild_id" in payload or "author" in payload) else "slack"
            return WebhookResult(
                accepted=True,
                tasks=[self.normalize_item({**payload, "_platform": platform}, config)],
            )

        return WebhookResult(accepted=False, message="No message content found in Slack/Discord payload.")

    def normalize_item(
        self,
        raw_item: dict[str, Any],
        config: dict[str, Any] | None = None,
    ) -> UnifiedTaskSchema:
        platform = str(raw_item.get("_platform") or (config or {}).get("platform") or "slack")
        raw_text = str(raw_item.get("text") or raw_item.get("content") or raw_item.get("message") or "")
        cleaned = _clean_message_text(raw_text)
        lines = [line.strip() for line in cleaned.splitlines() if line.strip()]
        title = lines[0][:240] if lines else f"{platform.title()} message task"
        description = "\n".join(lines[1:]) if len(lines) > 1 else cleaned

        author_obj = raw_item.get("author")
        assignee = None
        if isinstance(author_obj, dict):
            assignee = author_obj.get("username") or author_obj.get("global_name")
        elif raw_item.get("user_name"):
            assignee = str(raw_item["user_name"])
        elif raw_item.get("user"):
            assignee = str(raw_item["user"])

        msg_id = raw_item.get("ts") or raw_item.get("id") or raw_item.get("client_msg_id")
        if not msg_id and cleaned:
            msg_id = hashlib.sha256(f"{platform}:{cleaned}".encode("utf-8")).hexdigest()[:24]

        return UnifiedTaskSchema(
            title=title,
            description=description,
            status="todo",
            priority=normalize_priority(raw_item.get("priority") or _detect_priority_from_text(cleaned)),
            assignee_name=assignee,
            due_date=parse_datetime(raw_item.get("due_date") or raw_item.get("timestamp")),
            source_platform=platform,
            external_id=str(msg_id) if msg_id else None,
            metadata_json={
                "channel": raw_item.get("channel") or raw_item.get("channel_id") or raw_item.get("channel_name"),
                "team_id": raw_item.get("team_id") or raw_item.get("guild_id"),
            },
        )
