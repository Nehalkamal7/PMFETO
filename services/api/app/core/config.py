from functools import lru_cache
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    app_name: str = "pmfetoai-api"
    app_env: str = "development"
    app_version: str = "0.1.0"

    cors_origins: str = (
        "http://localhost:3000,http://127.0.0.1:3000,"
        "tauri://localhost,http://tauri.localhost,https://tauri.localhost"
    )

    supabase_url: str = ""
    supabase_anon_key: str = ""
    supabase_service_role_key: str = ""
    supabase_jwt_secret: str = ""

    connector_encryption_key: str = ""

    # Lightweight background sync scheduler (30–60s poll window)
    sync_scheduler_enabled: bool = True
    sync_poll_interval_sec: int = 45

    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    @property
    def cors_origin_list(self) -> list[str]:
        return [origin.strip() for origin in self.cors_origins.split(",") if origin.strip()]

    @property
    def is_supabase_configured(self) -> bool:
        return bool(self.supabase_url and self.supabase_anon_key)


@lru_cache
def get_settings() -> Settings:
    return Settings()
