from fastapi.testclient import TestClient
from app.main import app

client = TestClient(app)


def test_health_check():
    response = client.get("/health")
    assert response.status_code == 200
    data = response.json()
    assert data.get("status") == "ok"
    assert "service" in data
    assert "GEMINI_API_KEY" not in str(data)


def test_agent_status():
    response = client.get("/agent/status")
    assert response.status_code == 200
    data = response.json()
    assert "agentAvailable" in data
    assert "geminiConfigured" in data
