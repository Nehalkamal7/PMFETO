from cryptography.fernet import Fernet
from fastapi.testclient import TestClient

from app.core.security import decrypt_connector_config, encrypt_connector_config
from app.main import app

client = TestClient(app)


def test_health_endpoint() -> None:
    response = client.get("/health")
    assert response.status_code == 200
    body = response.json()
    assert body["status"] == "ok"
    assert body["realtime_provider"] == "supabase"


def test_meta_endpoint() -> None:
    response = client.get("/api/v1/meta")
    assert response.status_code == 200
    body = response.json()
    assert body["name"] == "pmfetoai"
    assert body["supported_languages"] == ["en", "ar"]


def test_connector_config_encryption_roundtrip() -> None:
    key = Fernet.generate_key().decode("utf-8")
    secret_payload = {"token": "ghp_example_secret", "repo": "org/repo"}
    encrypted = encrypt_connector_config(secret_payload, key)
    assert "ghp_example_secret" not in encrypted
    assert decrypt_connector_config(encrypted, key) == secret_payload
