import json
import logging

from fastapi.testclient import TestClient

from app.logging_config import JsonFormatter
from app.main import app


def test_json_formatter_redacts_secrets():
    formatter = JsonFormatter()
    record = logging.LogRecord(
        name="voxprep.ai",
        level=logging.INFO,
        pathname=__file__,
        lineno=1,
        msg="test event",
        args=(),
        exc_info=None,
    )
    record.extra_fields = {
        "action": "auth_check",
        "api_key": "super-secret-key",
        "token": "jwt-secret",
        "nested": {"password": "my-password", "ok": "visible"},
    }
    parsed = json.loads(formatter.format(record))
    assert parsed["service"] == "voxprep-ai-service"
    assert parsed["api_key"] == "[REDACTED]"
    assert parsed["token"] == "[REDACTED]"
    assert parsed["nested"]["password"] == "[REDACTED]"
    assert parsed["nested"]["ok"] == "visible"


def test_request_id_header_propagates():
    client = TestClient(app)
    res = client.get("/health", headers={"X-Request-Id": "req-trace-123"})
    assert res.status_code == 200
    assert res.headers.get("x-request-id") == "req-trace-123"
