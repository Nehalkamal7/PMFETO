from __future__ import annotations

from datetime import date, datetime, time, timezone
from typing import Any
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

import httpx

GEMINI_API_BASE = "https://generativelanguage.googleapis.com/v1beta"
MESSAGE_SOURCES = {"slack", "discord", "slack_discord", "whatsapp_bridge", "whatsapp"}


def get_zoneinfo(tz_name: str | None) -> ZoneInfo:
    if not tz_name:
        return ZoneInfo("UTC")
    try:
        return ZoneInfo(tz_name.strip())
    except (ZoneInfoNotFoundError, ValueError):
        return ZoneInfo("UTC")


def compute_day_window_utc(report_date: date, tz_name: str | None) -> tuple[datetime, datetime]:
    """Return inclusive [start_utc, end_utc] covering `report_date` in the user's timezone."""
    tz = get_zoneinfo(tz_name)
    start_local = datetime.combine(report_date, time.min, tzinfo=tz)
    end_local = datetime.combine(report_date, time.max, tzinfo=tz)
    return start_local.astimezone(timezone.utc), end_local.astimezone(timezone.utc)


def compute_key_last4(api_key: str) -> str:
    cleaned = api_key.strip()
    if len(cleaned) <= 4:
        return cleaned
    return cleaned[-4:]


async def validate_gemini_key(api_key: str, model_name: str = "gemini-2.5-flash") -> tuple[bool, str]:
    """Validate a Google AI Studio BYOK key without exposing the key in URL query params."""
    key = api_key.strip()
    if not key:
        return False, "API key is empty."
    model = (model_name or "gemini-2.5-flash").strip().removeprefix("models/")
    url = f"{GEMINI_API_BASE}/models/{model}"
    try:
        async with httpx.AsyncClient(timeout=15.0) as client:
            response = await client.get(url, headers={"x-goog-api-key": key})
        if response.status_code == 200:
            return True, f"Valid Google AI Studio key ({model})."
        if response.status_code in (401, 403):
            return False, "API key was rejected by Google AI Studio."
        if response.status_code == 404:
            # Key may be valid while model slug differs; check models list
            async with httpx.AsyncClient(timeout=15.0) as client:
                list_resp = await client.get(
                    f"{GEMINI_API_BASE}/models",
                    headers={"x-goog-api-key": key},
                )
            if list_resp.status_code == 200:
                return True, f"Valid key, but model '{model}' was not found."
            return False, "Invalid Google AI Studio API key."
        return False, f"Google AI Studio returned HTTP {response.status_code}."
    except Exception as exc:
        return False, f"Could not reach Google AI Studio: {exc}"


async def generate_gemini_briefing(
    api_key: str,
    model_name: str,
    prompt: str,
) -> str:
    """Call Gemini generateContent REST endpoint using the caller's decrypted BYOK key."""
    model = (model_name or "gemini-2.5-flash").strip().removeprefix("models/")
    url = f"{GEMINI_API_BASE}/models/{model}:generateContent"
    payload = {
        "contents": [{"parts": [{"text": prompt}]}],
        "generationConfig": {"temperature": 0.3, "maxOutputTokens": 1200},
    }
    async with httpx.AsyncClient(timeout=35.0) as client:
        response = await client.post(
            url,
            headers={
                "x-goog-api-key": api_key.strip(),
                "Content-Type": "application/json",
            },
            json=payload,
        )
        response.raise_for_status()
        data = response.json()

    candidates = data.get("candidates") or []
    if not candidates:
        raise RuntimeError("Gemini returned no briefing candidates.")
    parts = ((candidates[0].get("content") or {}).get("parts")) or []
    text = "\n".join(str(p.get("text") or "") for p in parts if p.get("text")).strip()
    if not text:
        raise RuntimeError("Gemini returned an empty response.")
    return text


def build_coverage_note(tasks: list[dict[str, Any]], report_date: date, tz_name: str) -> str:
    sources = sorted({str(t.get("source_platform") or "manual") for t in tasks})
    src_summary = ", ".join(sources) if sources else "none"
    return f"{len(tasks)} item(s) on {report_date.isoformat()} ({tz_name or 'UTC'}) · sources: {src_summary}"


