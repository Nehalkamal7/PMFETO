from __future__ import annotations

from datetime import date, datetime, timezone
from typing import Any, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel, Field

from app.core.config import Settings, get_settings
from app.core.security import (
    AuthenticatedUser,
    decrypt_connector_config,
    encrypt_connector_config,
    get_current_user,
)
from app.core.supabase import SupabaseRestClient
from app.services.briefing import (
    build_briefing_prompt,
    build_coverage_note,
    build_quick_draft,
    compute_active_threads,
    compute_day_window_utc,
    compute_key_last4,
    generate_gemini_briefing,
    get_zoneinfo,
    validate_gemini_key,
)

router = APIRouter(prefix="/api/briefing", tags=["briefing"])


class BriefingSettingsUpdate(BaseModel):
    org_id: UUID
    is_enabled: bool | None = None
    ai_provider: Literal["gemini_studio", "groq", "ollama"] | None = None
    model_name: str | None = None
    api_key: str | None = None
    remove_api_key: bool = False
    timezone: str | None = None
    work_days: list[int] | None = None
    work_start_time: str | None = None
    work_end_time: str | None = None
    reply_sla_minutes: int | None = Field(default=None, ge=5, le=1440)


class TestKeyRequest(BaseModel):
    org_id: UUID
    api_key: str | None = None
    model_name: str = "gemini-2.5-flash"


class BriefingGenerateRequest(BaseModel):
    org_id: UUID
    report_date: date | None = None
    lang: Literal["en", "ar"] = "en"


class BriefingEditRequest(BaseModel):
    org_id: UUID
    edited_text: str


def _sanitize_settings(row: dict[str, Any] | None, org_id: str, user_id: str) -> dict[str, Any]:
    """Never return raw encrypted_api_key to frontend callers."""
    if not row:
        return {
            "org_id": org_id,
            "user_id": user_id,
            "is_enabled": False,
            "ai_provider": "gemini_studio",
            "model_name": "gemini-2.5-flash",
            "has_api_key": False,
            "key_last4": "",
            "is_key_valid": False,
            "timezone": "UTC",
            "work_days": [1, 2, 3, 4, 5],
            "work_start_time": "09:00",
            "work_end_time": "17:00",
            "reply_sla_minutes": 30,
        }
    return {
        "id": row.get("id"),
        "org_id": row.get("org_id"),
        "user_id": row.get("user_id"),
        "is_enabled": bool(row.get("is_enabled", False)),
        "ai_provider": row.get("ai_provider") or "gemini_studio",
        "model_name": row.get("model_name") or "gemini-2.5-flash",
        "has_api_key": bool(row.get("encrypted_api_key") or row.get("key_last4")),
        "key_last4": row.get("key_last4") or "",
        "is_key_valid": bool(row.get("is_key_valid", False)),
        "timezone": row.get("timezone") or "UTC",
        "work_days": row.get("work_days") or [1, 2, 3, 4, 5],
        "work_start_time": str(row.get("work_start_time") or "09:00")[:5],
        "work_end_time": str(row.get("work_end_time") or "17:00")[:5],
        "reply_sla_minutes": int(row.get("reply_sla_minutes") or 30),
        "updated_at": row.get("updated_at"),
    }


async def _fetch_settings_row(
    sb: SupabaseRestClient, org_id: str, user_id: str
) -> dict[str, Any] | None:
    rows = await sb.request(
        "GET",
        "workspace_briefing_settings",
        params={
            "select": "*",
            "org_id": f"eq.{org_id}",
            "user_id": f"eq.{user_id}",
            "limit": "1",
        },
    )
    return rows[0] if rows else None


async def _fetch_day_tasks(
    sb: SupabaseRestClient, org_id: str, report_date: date, tz_name: str
) -> list[dict[str, Any]]:
    start_utc, end_utc = compute_day_window_utc(report_date, tz_name)
    rows = await sb.request(
        "GET",
        "tasks",
        params={
            "select": "*",
            "org_id": f"eq.{org_id}",
            "and": f"(updated_at.gte.{start_utc.isoformat()},updated_at.lte.{end_utc.isoformat()})",
            "order": "updated_at.desc",
            "limit": "200",
        },
    )
    return list(rows or [])


