from __future__ import annotations

from datetime import datetime
from typing import Any, Literal
from uuid import UUID

from pydantic import BaseModel, Field

UserRole = Literal["super_admin", "admin", "member"]
OrgMemberRole = Literal["owner", "admin", "member"]
TaskStatus = Literal["todo", "in_progress", "review", "done", "blocked"]
TaskPriority = Literal["low", "medium", "high", "urgent"]
ConnectorStatus = Literal["active", "paused", "error", "disconnected"]
SyncStatus = Literal["running", "success", "partial", "failed"]


class OrganizationCreate(BaseModel):
    name: str = Field(min_length=2, max_length=120)
    slug: str | None = Field(default=None, max_length=64)


class OrganizationOut(BaseModel):
    id: UUID
    name: str
    slug: str
    owner_id: UUID | None = None
    plan_tier: str = "free"
    created_at: datetime
    updated_at: datetime


class ProjectCreate(BaseModel):
    org_id: UUID
    name: str = Field(min_length=1, max_length=140)
    description: str = ""
    color: str = "#52525b"


class ProjectUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=140)
    description: str | None = None
    status: Literal["active", "archived"] | None = None
    color: str | None = None


class ProjectOut(BaseModel):
    id: UUID
    org_id: UUID
    name: str
    description: str
    status: str
    color: str
    created_by: UUID | None = None
    created_at: datetime
    updated_at: datetime


class TaskCreate(BaseModel):
    org_id: UUID
    project_id: UUID
    title: str = Field(min_length=1, max_length=240)
    description: str = ""
    status: TaskStatus = "todo"
    priority: TaskPriority = "medium"
    assignee_name: str | None = None
    due_date: datetime | None = None
    source_platform: str = "manual"
    external_id: str | None = None
    metadata_json: dict[str, Any] = Field(default_factory=dict)


class TaskUpdate(BaseModel):
    title: str | None = Field(default=None, min_length=1, max_length=240)
    description: str | None = None
    status: TaskStatus | None = None
    priority: TaskPriority | None = None
    assignee_name: str | None = None
    due_date: datetime | None = None
    metadata_json: dict[str, Any] | None = None


class TaskOut(BaseModel):
    id: UUID
    org_id: UUID
    project_id: UUID
    title: str
    description: str
    status: TaskStatus
    priority: TaskPriority
    assignee_name: str | None = None
    due_date: datetime | None = None
    source_platform: str
    external_id: str | None = None
    metadata_json: dict[str, Any]
    created_by: UUID | None = None
    created_at: datetime
    updated_at: datetime


class ConnectorCreate(BaseModel):
    org_id: UUID
    provider: str = Field(min_length=2, max_length=60)
    status: ConnectorStatus = "paused"
    config: dict[str, Any] = Field(default_factory=dict)
    sync_interval_sec: int = Field(default=900, ge=60, le=86400)


class ConnectorUpdate(BaseModel):
    status: ConnectorStatus | None = None
    config: dict[str, Any] | None = None
    sync_interval_sec: int | None = Field(default=None, ge=60, le=86400)


class ConnectorTestRequest(BaseModel):
    provider: str = Field(min_length=2, max_length=60)
    config: dict[str, Any] = Field(default_factory=dict)


class ConnectorSyncRequest(BaseModel):
    project_id: UUID | None = None


class ConnectorOut(BaseModel):
    id: UUID
    org_id: UUID
    user_id: UUID | None = None
    provider: str
    status: ConnectorStatus
    has_config: bool = False
    sync_interval_sec: int
    last_synced_at: datetime | None = None
    last_error: str | None = None
    created_at: datetime
    updated_at: datetime


class ConnectorProviderOut(BaseModel):
    provider: str
    display_name: str
    description: str
    supports_pull: bool
    supports_webhook: bool
    supports_file_upload: bool
    required_config_fields: list[str]


class WebhookPreviewRequest(BaseModel):
    payload: dict[str, Any]
    headers: dict[str, str] = Field(default_factory=dict)
    config: dict[str, Any] = Field(default_factory=dict)


class SyncLogOut(BaseModel):
    id: UUID
    connector_id: UUID
    org_id: UUID
    status: SyncStatus
    items_synced: int
    error_message: str | None = None
    created_at: datetime


class AppSettingsUpdate(BaseModel):
    feature_flags: dict[str, Any] | None = None
    enabled_connectors: list[str] | None = None
    active_ai_provider: str | None = None
    active_ai_model: str | None = None
    connector_defaults: dict[str, Any] | None = None
    latest_desktop_version: str | None = None
    download_url: str | None = None
    maintenance_mode: bool | None = None


class AppSettingsOut(BaseModel):
    id: int
    feature_flags: dict[str, Any]
    enabled_connectors: list[str]
    active_ai_provider: str
    active_ai_model: str = ""
    connector_defaults: dict[str, Any] = Field(default_factory=dict)
    latest_desktop_version: str
    download_url: str
    maintenance_mode: bool
    updated_at: datetime


class AdminUserUpdate(BaseModel):
    role: UserRole | None = None
    status: Literal["active", "suspended"] | None = None


class AdminUserOut(BaseModel):
    id: UUID
    full_name: str
    email: str
    role: UserRole
    status: str = "active"
    preferred_lang: str = "en"
    workspace_count: int = 0
    created_at: datetime
    updated_at: datetime
