"""reportist-ai-model 앱 진입점. 모델 저장(카탈로그)과 예측만 담당해요."""

from __future__ import annotations

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import HTMLResponse

from .api.routes import make_router
from .config import Settings
from .config import settings as default_settings
from .domain.catalog import ModelStore
from .domain.predictor import Predictor
from .ui import UI_HTML


def create_app(
    app_settings: Settings | None = None,
    store: ModelStore | None = None,
    predictor: Predictor | None = None,
) -> FastAPI:
    cfg = app_settings or default_settings
    store = store or ModelStore(cfg.model_dir)
    predictor = predictor or Predictor()

    app = FastAPI(
        title="Reportist AI Model",
        description="저장된 AI 모델 카탈로그와 예측만 담당하는 모델 서빙 서버",
        version="0.1.0",
    )
    app.add_middleware(
        CORSMiddleware,
        allow_origins=["*"],
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )
    app.include_router(make_router(store, predictor, cfg.secret))

    @app.get("/", response_class=HTMLResponse, include_in_schema=False)
    def index() -> str:
        return UI_HTML

    return app


app = create_app()
