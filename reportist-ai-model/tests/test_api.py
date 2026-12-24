from __future__ import annotations


def test_health(client):
    res = client.get("/health")
    assert res.status_code == 200
    assert res.json()["ready"] == 1


def test_list_and_detail(client):
    listed = client.get("/api/models").json()["models"]
    assert [m["id"] for m in listed] == ["demo_clf"]
    assert listed[0]["status"] == "ready"

    detail = client.get("/api/models/demo_clf").json()
    assert detail["input_schema"]["required"] == ["a", "b", "c"]
    assert detail["feature_columns"] == ["a", "b", "c"]
    assert detail["metrics"]["test_auc"] == 0.9


def test_predict_flat_body(client):
    res = client.post("/api/models/demo_clf/predict", json={"a": 4.0, "b": 3.0, "c": 1.0})
    assert res.status_code == 200
    body = res.json()
    assert 0.0 <= body["outputs"]["probability"] <= 1.0
    assert "expected_value" in body["outputs"]
    assert body["outputs"]["label"] in ("positive", "negative")
    assert body["latency_ms"] >= 0


def test_predict_missing_feature_is_400(client):
    res = client.post("/api/models/demo_clf/predict", json={"a": 1.0})
    assert res.status_code == 400
    assert "b" in res.json()["detail"]


def test_predict_non_number_is_400(client):
    res = client.post("/api/models/demo_clf/predict", json={"a": "x", "b": 1, "c": 2})
    assert res.status_code == 400


def test_unknown_model_is_404(client):
    assert client.get("/api/models/nope").status_code == 404
    assert client.post("/api/models/nope/predict", json={}).status_code == 404


def test_ui_page(client):
    res = client.get("/")
    assert res.status_code == 200
    assert "AI 모델 관리" in res.text
    assert "예측하기" in res.text


def test_secret_required_when_configured(tmp_path):
    from fastapi.testclient import TestClient

    from app.config import Settings
    from app.main import create_app
    from tests.conftest import write_sklearn_model

    model_dir = tmp_path / "models"
    write_sklearn_model(model_dir)
    app = create_app(Settings(model_dir=model_dir, secret="s3cret"))
    c = TestClient(app)
    payload = {"a": 1.0, "b": 2.0, "c": 3.0}
    assert c.post("/api/models/demo_clf/predict", json=payload).status_code == 401
    ok = c.post(
        "/api/models/demo_clf/predict", json=payload, headers={"X-Model-Secret": "s3cret"}
    )
    assert ok.status_code == 200
