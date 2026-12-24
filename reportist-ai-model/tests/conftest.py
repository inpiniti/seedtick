from __future__ import annotations

import json
import pickle
from pathlib import Path

import numpy as np
import pandas as pd
import pytest
from sklearn.linear_model import LinearRegression, LogisticRegression

from app.config import Settings
from app.main import create_app

FEATURES = ["a", "b", "c"]


def write_sklearn_model(root: Path, model_id: str = "demo_clf") -> Path:
    folder = root / model_id
    folder.mkdir(parents=True)
    X = pd.DataFrame(
        {
            "a": [0.0, 1.0, 2.0, 3.0, 4.0, 5.0],
            "b": [1.0, 1.0, 2.0, 2.0, 3.0, 3.0],
            "c": [5.0, 4.0, 3.0, 2.0, 1.0, 0.0],
        }
    )
    y = np.array([0, 0, 0, 1, 1, 1])
    clf = LogisticRegression(max_iter=200).fit(X, y)
    reg = LinearRegression().fit(X, y.astype(float))
    with (folder / "model.pkl").open("wb") as fh:
        pickle.dump({"classifier": clf, "regressor": reg}, fh)
    meta = {
        "id": model_id,
        "name": "데모 분류·회귀",
        "description": "테스트용 모델이에요",
        "purpose": "테스트해요",
        "version": "0.1.0",
        "created_at": "2026-01-01",
        "kind": "sklearn_pickle",
        "predictor": "classifier_regressor",
        "feature_columns": FEATURES,
        "threshold": 0.5,
        "metrics": {"test_auc": 0.9, "train_rows": 6},
        "tags": ["demo"],
        "model_file": "model.pkl",
        "sample_input": {"a": 1.0, "b": 2.0, "c": 3.0},
    }
    (folder / "meta.json").write_text(json.dumps(meta), encoding="utf-8")
    return folder


@pytest.fixture()
def client(tmp_path):
    model_dir = tmp_path / "models"
    write_sklearn_model(model_dir)
    app = create_app(Settings(model_dir=model_dir, secret=None))
    from fastapi.testclient import TestClient

    return TestClient(app)