def build_quick_draft(
    tasks: list[dict[str, Any]],
    report_date: date,
    tz_name: str,
    lang: str = "en",
) -> str:
    """Non-AI local summary fallback when no API key is configured."""
    if lang == "ar":
        if not tasks:
            return f"# الملخص اليومي — {report_date.isoformat()}\n\nلا توجد تحديثات متزامنة لهذا اليوم ({tz_name})."
        by_status: dict[str, list[dict[str, Any]]] = {}
        for item in tasks:
            by_status.setdefault(str(item.get("status") or "todo"), []).append(item)
        labels = {
            "done": "مكتملة",
            "in_progress": "قيد التنفيذ",
            "review": "قيد المراجعة",
            "blocked": "متوقفة",
            "todo": "قيد الانتظار",
        }
        lines = [f"# الملخص اليومي — {report_date.isoformat()}", ""]
        for key in ("done", "in_progress", "review", "blocked", "todo"):
            group = by_status.get(key) or []
            if not group:
                continue
            lines.append(f"## {labels.get(key, key)} ({len(group)})")
            for task in group:
                src = task.get("source_platform") or "manual"
                assignee = f" — {task['assignee_name']}" if task.get("assignee_name") else ""
                lines.append(f"- [{src}] {task.get('title')}{assignee}")
            lines.append("")
        return "\n".join(lines).strip()

    if not tasks:
        return f"# Daily Briefing — {report_date.isoformat()}\n\nNo synced updates found for this day ({tz_name})."

    by_status = {}
    for item in tasks:
        by_status.setdefault(str(item.get("status") or "todo"), []).append(item)

    titles = {
        "done": "Completed",
        "in_progress": "In Progress",
        "review": "In Review",
        "blocked": "Blocked",
        "todo": "Planned / To Do",
    }
    lines = [f"# Daily Briefing — {report_date.isoformat()}", ""]
    for key in ("done", "in_progress", "review", "blocked", "todo"):
        group = by_status.get(key) or []
        if not group:
            continue
        lines.append(f"## {titles.get(key, key)} ({len(group)})")
        for task in group:
            src = task.get("source_platform") or "manual"
            assignee = f" — {task['assignee_name']}" if task.get("assignee_name") else ""
            lines.append(f"- [{src}] {task.get('title')}{assignee}")
        lines.append("")
    return "\n".join(lines).strip()


def build_briefing_prompt(
    tasks: list[dict[str, Any]],
    report_date: date,
    tz_name: str,
    lang: str = "en",
) -> str:
    language_instruction = (
        "Write the entire report in clear, concise Arabic."
        if lang == "ar"
        else "Write the entire report in clear, concise English."
    )
    bullet_lines = []
    for item in tasks[:120]:
        bullet_lines.append(
            f"- [{item.get('source_platform', 'manual')}] "
            f"status={item.get('status', 'todo')} | priority={item.get('priority', 'medium')} | "
            f"title={item.get('title', '')} | assignee={item.get('assignee_name') or 'unassigned'}"
        )
    activity_block = "\n".join(bullet_lines) if bullet_lines else "(No synced activity today)"

    return (
        f"You are a concise project management assistant generating a daily briefing for {report_date.isoformat()} "
        f"(timezone: {tz_name}). {language_instruction}\n"
        "Use clean Markdown headings: Summary, Completed, In Progress, Blockers & Risks, Next Actions. "
        "Do not invent items that are not present in the activity list.\n\n"
        f"Synced activity:\n{activity_block}"
    )


def compute_active_threads(
    tasks: list[dict[str, Any]],
    sla_minutes: int,
    now_utc: datetime | None = None,
) -> list[dict[str, Any]]:
    """
    Group message-sourced items (Slack, Discord, WhatsApp Bridge, or items with chat_name/channel)
    into thread summaries with SLA overdue evaluation.
    """
    now = now_utc or datetime.now(timezone.utc)
    grouped: dict[str, list[dict[str, Any]]] = {}

    for item in tasks:
        source = str(item.get("source_platform") or "").lower()
        meta = item.get("metadata_json") if isinstance(item.get("metadata_json"), dict) else {}
        is_thread = source in MESSAGE_SOURCES or bool(meta.get("chat_name") or meta.get("channel"))
        if not is_thread:
            continue
        thread_label = str(
            meta.get("chat_name")
            or meta.get("channel")
            or item.get("assignee_name")
            or source
        ).strip()
        key = f"{source}:{thread_label.lower()}"
        grouped.setdefault(key, []).append(item)

    threads: list[dict[str, Any]] = []
    for key, items in grouped.items():
        sorted_items = sorted(
            items,
            key=lambda x: str(x.get("updated_at") or x.get("created_at") or ""),
            reverse=True,
        )
        latest = sorted_items[0]
        latest_meta = latest.get("metadata_json") if isinstance(latest.get("metadata_json"), dict) else {}
        source = str(latest.get("source_platform") or "manual")
        thread_name = str(
            latest_meta.get("chat_name")
            or latest_meta.get("channel")
            or latest.get("assignee_name")
            or source
        )
        direction = str(latest_meta.get("direction") or "incoming").lower()
        awaiting_reply = latest.get("status") != "done" and direction != "outgoing"

        raw_ts = latest.get("updated_at") or latest.get("created_at")
        overdue_minutes = 0
        is_overdue = False
        if awaiting_reply and raw_ts:
            try:
                parsed = datetime.fromisoformat(str(raw_ts).replace("Z", "+00:00"))
                if parsed.tzinfo is None:
                    parsed = parsed.replace(tzinfo=timezone.utc)
                elapsed = int((now - parsed).total_seconds() // 60)
                if elapsed > sla_minutes:
                    is_overdue = True
                    overdue_minutes = elapsed - sla_minutes
            except ValueError:
                pass

        threads.append(
            {
                "thread_key": key,
                "thread_name": thread_name,
                "source_platform": source,
                "message_count": len(items),
                "latest_title": latest.get("title") or "",
                "latest_sender": latest_meta.get("sender") or latest.get("assignee_name"),
                "latest_at": raw_ts,
                "awaiting_reply": awaiting_reply,
                "is_sla_overdue": is_overdue,
                "overdue_minutes": overdue_minutes,
            }
        )

    threads.sort(key=lambda t: (not t["is_sla_overdue"], -(t["overdue_minutes"] or 0)))
    return threads