@router.get("/settings")
async def get_briefing_settings(
    org_id: UUID = Query(...),
    user: AuthenticatedUser = Depends(get_current_user),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    sb = SupabaseRestClient(settings, access_token=user.access_token)
    row = await _fetch_settings_row(sb, str(org_id), user.id)
    return _sanitize_settings(row, str(org_id), user.id)


@router.put("/settings")
async def upsert_briefing_settings(
    payload: BriefingSettingsUpdate,
    user: AuthenticatedUser = Depends(get_current_user),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    sb = SupabaseRestClient(settings, access_token=user.access_token)
    existing = await _fetch_settings_row(sb, str(payload.org_id), user.id)

    body: dict[str, Any] = {
        "org_id": str(payload.org_id),
        "user_id": user.id,
    }
    for field in (
        "is_enabled",
        "ai_provider",
        "model_name",
        "timezone",
        "work_days",
        "work_start_time",
        "work_end_time",
        "reply_sla_minutes",
    ):
        value = getattr(payload, field)
        if value is not None:
            body[field] = value

    if payload.remove_api_key:
        body["encrypted_api_key"] = ""
        body["key_last4"] = ""
        body["is_key_valid"] = False
    elif payload.api_key is not None and payload.api_key.strip():
        encrypted = encrypt_connector_config(
            {"api_key": payload.api_key.strip()},
            settings.connector_encryption_key,
        )
        body["encrypted_api_key"] = encrypted
        body["key_last4"] = compute_key_last4(payload.api_key)
        # Re-validation happens via /test-key
        body["is_key_valid"] = False

    if existing:
        rows = await sb.request(
            "PATCH",
            "workspace_briefing_settings",
            params={"id": f"eq.{existing['id']}"},
            json_body=body,
            prefer="return=representation",
        )
    else:
        rows = await sb.request(
            "POST",
            "workspace_briefing_settings",
            json_body=body,
            prefer="return=representation",
        )
    return _sanitize_settings(rows[0] if rows else None, str(payload.org_id), user.id)


@router.post("/test-key")
async def test_briefing_key(
    payload: TestKeyRequest,
    user: AuthenticatedUser = Depends(get_current_user),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    sb = SupabaseRestClient(settings, access_token=user.access_token)
    existing = await _fetch_settings_row(sb, str(payload.org_id), user.id)

    api_key = (payload.api_key or "").strip()
    using_stored_key = False

    if not api_key and existing and existing.get("encrypted_api_key"):
        decrypted = decrypt_connector_config(
            str(existing["encrypted_api_key"]),
            settings.connector_encryption_key,
        )
        api_key = str(decrypted.get("api_key") or "")
        using_stored_key = True

    if not api_key:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Provide a Google AI Studio API key or save one first.",
        )

    ok, message = await validate_gemini_key(api_key, payload.model_name)

    if using_stored_key and existing:
        await sb.request(
            "PATCH",
            "workspace_briefing_settings",
            params={"id": f"eq.{existing['id']}"},
            json_body={"is_key_valid": ok},
        )

    return {"ok": ok, "message": message}


@router.post("/generate")
async def generate_daily_briefing(
    payload: BriefingGenerateRequest,
    user: AuthenticatedUser = Depends(get_current_user),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    """Generate an AI daily report using the user's decrypted BYOK Gemini key."""
    sb = SupabaseRestClient(settings, access_token=user.access_token)
    cfg = await _fetch_settings_row(sb, str(payload.org_id), user.id)
    if not cfg or not cfg.get("encrypted_api_key"):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="No Google AI Studio API key configured. Save a key or use Quick Draft (No AI).",
        )

    decrypted = decrypt_connector_config(
        str(cfg["encrypted_api_key"]),
        settings.connector_encryption_key,
    )
    api_key = str(decrypted.get("api_key") or "").strip()
    if not api_key:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Stored API key is empty.",
        )

    tz_name = str(cfg.get("timezone") or "UTC")
    model_name = str(cfg.get("model_name") or "gemini-2.5-flash")
    report_date = payload.report_date or datetime.now(get_zoneinfo(tz_name)).date()

    tasks = await _fetch_day_tasks(sb, str(payload.org_id), report_date, tz_name)
    prompt = build_briefing_prompt(tasks, report_date, tz_name, lang=payload.lang)
    try:
        generated_text = await generate_gemini_briefing(api_key, model_name, prompt)
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=f"Gemini API request failed: {exc}",
        ) from exc

    coverage = build_coverage_note(tasks, report_date, tz_name)
    now_iso = datetime.now(timezone.utc).isoformat()

    existing_rows = await sb.request(
        "GET",
        "daily_reports",
        params={
            "select": "id,edited_text",
            "org_id": f"eq.{payload.org_id}",
            "user_id": f"eq.{user.id}",
            "report_date": f"eq.{report_date.isoformat()}",
            "limit": "1",
        },
    )

    if existing_rows:
        row_id = existing_rows[0]["id"]
        update_body: dict[str, Any] = {
            "source_type": "ai",
            "original_text": generated_text,
            "coverage_note": coverage,
            "generated_at": now_iso,
        }
        # Only populate edited_text when blank so user edits are never lost
        if not existing_rows[0].get("edited_text"):
            update_body["edited_text"] = generated_text
        saved = await sb.request(
            "PATCH",
            "daily_reports",
            params={"id": f"eq.{row_id}"},
            json_body=update_body,
            prefer="return=representation",
        )
    else:
        saved = await sb.request(
            "POST",
            "daily_reports",
            json_body={
                "org_id": str(payload.org_id),
                "user_id": user.id,
                "report_date": report_date.isoformat(),
                "source_type": "ai",
                "original_text": generated_text,
                "edited_text": generated_text,
                "coverage_note": coverage,
                "generated_at": now_iso,
            },
            prefer="return=representation",
        )
    return saved[0]


