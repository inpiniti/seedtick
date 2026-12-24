"""실제 등록된 timing_lgbm 모델로 예측이 되는지 확인해요 (아티팩트가 있을 때만)."""

from __future__ import annotations

from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app.config import Settings
from app.main import create_app

PROJECT_MODEL_DIR = Path(__file__).resolve().parent.parent / "data" / "models"


@pytest.mark.skipif(
    not (PROJECT_MODEL_DIR / "timing_lgbm" / "clf_model.txt").is_file(),
    reason="timing 아티팩트가 없어요",
)
def test_timing_model_predicts():
    app = create_app(Settings(model_dir=PROJECT_MODEL_DIR, secret=None))
    client = TestClient(app)

    detail = client.get("/api/models/timing_lgbm").json()
    assert detail["status"] == "ready"
    assert len(detail["feature_columns"]) == 31

    sample = {name: 0.0 for name in detail["feature_columns"]}
    res = client.post("/api/models/timing_lgbm/predict", json=sample)
    assert res.status_code == 200
    outputs = res.json()["outputs"]
    assert 0.0 <= outputs["probability"] <= 1.0
    assert "expected_value" in outputs
