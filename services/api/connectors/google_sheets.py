from __future__ import annotations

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
)
from connectors.excel_csv import ExcelCsvConnector, parse_csv_bytes

_SHEET_ID_RE = re.compile(r"/spreadsheets/d/([a-zA-Z0-9-_]+)")
_GID_RE = re.compile(r"[#&?]gid=(\d+)")


def _build_csv_export_url(config: dict[str, Any]) -> str | None:
    csv_url = str(config.get("csv_url") or "").strip()
    if csv_url:
        if "export?format=csv" in csv_url or csv_url.endswith(".csv"):
            return csv_url
        match = _SHEET_ID_RE.search(csv_url)
        if match:
            sheet_id = match.group(1)
            gid_match = _GID_RE.search(csv_url)
            gid = gid_match.group(1) if gid_match else "0"
            return f"https://docs.google.com/spreadsheets/d/{sheet_id}/export?format=csv&gid={gid}"
        return csv_url

    sheet_id = str(config.get("sheet_id") or "").strip()
    if sheet_id and not (config.get("api_key") or config.get("access_token")):
        gid = str(config.get("gid") or "0")
        return f"https://docs.google.com/spreadsheets/d/{sheet_id}/export?format=csv&gid={gid}"
    return None


class GoogleSheetsConnector(BaseConnector):
    provider = "google_sheets"
    display_name = "Google Sheets"
    description = "Sync rows via a public CSV export URL or the Google Sheets API v4."
    supports_pull = True
    supports_webhook = False
    supports_file_upload = False
    required_config_fields = ("csv_url | sheet_id",)

    def __init__(self) -> None:
        self._row_normalizer = ExcelCsvConnector()

    async def _fetch_rows_via_api(self, config: dict[str, Any]) -> list[dict[str, Any]]:
        sheet_id = str(config.get("sheet_id") or "").strip()
        cell_range = str(config.get("range") or "Sheet1!A1:Z1000").strip()
        api_key = str(config.get("api_key") or "").strip()
        access_token = str(config.get("access_token") or "").strip()

        url = f"https://sheets.googleapis.com/v4/spreadsheets/{sheet_id}/values/{cell_range}"
        params: dict[str, str] = {}
        headers: dict[str, str] = {}
        if access_token:
            headers["Authorization"] = f"Bearer {access_token}"
        elif api_key:
            params["key"] = api_key

        async with httpx.AsyncClient(timeout=20.0) as client:
            response = await client.get(url, params=params, headers=headers)
            response.raise_for_status()
            payload = response.json()

        values = payload.get("values") or []
        if not values:
            return []
        header_row = [str(h).strip() or f"column_{i}" for i, h in enumerate(values[0])]
        rows: list[dict[str, Any]] = []
        for raw_row in values[1:]:
            if not any(str(cell).strip() for cell in raw_row):
                continue
            row_dict = {
                header_row[idx]: (raw_row[idx] if idx < len(raw_row) else "")
                for idx in range(len(header_row))
            }
            rows.append(row_dict)
        return rows

    async def _fetch_rows(self, config: dict[str, Any]) -> tuple[list[dict[str, Any]], str]:
        if config.get("sheet_id") and (config.get("api_key") or config.get("access_token")):
            rows = await self._fetch_rows_via_api(config)
            return rows, "sheets_api_v4"

        csv_url = _build_csv_export_url(config)
        if not csv_url:
            raise ValueError(
                "Provide either csv_url (public Google Sheet CSV/URL) or sheet_id with api_key/access_token."
            )

        async with httpx.AsyncClient(timeout=20.0, follow_redirects=True) as client:
            response = await client.get(csv_url)
            response.raise_for_status()
            return parse_csv_bytes(response.content), "public_csv"

    async def test_connection(self, config: dict[str, Any]) -> ConnectionTestResult:
        try:
            rows, mode = await self._fetch_rows(config)
            return ConnectionTestResult(
                ok=True,
                message=f"Connected to Google Sheets ({mode}). Found {len(rows)} data row(s).",
                details={"mode": mode, "row_count": len(rows)},
            )
        except Exception as exc:
            return ConnectionTestResult(ok=False, message=f"Google Sheets connection failed: {exc}")

    async def pull_updates(
        self,
        config: dict[str, Any],
        since_timestamp: datetime | None = None,
    ) -> SyncBatchResult:
        rows, mode = await self._fetch_rows(config)
        merged_config = {**config, "source_platform": self.provider}
        items: list[UnifiedTaskSchema] = []
        for idx, row in enumerate(rows, start=2):
            enriched = dict(row)
            # Ensure deterministic external_id fallback using sheet row index
            if not any(k.lower() in ("id", "external_id", "key") for k in enriched):
                sheet_ref = config.get("sheet_id") or "sheet"
                enriched["external_id"] = f"{sheet_ref}:row:{idx}"
            task = self._row_normalizer.normalize_item(enriched, merged_config)
            task.metadata_json["fetch_mode"] = mode
            items.append(task)
        return SyncBatchResult(items=items, raw_count=len(rows))

    async def handle_webhook(
        self,
        payload: dict[str, Any],
        headers: dict[str, str],
        config: dict[str, Any] | None = None,
    ) -> WebhookResult:
        return WebhookResult(
            accepted=False,
            message="Google Sheets connector uses scheduled polling or manual sync.",
        )

    def normalize_item(
        self,
        raw_item: dict[str, Any],
        config: dict[str, Any] | None = None,
    ) -> UnifiedTaskSchema:
        merged = {**(config or {}), "source_platform": self.provider}
        return self._row_normalizer.normalize_item(raw_item, merged)
