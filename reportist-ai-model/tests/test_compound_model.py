"""실제 등록된 compound_lgbm 모델로 예측이 되는지 확인해요 (아티팩트가 있을 때만)."""

from __future__ import annotations

import math
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app.config import Settings
from app.main import create_app

PROJECT_MODEL_DIR = Path(__file__).resolve().parent.parent / "data" / "models"


@pytest.mark.skipif(
    not (PROJECT_MODEL_DIR / "compound_lgbm" / "reg_model.txt").is_file(),
    reason="compound_lgbm 아티팩트가 없어요",
)
def test_compound_model_predicts():
    app = create_app(Settings(model_dir=PROJECT_MODEL_DIR, secret=None))
    client = TestClient(app)

    detail = client.get("/api/models/compound_lgbm").json()
    assert detail["status"] == "ready"
    assert len(detail["feature_columns"]) == 48
    assert detail["predictor"] == "classifier_regressor"

    sample = detail["sample_input"]
    assert set(sample) == set(detail["feature_columns"])
    res = client.post("/api/models/compound_lgbm/predict", json=sample)
    assert res.status_code == 200
    body = res.json()
    outputs = body["outputs"]
    assert 0.0 <= outputs["probability"] <= 1.0
    assert math.isfinite(outputs["expected_value"])
    assert outputs["label"] in ("positive", "negative")
