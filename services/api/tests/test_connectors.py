import asyncio

from fastapi.testclient import TestClient

from app.main import app
from connectors.base import BaseConnector
from connectors.excel_csv import ExcelCsvConnector
from connectors.google_sheets import _build_csv_export_url
from connectors.registry import CONNECTOR_REGISTRY, get_connector

client = TestClient(app)


def test_all_nine_connectors_registered() -> None:
    expected = {
        "excel_csv",
        "google_sheets",
        "notion",
        "clickup",
        "jira",
        "odoo",
        "slack_discord",
        "whatsapp_bridge",
        "custom_webhook",
    }
    assert expected.issubset(set(CONNECTOR_REGISTRY.keys()))
    for connector in CONNECTOR_REGISTRY.values():
        assert isinstance(connector, BaseConnector)


def test_provider_aliases() -> None:
    assert get_connector("csv") is CONNECTOR_REGISTRY["excel_csv"]
    assert get_connector("sheets") is CONNECTOR_REGISTRY["google_sheets"]
    assert get_connector("slack") is CONNECTOR_REGISTRY["slack_discord"]
    assert get_connector("discord") is CONNECTOR_REGISTRY["slack_discord"]
    assert get_connector("whatsapp") is CONNECTOR_REGISTRY["whatsapp_bridge"]
    assert get_connector("webhook") is CONNECTOR_REGISTRY["custom_webhook"]


def test_providers_endpoint_and_tauri_cors() -> None:
    response = client.get(
        "/api/v1/connectors/providers",
        headers={"Origin": "tauri://localhost"},
    )
    assert response.status_code == 200
    assert response.headers.get("access-control-allow-origin") == "tauri://localhost"
    providers = {item["provider"] for item in response.json()}
    assert "odoo" in providers
    assert "whatsapp_bridge" in providers


def test_excel_csv_parsing_with_mapping() -> None:
    csv_bytes = (
        "Task Name,Owner,State,Urgency,ID\n"
        "Ship desktop build,Nadia,In Progress,High,ROW-1\n"
        "Write RLS docs,Omar,Done,Low,ROW-2\n"
    ).encode("utf-8")
    connector = ExcelCsvConnector()
    batch = connector.parse_bytes(
        csv_bytes,
        "roadmap.csv",
        {
            "column_mapping": {
                "title": "Task Name",
                "assignee_name": "Owner",
                "status": "State",
                "priority": "Urgency",
                "external_id": "ID",
            }
        },
    )
    assert batch.raw_count == 2
    assert batch.items[0].title == "Ship desktop build"
    assert batch.items[0].status == "in_progress"
    assert batch.items[0].priority == "high"
    assert batch.items[1].status == "done"
    assert batch.items[1].external_id == "ROW-2"


def test_google_sheets_csv_url_conversion() -> None:
    edit_url = "https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOp/edit#gid=42"
    export_url = _build_csv_export_url({"csv_url": edit_url})
    assert export_url == "https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOp/export?format=csv&gid=42"


def test_notion_normalization() -> None:
    notion = get_connector("notion")
    assert notion is not None
    raw = {
        "id": "page-123",
        "url": "https://notion.so/page-123",
        "properties": {
            "Name": {"type": "title", "title": [{"plain_text": "Audit RLS policies"}]},
            "Status": {"type": "status", "status": {"name": "In Review"}},
            "Priority": {"type": "select", "select": {"name": "Urgent"}},
            "Assignee": {"type": "people", "people": [{"name": "Lina"}]},
            "Due Date": {"type": "date", "date": {"start": "2026-12-31"}},
        },
    }
    task = notion.normalize_item(raw)
    assert task.title == "Audit RLS policies"
    assert task.status == "review"
    assert task.priority == "urgent"
    assert task.assignee_name == "Lina"
    assert task.external_id == "page-123"


def test_clickup_normalization() -> None:
    clickup = get_connector("clickup")
    assert clickup is not None
    task = clickup.normalize_item(
        {
            "id": "cu-9",
            "name": "Polish RTL sidebar",
            "text_content": "Verify logical padding",
            "status": {"status": "complete"},
            "priority": {"id": "2", "priority": "high"},
            "assignees": [{"username": "samir"}],
            "due_date": "1798761600000",
        }
    )
    assert task.status == "done"
    assert task.priority == "high"
    assert task.assignee_name == "samir"
    assert task.due_date is not None


