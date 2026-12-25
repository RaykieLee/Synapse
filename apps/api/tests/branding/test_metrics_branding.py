"""Exercise the metrics middleware without importing the database-backed app."""

from fastapi import FastAPI
from fastapi.testclient import TestClient
from prometheus_client import REGISTRY

from app.core.config import settings
from app.core.metrics import build_metrics_response, metrics_middleware


def test_synapse_metrics_expose_http_measurements(monkeypatch) -> None:
    monkeypatch.setattr(settings, "METRICS_ENABLED", True)
    app = FastAPI()
    app.middleware("http")(metrics_middleware)

    @app.get("/branding/{item_id}")
    def item(item_id: str):
        return {"id": item_id}

    labels = {"method": "GET", "route": "/branding/{item_id}", "status_code": "200"}
    before = REGISTRY.get_sample_value("synapse_http_requests_total", labels) or 0
    with TestClient(app) as client:
        assert client.get("/branding/one").status_code == 200
        assert client.get("/branding/two").status_code == 200

    assert REGISTRY.get_sample_value("synapse_http_requests_total", labels) == (
        before + 2
    )
    duration_labels = {"method": "GET", "route": "/branding/{item_id}"}
    assert (
        REGISTRY.get_sample_value(
            "synapse_http_request_duration_seconds_count", duration_labels
        )
        == before + 2
    )
    assert (
        REGISTRY.get_sample_value("synapse_http_requests_in_progress", duration_labels)
        == 0
    )
    body = build_metrics_response().body.decode()
    assert "# HELP synapse_http_requests_total " in body
    assert 'route="/branding/one"' not in body
    assert 'route="/branding/two"' not in body


def test_disabled_metrics_do_not_increment_synapse_namespace(monkeypatch) -> None:
    monkeypatch.setattr(settings, "METRICS_ENABLED", False)
    app = FastAPI()
    app.middleware("http")(metrics_middleware)

    @app.get("/branding-disabled")
    def disabled():
        return {"ok": True}

    labels = {"method": "GET", "route": "/branding-disabled", "status_code": "200"}
    with TestClient(app) as client:
        assert client.get("/branding-disabled").status_code == 200
    assert REGISTRY.get_sample_value("synapse_http_requests_total", labels) is None
