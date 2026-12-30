from __future__ import annotations

import asyncio
import xmlrpc.client
from datetime import datetime
from typing import Any

from urllib.parse import urlsplit

import httpx

from connectors.base import (
    BaseConnector,
    ConnectionTestResult,
    SyncBatchResult,
    UnifiedTaskSchema,
    WebhookResult,
    normalize_status,
    parse_datetime,
    strip_html,
)

# Odoo project.task priority strings: "0"=low/normal, "1"=high, "2"=urgent, "3"=urgent
_ODOO_PRIORITY_MAP: dict[str, str] = {
    "0": "medium",
    "1": "high",
    "2": "urgent",
    "3": "urgent",
}

_TASK_FIELDS = [
    "id",
    "name",
    "description",
    "stage_id",
    "priority",
    "user_ids",
    "date_deadline",
    "write_date",
    "project_id",
    "kanban_state",
]


def _extract_m2o_name(value: Any) -> str | None:
    if isinstance(value, (list, tuple)) and len(value) >= 2:
        return str(value[1])
    if isinstance(value, str) and value.strip():
        return value.strip()
    return None


def normalize_odoo_url(raw_url: str) -> str:
    """Normalize ANY pasted Odoo browser URL to its RPC base origin.

    Examples:
        "https://e.aait.sa/odoo/action-192" -> "https://e.aait.sa"
        "e.aait.sa/web#cids=1&menu_id=12"   -> "https://e.aait.sa"
        "http://localhost:8069/odoo/"       -> "http://localhost:8069"
    """
    cleaned = str(raw_url or "").strip()
    if not cleaned:
        return ""
    if not cleaned.startswith(("http://", "https://")):
        cleaned = f"https://{cleaned}"
    parts = urlsplit(cleaned)
    if not parts.netloc:
        return cleaned.rstrip("/")
    return f"{parts.scheme}://{parts.netloc}"


async def detect_odoo_databases(raw_url: str) -> list[str]:
    """Attempt to discover available Odoo database names from the server."""
    base_url = normalize_odoo_url(raw_url)
    if not base_url:
        return []
    async with httpx.AsyncClient(timeout=12.0) as client:
        # Try standard JSON-RPC db.list first
        try:
            r = await client.post(
                f"{base_url}/jsonrpc",
                json={"jsonrpc": "2.0", "method": "call", "params": {"service": "db", "method": "list", "args": []}, "id": 1},
            )
            if r.status_code == 200:
                res = r.json().get("result")
                if isinstance(res, list) and res:
                    return [str(x) for x in res]
        except Exception:
            pass
        # Fallback: /web/database/list
        try:
            r = await client.post(f"{base_url}/web/database/list", json={"jsonrpc": "2.0", "method": "call", "params": {}})
            if r.status_code == 200:
                res = r.json().get("result")
                if isinstance(res, list) and res:
                    return [str(x) for x in res]
        except Exception:
            pass
    return []


def _build_credentials(config: dict[str, Any], *, require_db: bool = True) -> tuple[str, str, str, str, str]:
    url = normalize_odoo_url(str(config.get("url") or ""))
    db = str(config.get("db") or "").strip()
    email = str(config.get("email") or config.get("username") or "").strip()
    secret = str(config.get("api_key") or config.get("password") or "").strip()
    protocol = str(config.get("protocol") or "jsonrpc").strip().lower()
    if protocol not in ("jsonrpc", "xmlrpc"):
        protocol = "jsonrpc"
    if not (url and email and secret):
        raise ValueError("Odoo requires URL, email, and password (or API key).")
    if require_db and not db:
        raise ValueError("Odoo database name could not be auto-detected from this server.")
    return url, db, email, secret, protocol


