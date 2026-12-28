from __future__ import annotations

import html
import re
from abc import ABC, abstractmethod
from datetime import datetime, timezone
from typing import Any, Literal

from pydantic import BaseModel, Field, field_validator

TaskStatus = Literal["todo", "in_progress", "review", "done", "blocked"]
TaskPriority = Literal["low", "medium", "high", "urgent"]

_HTML_TAG_RE = re.compile(r"<[^>]+>")
_WHITESPACE_RE = re.compile(r"\s+")


class UnifiedTaskSchema(BaseModel):
    """Normalized task model mapped directly to Supabase public.tasks."""

    title: str = Field(min_length=1, max_length=240)
    description: str = ""
    status: TaskStatus = "todo"
    priority: TaskPriority = "medium"
    assignee_name: str | None = None
    due_date: datetime | None = None
    source_platform: str = Field(min_length=1, max_length=60)
    external_id: str | None = Field(default=None, max_length=255)
    metadata_json: dict[str, Any] = Field(default_factory=dict)

    @field_validator("title", mode="before")
    @classmethod
    def _clean_title(cls, value: Any) -> str:
        text = strip_html(str(value or "")).strip()
        if not text:
            return "Untitled task"
        return text[:240]

    @field_validator("description", mode="before")
    @classmethod
    def _clean_description(cls, value: Any) -> str:
        if value is None:
            return ""
        return strip_html(str(value)).strip()[:10000]

    @field_validator("assignee_name", mode="before")
    @classmethod
    def _clean_assignee(cls, value: Any) -> str | None:
        if value is None:
            return None
        cleaned = str(value).strip()
        return cleaned[:160] if cleaned else None

    @field_validator("external_id", mode="before")
    @classmethod
    def _clean_external_id(cls, value: Any) -> str | None:
        if value is None:
            return None
        cleaned = str(value).strip()
        return cleaned[:255] if cleaned else None

    def to_supabase_row(
        self,
        *,
        org_id: str,
        project_id: str,
        created_by: str | None = None,
    ) -> dict[str, Any]:
        row: dict[str, Any] = {
            "org_id": org_id,
            "project_id": project_id,
            "title": self.title,
            "description": self.description,
            "status": self.status,
            "priority": self.priority,
            "assignee_name": self.assignee_name,
            "due_date": self.due_date.isoformat() if self.due_date else None,
            "source_platform": self.source_platform,
            "external_id": self.external_id,
            "metadata_json": self.metadata_json,
        }
        if created_by:
            row["created_by"] = created_by
        return row


class ConnectionTestResult(BaseModel):
    ok: bool
    message: str
    details: dict[str, Any] = Field(default_factory=dict)


class SyncBatchResult(BaseModel):
    items: list[UnifiedTaskSchema] = Field(default_factory=list)
    cursor: str | None = None
    raw_count: int = 0
    warnings: list[str] = Field(default_factory=list)


class WebhookResult(BaseModel):
    accepted: bool = True
    tasks: list[UnifiedTaskSchema] = Field(default_factory=list)
    message: str = "ok"
    challenge_response: dict[str, Any] | None = None
    metadata: dict[str, Any] = Field(default_factory=dict)


class BaseConnector(ABC):
    """Abstract contract implemented by every pmfetoai connector."""

    provider: str = ""
    display_name: str = ""
    description: str = ""
    supports_pull: bool = True
    supports_webhook: bool = False
    supports_file_upload: bool = False
    required_config_fields: tuple[str, ...] = ()

    @abstractmethod
    async def test_connection(self, config: dict[str, Any]) -> ConnectionTestResult:
        """Verify credentials / endpoint reachability for the given connector config."""

    @abstractmethod
    async def pull_updates(
        self,
        config: dict[str, Any],
        since_timestamp: datetime | None = None,
    ) -> SyncBatchResult:
        """Pull new or updated items since `since_timestamp` and return normalized tasks."""

    @abstractmethod
    async def handle_webhook(
        self,
        payload: dict[str, Any],
        headers: dict[str, str],
        config: dict[str, Any] | None = None,
    ) -> WebhookResult:
        """Validate and process an incoming webhook event into normalized tasks."""

    @abstractmethod
    def normalize_item(
        self,
        raw_item: dict[str, Any],
        config: dict[str, Any] | None = None,
    ) -> UnifiedTaskSchema:
        """Convert a provider-specific item dictionary into a UnifiedTaskSchema."""

    def metadata(self) -> dict[str, Any]:
        return {
            "provider": self.provider,
            "display_name": self.display_name,
            "description": self.description,
            "supports_pull": self.supports_pull,
            "supports_webhook": self.supports_webhook,
            "supports_file_upload": self.supports_file_upload,
            "required_config_fields": list(self.required_config_fields),
        }