def test_jira_normalization_adf() -> None:
    jira = get_connector("jira")
    assert jira is not None
    task = jira.normalize_item(
        {
            "key": "PM-42",
            "fields": {
                "summary": "Add OAuth redirect",
                "description": {
                    "type": "doc",
                    "content": [
                        {"type": "paragraph", "content": [{"type": "text", "text": "Support Tauri scheme."}]}
                    ],
                },
                "status": {"name": "In Progress"},
                "priority": {"name": "Highest"},
                "assignee": {"displayName": "Maya"},
                "duedate": "2026-12-30",
            },
        },
        {"base_url": "https://example.atlassian.net"},
    )
    assert task.external_id == "PM-42"
    assert task.description == "Support Tauri scheme."
    assert task.priority == "urgent"
    assert task.metadata_json["url"] == "https://example.atlassian.net/browse/PM-42"


def test_odoo_normalization() -> None:
    odoo = get_connector("odoo")
    assert odoo is not None
    task = odoo.normalize_item(
        {
            "id": 77,
            "name": "Invoice sync module",
            "description": "<p>Connect <b>Odoo 17</b> tasks.</p>",
            "stage_id": [4, "In Progress"],
            "priority": "2",
            "kanban_state": "blocked",
            "user_id": [9, "Tariq"],
            "date_deadline": "2026-12-29",
        }
    )
    assert task.external_id == "77"
    assert task.description == "Connect Odoo 17 tasks."
    assert task.status == "blocked"
    assert task.priority == "urgent"
    assert task.assignee_name == "Tariq"


def test_slack_discord_challenge_and_message() -> None:
    connector = get_connector("slack_discord")
    assert connector is not None
    challenge = asyncio.run(
        connector.handle_webhook({"type": "url_verification", "challenge": "abc123"}, {})
    )
    assert challenge.challenge_response == {"challenge": "abc123"}

    msg = asyncio.run(
        connector.handle_webhook(
            {"event": {"type": "message", "text": "<@U123> Fix login bug !urgent", "ts": "1735.01"}},
            {},
        )
    )
    assert msg.accepted is True
    assert msg.tasks[0].title == "Fix login bug !urgent"
    assert msg.tasks[0].priority == "urgent"


def test_whatsapp_bridge_action_items_and_secret() -> None:
    wa = get_connector("whatsapp_bridge")
    assert wa is not None
    denied = asyncio.run(
        wa.handle_webhook({"summary": "Secret test"}, {"x-bridge-secret": "wrong"}, {"webhook_secret": "real"})
    )
    assert denied.accepted is False

    accepted = asyncio.run(
        wa.handle_webhook(
            {
                "chat_name": "Ops Group",
                "sender": "Khaled",
                "message_id": "wa-msg-1",
                "action_items": ["Send updated contract", "Schedule Monday review"],
            },
            {"x-bridge-secret": "real"},
            {"webhook_secret": "real"},
        )
    )
    assert accepted.accepted is True
    assert len(accepted.tasks) == 2
    assert accepted.tasks[0].external_id == "wa-msg-1:0"
    assert accepted.tasks[1].assignee_name == "Khaled"


def test_custom_webhook_preview_endpoint() -> None:
    response = client.post(
        "/api/v1/webhooks/preview/custom_webhook",
        json={
            "payload": {
                "data": {
                    "items": [
                        {
                            "uid": "ext-101",
                            "meta": {"title": "Deploy staging", "state": "done", "level": "high"},
                            "owner": {"full_name": "Rami"},
                        }
                    ]
                }
            },
            "config": {
                "items_path": "data.items",
                "source_name": "linear_like",
                "field_mapping": {
                    "external_id": "uid",
                    "title": "meta.title",
                    "status": "meta.state",
                    "priority": "meta.level",
                    "assignee_name": "owner.full_name",
                },
            },
        },
    )
    assert response.status_code == 200
    body = response.json()
    assert body["accepted"] is True
    assert body["tasks"][0]["title"] == "Deploy staging"
    assert body["tasks"][0]["status"] == "done"
    assert body["tasks"][0]["source_platform"] == "linear_like"
    assert body["tasks"][0]["assignee_name"] == "Rami"


def test_odoo_url_normalization_strips_browser_paths() -> None:
    from connectors.odoo import normalize_odoo_url

    assert normalize_odoo_url("https://e.aait.sa/odoo/action-192") == "https://e.aait.sa"
    assert normalize_odoo_url("e.aait.sa/web#cids=1&menu_id=12") == "https://e.aait.sa"
    assert normalize_odoo_url("http://localhost:8069/odoo/project/7/") == "http://localhost:8069"
    assert normalize_odoo_url("  ") == ""
