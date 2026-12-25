"""HF Gradio Space 진입점(app.py)이 FastAPI 앱과 Gradio Blocks를 제공하는지 확인해요."""

from __future__ import annotations

import importlib.util
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from tests.conftest import write_sklearn_model

pytest.importorskip("gradio")

ENTRYPOINT = Path(__file__).resolve().parent.parent / "app.py"


def _load_space_app(model_dir: Path):
    spec = importlib.util.spec_from_file_location("space_app_entry", ENTRYPOINT)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def test_space_app_serves_api_and_gradio(tmp_path, monkeypatch):
    model_dir = tmp_path / "models"
    write_sklearn_model(model_dir)
    monkeypatch.setenv("AI_MODEL_DIR", str(model_dir))

    module = _load_space_app(model_dir)
    client = TestClient(module.fastapi_app)

    health = client.get("/health")
    assert health.status_code == 200
    assert health.json()["models"] == 1

    listed = client.get("/api/models")
    assert listed.status_code == 200
    assert [m["id"] for m in listed.json()["models"]] == ["demo_clf"]

    assert hasattr(module, "demo")

    from app.domain.catalog import ModelStore

    entry = ModelStore(model_dir).get("demo_clf")
    assert entry is not None
    detail = module.detail_html(entry)
    assert "데모 분류·회귀" in detail
    assert "성능" in detail
    assert "입력 데이터" in detail

    rendered = module.result_html(
        {
            "outputs": {"probability": 0.25, "prediction": 0, "expected_value": 0.01,
                        "label": "negative"},
            "threshold": 0.5,
            "latency_ms": 1.2,
            "predicted_at": "2026-01-01T00:00:00+00:00",
        }
    )
    assert "확률" in rendered
    assert "25.0%" in rendered

    # _pct 접미사 지표는 이미 % 단위이므로 100을 다시 곱하지 않아야 해요
    assert module._fmt_num("test_top10_mean_pct", 1.39) == "1.39%"
    assert module._fmt_num("test_rmse_pct", 9.456) == "9.46%"
    # 소수 비율 지표(rate/ret/accuracy)는 기존대로 % 변환해요
    assert module._fmt_num("test_base_profit_rate", 0.4278) == "42.78%"
    assert module._fmt_num("top20pct_selected_mean_net_ret20", 0.0315) == "3.15%"
    assert module._fmt_num("test_sign_accuracy", 0.521) == "52.10%"
    assert module._fmt_num("test_spearman_ic", 0.05214) == "0.0521"

    reg_rendered = module.result_html(
        {
            "outputs": {"prediction": 1.23456789},
            "latency_ms": 0.5,
            "predicted_at": "2026-01-01T00:00:00+00:00",
        }
    )
    assert "1.2346" in reg_rendered

    # target_unit=="percent" 모델의 expected_value는 이미 % 단위이므로 ×100 하지 않아야 해요
    pct_rendered = module.result_html(
        {
            "outputs": {
                "probability": 0.625,
                "prediction": 1,
                "expected_value": 0.35,
                "label": "positive",
            },
            "threshold": 0.6,
            "target_unit": "percent",
            "latency_ms": 0.8,
            "predicted_at": "2026-01-01T00:00:00+00:00",
        }
    )
    assert "62.5%" in pct_rendered
    assert "+0.35%" in pct_rendered
    assert "35.00%" not in pct_rendered
