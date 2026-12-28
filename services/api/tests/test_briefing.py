from datetime import date, datetime, timedelta, timezone

from app.routers.briefing import _sanitize_settings
from app.services.briefing import (
    build_quick_draft,
    compute_active_threads,
    compute_day_window_utc,
    compute_key_last4,
)


def test_day_window_respects_timezone() -> None:
    start_utc, end_utc = compute_day_window_utc(date(2026, 12, 28), "Africa/Cairo")
    # Cairo is UTC+2 in winter, so local midnight is 22:00 UTC previous day
    assert start_utc.hour == 22
    assert start_utc.day == 27
    assert end_utc > start_utc


def test_sanitize_settings_hides_encrypted_key() -> None:
    raw = {
        "id": "1",
        "org_id": "org-1",
        "user_id": "user-1",
        "is_enabled": True,
        "ai_provider": "gemini_studio",
        "encrypted_api_key": "gAAAA_SUPER_SECRET_TOKEN",
        "key_last4": "ABCD",
        "is_key_valid": True,
    }
    clean = _sanitize_settings(raw, "org-1", "user-1")
    assert "encrypted_api_key" not in clean
    assert clean["has_api_key"] is True
    assert clean["key_last4"] == "ABCD"
    assert compute_key_last4("AIzaSyTest1234") == "1234"


def test_quick_draft_fallback_en_and_ar() -> None:
    tasks = [
        {"title": "Ship installer", "status": "done", "source_platform": "jira", "assignee_name": "Nadia"},
        {"title": "Review SLA", "status": "in_progress", "source_platform": "slack"},
    ]
    en = build_quick_draft(tasks, date(2026, 12, 28), "UTC", lang="en")
    assert "## Completed (1)" in en
    assert "[jira] Ship installer" in en

    ar = build_quick_draft(tasks, date(2026, 12, 28), "UTC", lang="ar")
    assert "الملخص اليومي" in ar
    assert "مكتملة" in ar


def test_active_threads_sla_overdue() -> None:
    now = datetime(2026, 12, 28, 12, 0, tzinfo=timezone.utc)
    old_ts = (now - timedelta(minutes=75)).isoformat()
    fresh_ts = (now - timedelta(minutes=10)).isoformat()

    tasks = [
        {
            "title": "Client asking for ETA",
            "status": "todo",
            "source_platform": "whatsapp_bridge",
            "updated_at": old_ts,
            "metadata_json": {"chat_name": "Client Alpha", "sender": "Tariq", "direction": "incoming"},
        },
        {
            "title": "Quick standup note",
            "status": "todo",
            "source_platform": "slack",
            "updated_at": fresh_ts,
            "metadata_json": {"channel": "#eng", "direction": "incoming"},
        },
    ]

    threads = compute_active_threads(tasks, sla_minutes=30, now_utc=now)
    assert len(threads) == 2
    assert threads[0]["thread_name"] == "Client Alpha"
    assert threads[0]["is_sla_overdue"] is True
    assert threads[0]["overdue_minutes"] == 45
    assert threads[1]["is_sla_overdue"] is False
