from __future__ import annotations

import base64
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


def _adf_to_text(node: Any) -> str:
    """Flatten Jira Atlassian Document Format (ADF) JSON into plain text."""
    if node is None:
        return ""
    if isinstance(node, str):
        return node
    if isinstance(node, list):
        return " ".join(_adf_to_text(child) for child in node).strip()
    if isinstance(node, dict):
        if node.get("type") == "text":
            return str(node.get("text") or "")
        return _adf_to_text(node.get("content"))
    return ""


class JiraConnector(BaseConnector):
    provider = "jira"
    display_name = "Jira"
    description = "Sync Jira Cloud or Server issues via REST API v3."
    supports_pull = True
    supports_webhook = True
    supports_file_upload = False
    required_config_fields = ("base_url", "email", "api_token")

    def _auth_headers(self, config: dict[str, Any]) -> tuple[str, dict[str, str]]:
        base_url = str(config.get("base_url") or "").strip().rstrip("/")
        email = str(config.get("email") or "").strip()
        api_token = str(config.get("api_token") or "").strip()
        if not (base_url and email and api_token):
            raise ValueError("Jira requires base_url, email, and api_token.")
        basic = base64.b64encode(f"{email}:{api_token}".encode("utf-8")).decode("ascii")
        headers = {
            "Authorization": f"Basic {basic}",
            "Accept": "application/json",
            "Content-Type": "application/json",
        }
        return base_url, headers

    async def test_connection(self, config: dict[str, Any]) -> ConnectionTestResult:
        try:
            base_url, headers = self._auth_headers(config)
            async with httpx.AsyncClient(timeout=15.0) as client:
                response = await client.get(f"{base_url}/rest/api/3/myself", headers=headers)
                response.raise_for_status()
                me = response.json()
            return ConnectionTestResult(
                ok=True,
                message=f"Connected to Jira as {me.get('displayName') or me.get('emailAddress')}.",
                details={"account_id": me.get("accountId")},
            )
        except Exception as exc:
            return ConnectionTestResult(ok=False, message=f"Jira connection failed: {exc}")

    async def pull_updates(
        self,
        config: dict[str, Any],
        since_timestamp: datetime | None = None,
    ) -> SyncBatchResult:
        base_url, headers = self._auth_headers(config)
        clauses: list[str] = []
        if config.get("jql"):
            clauses.append(f"({config['jql']})")
        elif config.get("project_key"):
            clauses.append(f'project = "{config["project_key"]}"')
        if since_timestamp:
            clauses.append(f'updated >= "{since_timestamp.strftime("%Y-%m-%d %H:%M")}"')
        jql = " AND ".join(clauses) if clauses else "order by updated DESC"

        fields = ["summary", "description", "status", "priority", "assignee", "duedate", "issuetype", "labels"]
        issues: list[dict[str, Any]] = []

        async with httpx.AsyncClient(timeout=20.0) as client:
            response = await client.post(
                f"{base_url}/rest/api/3/search/jql",
                headers=headers,
                json={"jql": jql, "fields": fields, "maxResults": 100},
            )
            if response.status_code == 404:
                # Fallback for Jira Server / older Cloud versions
                response = await client.get(
                    f"{base_url}/rest/api/3/search",
                    headers=headers,
                    params={"jql": jql, "fields": ",".join(fields), "maxResults": "100"},
                )
            response.raise_for_status()
            issues = response.json().get("issues") or []

        tasks = [self.normalize_item(issue, config) for issue in issues]
        return SyncBatchResult(items=tasks, raw_count=len(issues))

    async def handle_webhook(
        self,
        payload: dict[str, Any],
        headers: dict[str, str],
        config: dict[str, Any] | None = None,
    ) -> WebhookResult:
        issue = payload.get("issue")
        if not isinstance(issue, dict):
            return WebhookResult(accepted=False, message="No Jira issue object found in payload.")
        return WebhookResult(
            accepted=True,
            tasks=[self.normalize_item(issue, config)],
            metadata={"webhook_event": payload.get("webhookEvent")},
        )

    def normalize_item(
        self,
        raw_item: dict[str, Any],
        config: dict[str, Any] | None = None,
    ) -> UnifiedTaskSchema:
        fields = raw_item.get("fields") if isinstance(raw_item.get("fields"), dict) else raw_item
        status_obj = fields.get("status")
        status_name = status_obj.get("name") if isinstance(status_obj, dict) else status_obj

        priority_obj = fields.get("priority")
        priority_name = priority_obj.get("name") if isinstance(priority_obj, dict) else priority_obj

        assignee_obj = fields.get("assignee")
        assignee_name = None
        if isinstance(assignee_obj, dict):
            assignee_name = assignee_obj.get("displayName") or assignee_obj.get("emailAddress")

        base_url = str((config or {}).get("base_url") or "").rstrip("/")
        key = raw_item.get("key") or raw_item.get("id")
        return UnifiedTaskSchema(
            title=str(fields.get("summary") or f"Jira issue {key or ''}").strip(),
            description=_adf_to_text(fields.get("description")),
            status=normalize_status(status_name),
            priority=normalize_priority(priority_name),
            assignee_name=assignee_name,
            due_date=parse_datetime(fields.get("duedate")),
            source_platform=self.provider,
            external_id=str(key) if key else None,
            metadata_json={
                "issue_key": raw_item.get("key"),
                "issue_type": (fields.get("issuetype") or {}).get("name")
                if isinstance(fields.get("issuetype"), dict)
                else None,
                "labels": fields.get("labels") or [],
                "url": f"{base_url}/browse/{raw_item['key']}" if base_url and raw_item.get("key") else None,
            },
        )
