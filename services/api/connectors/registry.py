from __future__ import annotations

from typing import Any

from connectors.base import BaseConnector
from connectors.clickup import ClickUpConnector
from connectors.custom_webhook import CustomWebhookConnector
from connectors.excel_csv import ExcelCsvConnector
from connectors.google_sheets import GoogleSheetsConnector
from connectors.jira import JiraConnector
from connectors.notion import NotionConnector
from connectors.odoo import OdooConnector
from connectors.slack_discord import SlackDiscordConnector
from connectors.whatsapp_bridge import WhatsAppBridgeConnector

CONNECTOR_REGISTRY: dict[str, BaseConnector] = {
    "excel_csv": ExcelCsvConnector(),
    "google_sheets": GoogleSheetsConnector(),
    "notion": NotionConnector(),
    "clickup": ClickUpConnector(),
    "jira": JiraConnector(),
    "odoo": OdooConnector(),
    "slack_discord": SlackDiscordConnector(),
    "whatsapp_bridge": WhatsAppBridgeConnector(),
    "custom_webhook": CustomWebhookConnector(),
}

_PROVIDER_ALIASES: dict[str, str] = {
    "csv": "excel_csv",
    "excel": "excel_csv",
    "xlsx": "excel_csv",
    "sheets": "google_sheets",
    "gsheets": "google_sheets",
    "slack": "slack_discord",
    "discord": "slack_discord",
    "whatsapp": "whatsapp_bridge",
    "webhook": "custom_webhook",
    "custom": "custom_webhook",
}


def resolve_provider_key(provider: str) -> str:
    key = (provider or "").strip().lower()
    return _PROVIDER_ALIASES.get(key, key)


def get_connector(provider: str) -> BaseConnector | None:
    return CONNECTOR_REGISTRY.get(resolve_provider_key(provider))


def list_connector_metadata() -> list[dict[str, Any]]:
    return [connector.metadata() for connector in CONNECTOR_REGISTRY.values()]