@router.post("/quick-draft")
async def create_quick_draft(
    payload: BriefingGenerateRequest,
    user: AuthenticatedUser = Depends(get_current_user),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    """Non-AI local fallback draft summarizing synced day updates without any API key."""
    sb = SupabaseRestClient(settings, access_token=user.access_token)
    cfg = await _fetch_settings_row(sb, str(payload.org_id), user.id)
    tz_name = str((cfg or {}).get("timezone") or "UTC")
    report_date = payload.report_date or datetime.now(get_zoneinfo(tz_name)).date()

    tasks = await _fetch_day_tasks(sb, str(payload.org_id), report_date, tz_name)
    draft_text = build_quick_draft(tasks, report_date, tz_name, lang=payload.lang)
    coverage = build_coverage_note(tasks, report_date, tz_name)
    now_iso = datetime.now(timezone.utc).isoformat()

    existing_rows = await sb.request(
        "GET",
        "daily_reports",
        params={
            "select": "id,edited_text",
            "org_id": f"eq.{payload.org_id}",
            "user_id": f"eq.{user.id}",
            "report_date": f"eq.{report_date.isoformat()}",
            "limit": "1",
        },
    )

    if existing_rows:
        row_id = existing_rows[0]["id"]
        update_body: dict[str, Any] = {
            "source_type": "local_draft",
            "original_text": draft_text,
            "coverage_note": coverage,
            "generated_at": now_iso,
        }
        if not existing_rows[0].get("edited_text"):
            update_body["edited_text"] = draft_text
        saved = await sb.request(
            "PATCH",
            "daily_reports",
            params={"id": f"eq.{row_id}"},
            json_body=update_body,
            prefer="return=representation",
        )
    else:
        saved = await sb.request(
            "POST",
            "daily_reports",
            json_body={
                "org_id": str(payload.org_id),
                "user_id": user.id,
                "report_date": report_date.isoformat(),
                "source_type": "local_draft",
                "original_text": draft_text,
                "edited_text": draft_text,
                "coverage_note": coverage,
                "generated_at": now_iso,
            },
            prefer="return=representation",
        )
    return saved[0]


@router.patch("/{report_date}")
async def update_edited_report(
    report_date: date,
    payload: BriefingEditRequest,
    user: AuthenticatedUser = Depends(get_current_user),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    """Save user edits to `edited_text` strictly WITHOUT overwriting `original_text`."""
    sb = SupabaseRestClient(settings, access_token=user.access_token)
    existing_rows = await sb.request(
        "GET",
        "daily_reports",
        params={
            "select": "id",
            "org_id": f"eq.{payload.org_id}",
            "user_id": f"eq.{user.id}",
            "report_date": f"eq.{report_date.isoformat()}",
            "limit": "1",
        },
    )

    if existing_rows:
        saved = await sb.request(
            "PATCH",
            "daily_reports",
            params={"id": f"eq.{existing_rows[0]['id']}"},
            json_body={"edited_text": payload.edited_text},
            prefer="return=representation",
        )
    else:
        saved = await sb.request(
            "POST",
            "daily_reports",
            json_body={
                "org_id": str(payload.org_id),
                "user_id": user.id,
                "report_date": report_date.isoformat(),
                "source_type": "manual",
                "original_text": "",
                "edited_text": payload.edited_text,
                "coverage_note": "Manual entry",
                "generated_at": datetime.now(timezone.utc).isoformat(),
            },
            prefer="return=representation",
        )
    return saved[0]


@router.get("/today")
async def get_today_bundle(
    org_id: UUID = Query(...),
    report_date: date | None = Query(default=None),
    user: AuthenticatedUser = Depends(get_current_user),
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    """Return Project Updates, Active Threads with SLA status, and Daily Report for /today."""
    sb = SupabaseRestClient(settings, access_token=user.access_token)
    cfg = await _fetch_settings_row(sb, str(org_id), user.id)
    tz_name = str((cfg or {}).get("timezone") or "UTC")
    sla_minutes = int((cfg or {}).get("reply_sla_minutes") or 30)
    target_date = report_date or datetime.now(get_zoneinfo(tz_name)).date()

    tasks = await _fetch_day_tasks(sb, str(org_id), target_date, tz_name)
    threads = compute_active_threads(tasks, sla_minutes=sla_minutes)

    report_rows = await sb.request(
        "GET",
        "daily_reports",
        params={
            "select": "*",
            "org_id": f"eq.{org_id}",
            "user_id": f"eq.{user.id}",
            "report_date": f"eq.{target_date.isoformat()}",
            "limit": "1",
        },
    )

    return {
        "report_date": target_date.isoformat(),
        "timezone": tz_name,
        "updates": tasks,
        "threads": threads,
        "report": report_rows[0] if report_rows else None,
    }
