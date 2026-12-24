"""HF Gradio Space 진입점(app.py)이 FastAPI와 /gradio 마운트를 제공하는지 확인해요."""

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
    client = TestClient(module.app)

    health = client.get("/health")
    assert health.status_code == 200
    assert health.json()["models"] == 1

    listed = client.get("/api/models")
    assert listed.status_code == 200
    assert [m["id"] for m in listed.json()["models"]] == ["demo_clf"]

    gradio_page = client.get("/gradio/", follow_redirects=False)
    assert gradio_page.status_code in (200, 307)
