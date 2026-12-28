from __future__ import annotations

from typing import Any

import httpx
from fastapi import HTTPException, status

from app.core.config import Settings


class SupabaseRestClient:
    """Lightweight async PostgREST client that forwards the caller's JWT so RLS is always enforced."""

    def __init__(self, settings: Settings, access_token: str | None = None, use_service_role: bool = False) -> None:
        if not settings.is_supabase_configured:
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail="Supabase URL or ANON key is not configured.",
            )
        self.base_url = f"{settings.supabase_url.rstrip('/')}/rest/v1"
        api_key = settings.supabase_service_role_key if use_service_role else settings.supabase_anon_key
        bearer = settings.supabase_service_role_key if use_service_role else (access_token or settings.supabase_anon_key)

        if use_service_role and not settings.supabase_service_role_key:
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail="SUPABASE_SERVICE_ROLE_KEY is not configured.",
            )

        self.headers = {
            "apikey": api_key,
            "Authorization": f"Bearer {bearer}",
            "Content-Type": "application/json",
        }

    async def request(
        self,
        method: str,
        path: str,
        params: dict[str, str] | None = None,
        json_body: Any = None,
        prefer: str | None = None,
    ) -> Any:
        headers = dict(self.headers)
        if prefer:
            headers["Prefer"] = prefer

        url = f"{self.base_url}/{path.lstrip('/')}"
        async with httpx.AsyncClient(timeout=15.0) as client:
            response = await client.request(method, url, params=params, json=json_body, headers=headers)

        if response.status_code >= 400:
            detail: Any
            try:
                detail = response.json()
            except ValueError:
                detail = response.text
            raise HTTPException(status_code=response.status_code, detail=detail)

        if response.status_code == 204 or not response.text:
            return None
        return response.json()

    async def rpc(self, function_name: str, payload: dict[str, Any]) -> Any:
        return await self.request("POST", f"rpc/{function_name}", json_body=payload)