class OdooConnector(BaseConnector):
    provider = "odoo"
    display_name = "Odoo (project.task)"
    description = "Ingest Odoo project.task records via JSON-RPC or XML-RPC."
    supports_pull = True
    supports_webhook = True
    supports_file_upload = False
    required_config_fields = ("url", "email", "api_key")

    async def _jsonrpc_call(self, url: str, service: str, method: str, args: list[Any]) -> Any:
        payload = {
            "jsonrpc": "2.0",
            "method": "call",
            "params": {"service": service, "method": method, "args": args},
            "id": 1,
        }
        async with httpx.AsyncClient(timeout=20.0) as client:
            response = await client.post(f"{url}/jsonrpc", json=payload)
            response.raise_for_status()
            body = response.json()
        if body.get("error"):
            err_msg = body["error"].get("data", {}).get("message") or body["error"].get("message")
            raise RuntimeError(f"Odoo JSON-RPC error: {err_msg}")
        return body.get("result")

    def _xmlrpc_authenticate_and_read(
        self,
        url: str,
        db: str,
        email: str,
        secret: str,
        domain: list[Any] | None = None,
        limit: int = 100,
    ) -> tuple[int | None, list[dict[str, Any]]]:
        common = xmlrpc.client.ServerProxy(f"{url}/xmlrpc/2/common", allow_none=True)
        uid = common.authenticate(db, email, secret, {})
        if not uid:
            return None, []
        if domain is None:
            return int(uid), []
        models = xmlrpc.client.ServerProxy(f"{url}/xmlrpc/2/object", allow_none=True)
        records = models.execute_kw(
            db,
            uid,
            secret,
            "project.task",
            "search_read",
            [domain],
            {"fields": _TASK_FIELDS, "limit": limit, "order": "write_date desc"},
        )
        return int(uid), list(records) if isinstance(records, list) else []

    async def _resolve_db(self, url: str, db: str) -> str:
        """Use provided DB name, or auto-detect from official Odoo db.list when blank."""
        if db:
            return db
        found = await detect_odoo_databases(url)
        if found:
            return found[0]
        raise ValueError(
            "This Odoo server hides its database list for security. "
            "Add the exact Database name under Advanced options, or use Direct CSV Import (no DB name or API key needed)."
        )

    async def test_connection(self, config: dict[str, Any]) -> ConnectionTestResult:
        try:
            url, db, email, secret, protocol = _build_credentials(config, require_db=False)
            db = await self._resolve_db(url, db)
            if protocol == "xmlrpc":
                uid, _ = await asyncio.to_thread(self._xmlrpc_authenticate_and_read, url, db, email, secret, None)
            else:
                uid = await self._jsonrpc_call(url, "common", "authenticate", [db, email, secret, {}])
            if not uid:
                return ConnectionTestResult(
                    ok=False,
                    message=(
                        f"Odoo rejected login for '{email}' on database '{db}'. "
                        "Check your email/password (or API Key) and DB name under Advanced options."
                    ),
                )
            return ConnectionTestResult(
                ok=True,
                message=f"Connected to Odoo ({db}) at {url} via {protocol.upper()}.",
                details={"uid": uid, "protocol": protocol, "normalized_url": url, "db": db},
            )
        except Exception as exc:
            return ConnectionTestResult(ok=False, message=f"Odoo connection failed: {exc}")

    async def pull_updates(
        self,
        config: dict[str, Any],
        since_timestamp: datetime | None = None,
    ) -> SyncBatchResult:
        url, db, email, secret, protocol = _build_credentials(config, require_db=False)
        db = await self._resolve_db(url, db)
        domain: list[Any] = []
        if config.get("project_id"):
            domain.append(["project_id", "=", int(config["project_id"])])
        if since_timestamp:
            domain.append(["write_date", ">", since_timestamp.strftime("%Y-%m-%d %H:%M:%S")])

        limit = int(config.get("limit") or 100)
        if protocol == "xmlrpc":
            uid, records = await asyncio.to_thread(
                self._xmlrpc_authenticate_and_read, url, db, email, secret, domain, limit
            )
            if not uid:
                raise RuntimeError("Odoo XML-RPC authentication failed.")
        else:
            uid = await self._jsonrpc_call(url, "common", "authenticate", [db, email, secret, {}])
            if not uid:
                raise RuntimeError("Odoo JSON-RPC authentication failed.")
            records = await self._jsonrpc_call(
                url,
                "object",
                "execute_kw",
                [
                    db,
                    uid,
                    secret,
                    "project.task",
                    "search_read",
                    [domain],
                    {"fields": _TASK_FIELDS, "limit": limit, "order": "write_date desc"},
                ],
            )
            records = list(records) if isinstance(records, list) else []

        tasks = [self.normalize_item(record, config) for record in records]
        return SyncBatchResult(items=tasks, raw_count=len(records))

    async def handle_webhook(
        self,
        payload: dict[str, Any],
        headers: dict[str, str],
        config: dict[str, Any] | None = None,
    ) -> WebhookResult:
        record = payload.get("record") if isinstance(payload.get("record"), dict) else payload
        if not isinstance(record, dict) or not (record.get("name") or record.get("id")):
            return WebhookResult(accepted=False, message="No Odoo project.task payload found.")
        return WebhookResult(accepted=True, tasks=[self.normalize_item(record, config)])

    def normalize_item(
        self,
        raw_item: dict[str, Any],
        config: dict[str, Any] | None = None,
    ) -> UnifiedTaskSchema:
        stage_name = _extract_m2o_name(raw_item.get("stage_id")) or raw_item.get("stage")
        kanban_state = str(raw_item.get("kanban_state") or "").lower()
        status = "blocked" if kanban_state == "blocked" else normalize_status(stage_name)

        priority_key = str(raw_item.get("priority") or "0")
        priority = _ODOO_PRIORITY_MAP.get(priority_key, "medium")

        assignee = _extract_m2o_name(raw_item.get("user_id"))
        if not assignee and isinstance(raw_item.get("user_ids"), list) and raw_item["user_ids"]:
            assignee = f"odoo_user:{raw_item['user_ids'][0]}"

        description_raw = raw_item.get("description")
        description = strip_html(str(description_raw)) if description_raw and description_raw is not False else ""

        due_raw = raw_item.get("date_deadline")
        due_date = parse_datetime(due_raw if due_raw is not False else None)

        return UnifiedTaskSchema(
            title=str(raw_item.get("name") or f"Odoo task #{raw_item.get('id')}"),
            description=description,
            status=status,
            priority=priority,  # type: ignore[arg-type]
            assignee_name=assignee,
            due_date=due_date,
            source_platform=self.provider,
            external_id=str(raw_item.get("id") or "") or None,
            metadata_json={
                "odoo_project": _extract_m2o_name(raw_item.get("project_id")),
                "stage": stage_name,
                "write_date": raw_item.get("write_date") if raw_item.get("write_date") is not False else None,
            },
        )
