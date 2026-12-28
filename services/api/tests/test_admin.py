from fastapi.testclient import TestClient

from app.core.security import AuthenticatedUser, get_current_user, require_super_admin
from app.main import app

client = TestClient(app)


def test_admin_routes_require_auth() -> None:
    response = client.get("/api/v1/admin/overview")
    assert response.status_code == 401


def test_admin_routes_reject_missing_super_admin_override() -> None:
    app.dependency_overrides[get_current_user] = lambda: AuthenticatedUser(
        id="00000000-0000-0000-0000-000000000001",
        email="member@example.com",
        role="authenticated",
        access_token="dummy",
        claims={},
    )
    try:
        # Without Supabase configured, require_super_admin refuses access (503/403)
        response = client.get("/api/v1/admin/users")
        assert response.status_code in (401, 403, 503)
    finally:
        app.dependency_overrides.clear()


def test_admin_self_demotion_blocked() -> None:
    admin_id = "00000000-0000-0000-0000-000000000099"
    app.dependency_overrides[require_super_admin] = lambda: AuthenticatedUser(
        id=admin_id,
        email="super@example.com",
        role="authenticated",
        access_token="dummy",
        claims={},
    )
    try:
        response = client.patch(
            f"/api/v1/admin/users/{admin_id}",
            json={"role": "member"},
        )
        assert response.status_code == 400
    finally:
        app.dependency_overrides.clear()