# ---------------------------------------------------------------------------
# Shared normalization helpers
# ---------------------------------------------------------------------------

def strip_html(value: str) -> str:
    if "<" not in value and "&" not in value:
        return value
    text = _HTML_TAG_RE.sub(" ", value)
    text = html.unescape(text)
    return _WHITESPACE_RE.sub(" ", text).strip()


def normalize_status(value: Any) -> TaskStatus:
    """Map arbitrary English/Arabic status labels into UnifiedTaskSchema.status."""
    if value is None:
        return "todo"
    raw = str(value).strip().lower()
    if not raw:
        return "todo"

    if any(k in raw for k in ("done", "complete", "closed", "resolved", "finish", "مكتمل", "منجز", "مغلق")):
        return "done"
    if any(k in raw for k in ("block", "stuck", "hold", "cancel", "متوقف", "محظور", "معلق")):
        return "blocked"
    if any(k in raw for k in ("review", "qa", "test", "verify", "approval", "مراجع", "اختبار")):
        return "review"
    if any(
        k in raw
        for k in ("progress", "doing", "active", "working", "started", "open", "قيد التنفيذ", "جار")
    ):
        return "in_progress"
    return "todo"


def normalize_priority(value: Any) -> TaskPriority:
    """Map text or numeric priority values into UnifiedTaskSchema.priority."""
    if value is None:
        return "medium"
    raw = str(value).strip().lower()
    if not raw:
        return "medium"

    if any(k in raw for k in ("urgent", "critical", "blocker", "highest", "p0", "p1", "عاجل", "حرج")):
        return "urgent"
    if any(k in raw for k in ("high", "important", "major", "p2", "عال", "مرتفع", "مهم")):
        return "high"
    if any(k in raw for k in ("low", "minor", "trivial", "lowest", "p4", "منخفض")):
        return "low"
    return "medium"


def parse_datetime(value: Any) -> datetime | None:
    """Parse ISO strings, YYYY-MM-DD dates, or Unix epoch (seconds/ms) into UTC datetime."""
    if value is None or value == "" or isinstance(value, bool):
        return None
    if isinstance(value, datetime):
        return value if value.tzinfo else value.replace(tzinfo=timezone.utc)
    if isinstance(value, (int, float)):
        ts = float(value)
        if ts <= 0:
            return None
        # Convert epoch milliseconds to seconds
        if ts > 1_000_000_000_000:
            ts /= 1000.0
        try:
            return datetime.fromtimestamp(ts, tz=timezone.utc)
        except (OSError, OverflowError, ValueError):
            return None

    text = str(value).strip()
    if not text:
        return None

    # Numeric timestamp passed as string
    if text.isdigit():
        return parse_datetime(int(text))

    # ISO-8601 (handling trailing Z and space separators like Odoo)
    normalized = text.replace("Z", "+00:00")
    if " " in normalized and "T" not in normalized and len(normalized) >= 19:
        normalized = normalized.replace(" ", "T", 1)
    try:
        parsed = datetime.fromisoformat(normalized)
        return parsed if parsed.tzinfo else parsed.replace(tzinfo=timezone.utc)
    except ValueError:
        pass

    for fmt in ("%Y-%m-%d", "%d/%m/%Y", "%m/%d/%Y", "%Y/%m/%d", "%Y-%m-%d %H:%M"):
        try:
            return datetime.strptime(text, fmt).replace(tzinfo=timezone.utc)
        except ValueError:
            continue
    return None


def extract_dot_path(data: Any, path: str | None) -> Any:
    """Safely traverse nested dicts/lists using dot-notation (e.g., 'data.items.0.title')."""
    if not path:
        return None
    current: Any = data
    for segment in path.split("."):
        if current is None:
            return None
        if isinstance(current, dict):
            current = current.get(segment)
        elif isinstance(current, list):
            if segment.isdigit():
                idx = int(segment)
                current = current[idx] if 0 <= idx < len(current) else None
            else:
                return None
        else:
            return None
    return current


def lower_headers(headers: dict[str, str] | None) -> dict[str, str]:
    if not headers:
        return {}
    return {k.lower(): v for k, v in headers.items()}
