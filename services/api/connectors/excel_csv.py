from __future__ import annotations

import csv
import io
from datetime import datetime
from typing import Any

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

# Default candidate column names (English & Arabic) when user doesn't specify explicit mapping
_DEFAULT_COLUMN_CANDIDATES: dict[str, tuple[str, ...]] = {
    "title": ("title", "task", "name", "summary", "subject", "item", "المهمة", "العنوان", "الاسم"),
    "description": ("description", "details", "notes", "body", "desc", "الوصف", "التفاصيل", "ملاحظات"),
    "status": ("status", "state", "stage", "الحالة", "المرحلة"),
    "priority": ("priority", "urgency", "severity", "الأولوية", "الاهمية"),
    "assignee_name": ("assignee", "assignee_name", "owner", "assigned_to", "responsible", "المسؤول", "المسند إليه"),
    "due_date": ("due_date", "due", "deadline", "target_date", "تاريخ الاستحقاق", "الموعد"),
    "external_id": ("external_id", "id", "key", "code", "ref", "المعرف", "الرقم"),
}


def resolve_mapped_value(
    row: dict[str, Any],
    field: str,
    column_mapping: dict[str, str] | None = None,
) -> Any:
    """Look up a normalized field using explicit mapping first, then case-insensitive defaults."""
    if column_mapping and column_mapping.get(field):
        target = column_mapping[field]
        if target in row:
            return row[target]
        lowered = target.strip().lower()
        for key, value in row.items():
            if str(key).strip().lower() == lowered:
                return value

    lowered_row = {str(k).strip().lower(): v for k, v in row.items() if k is not None}
    for candidate in _DEFAULT_COLUMN_CANDIDATES.get(field, ()):
        if candidate.lower() in lowered_row:
            return lowered_row[candidate.lower()]
    return None


def parse_csv_bytes(file_bytes: bytes) -> list[dict[str, Any]]:
    text = file_bytes.decode("utf-8-sig", errors="replace")
    reader = csv.DictReader(io.StringIO(text))
    rows: list[dict[str, Any]] = []
    for row in reader:
        if not row:
            continue
        if any(str(v or "").strip() for v in row.values()):
            rows.append(dict(row))
    return rows


def parse_xlsx_bytes(file_bytes: bytes, sheet_name: str | None = None) -> list[dict[str, Any]]:
    try:
        from openpyxl import load_workbook  # type: ignore[import-untyped]
    except ImportError as exc:
        raise RuntimeError(
            "openpyxl is required to parse .xlsx files. Install with: pip install openpyxl"
        ) from exc

    workbook = load_workbook(io.BytesIO(file_bytes), read_only=True, data_only=True)
    try:
        sheet = workbook[sheet_name] if sheet_name and sheet_name in workbook.sheetnames else workbook.active
        if sheet is None:
            return []
        rows_iter = sheet.iter_rows(values_only=True)
        headers_raw = next(rows_iter, None)
        if not headers_raw:
            return []
        headers = [
            str(h).strip() if h is not None and str(h).strip() else f"column_{idx}"
            for idx, h in enumerate(headers_raw)
        ]
        results: list[dict[str, Any]] = []
        for values in rows_iter:
            if not values or not any(v is not None and str(v).strip() for v in values):
                continue
            item: dict[str, Any] = {}
            for idx, header in enumerate(headers):
                item[header] = values[idx] if idx < len(values) else None
            results.append(item)
        return results
    finally:
        workbook.close()


class ExcelCsvConnector(BaseConnector):
    provider = "excel_csv"
    display_name = "Excel / CSV Import"
    description = "Parse uploaded .xlsx or .csv files using configurable column mapping."
    supports_pull = False
    supports_webhook = False
    supports_file_upload = True
    required_config_fields = ()

    async def test_connection(self, config: dict[str, Any]) -> ConnectionTestResult:
        mapping = config.get("column_mapping")
        if mapping is not None and not isinstance(mapping, dict):
            return ConnectionTestResult(ok=False, message="column_mapping must be a JSON object.")
        return ConnectionTestResult(
            ok=True,
            message="Excel/CSV parser is ready for file uploads.",
            details={"column_mapping": mapping or {}},
        )

    async def pull_updates(
        self,
        config: dict[str, Any],
        since_timestamp: datetime | None = None,
    ) -> SyncBatchResult:
        # Support optional pre-loaded inline rows stored in config during batch imports
        rows = config.get("rows")
        if isinstance(rows, list):
            items = [self.normalize_item(r, config) for r in rows if isinstance(r, dict)]
            return SyncBatchResult(items=items, raw_count=len(rows))
        return SyncBatchResult(
            items=[],
            raw_count=0,
            warnings=["Excel/CSV connector ingests files via POST /api/v1/connectors/{id}/upload."],
        )

    async def handle_webhook(
        self,
        payload: dict[str, Any],
        headers: dict[str, str],
        config: dict[str, Any] | None = None,
    ) -> WebhookResult:
        return WebhookResult(
            accepted=False,
            message="Excel/CSV connector does not accept webhooks; use the upload endpoint.",
        )

    def normalize_item(
        self,
        raw_item: dict[str, Any],
        config: dict[str, Any] | None = None,
    ) -> UnifiedTaskSchema:
        mapping = (config or {}).get("column_mapping") if isinstance((config or {}).get("column_mapping"), dict) else None
        source = str((config or {}).get("source_platform") or self.provider)

        title = resolve_mapped_value(raw_item, "title", mapping) or "Untitled row"
        description = resolve_mapped_value(raw_item, "description", mapping) or ""
        status_raw = resolve_mapped_value(raw_item, "status", mapping)
        priority_raw = resolve_mapped_value(raw_item, "priority", mapping)
        assignee = resolve_mapped_value(raw_item, "assignee_name", mapping)
        due_raw = resolve_mapped_value(raw_item, "due_date", mapping)
        external_id = resolve_mapped_value(raw_item, "external_id", mapping)

        return UnifiedTaskSchema(
            title=str(title),
            description=str(description),
            status=normalize_status(status_raw),
            priority=normalize_priority(priority_raw),
            assignee_name=str(assignee) if assignee is not None else None,
            due_date=parse_datetime(due_raw),
            source_platform=source,
            external_id=str(external_id) if external_id is not None else None,
            metadata_json={"raw": {k: (v.isoformat() if isinstance(v, datetime) else v) for k, v in raw_item.items()}},
        )

    def parse_bytes(
        self,
        file_bytes: bytes,
        filename: str,
        config: dict[str, Any] | None = None,
    ) -> SyncBatchResult:
        lower_name = (filename or "").lower()
        sheet_name = (config or {}).get("sheet_name")

        if lower_name.endswith(".xlsx") or lower_name.endswith(".xlsm"):
            rows = parse_xlsx_bytes(file_bytes, sheet_name=sheet_name)
        elif lower_name.endswith(".csv"):
            rows = parse_csv_bytes(file_bytes)
        else:
            raise ValueError("Unsupported file format. Please upload a .csv or .xlsx file.")

        items = [self.normalize_item(row, config) for row in rows]
        return SyncBatchResult(items=items, raw_count=len(rows))
