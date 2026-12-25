"""모델 카탈로그/예측 API 라우터."""

from __future__ import annotations

import time
from datetime import UTC, datetime

from fastapi import APIRouter, Depends, HTTPException, Request

from ..domain.catalog import ModelEntry, ModelStore, build_input_schema, build_output_schema
from ..domain.predictor import ModelNotReadyError, PredictionInputError, Predictor


def summary(entry: ModelEntry) -> dict:
    meta = entry.meta
    return {
        "id": meta.id,
        "name": meta.name,
        "description": meta.description,
        "version": meta.version,
        "created_at": meta.created_at,
        "kind": meta.kind,
        "predictor": meta.predictor,
        "tags": meta.tags,
        "feature_count": len(meta.feature_columns),
        "status": entry.status,
        "error": entry.error,
    }


def detail(entry: ModelEntry) -> dict:
    meta = entry.meta
    return {
        **summary(entry),
        "purpose": meta.purpose,
        "output_description": meta.output_description,
        "threshold": meta.threshold,
        "feature_columns": meta.feature_columns,
        "input_schema": build_input_schema(meta),
        "output_schema": build_output_schema(meta),
        "metrics": meta.metrics,
        "sample_input": meta.sample_input,
        "artifacts": entry.artifacts,
    }


def make_router(store: ModelStore, predictor: Predictor, secret: str | None) -> APIRouter:
    router = APIRouter()

    def require_secret(request: Request) -> None:
        if not secret:
            return
        presented = request.headers.get("x-model-secret", "")
        auth = request.headers.get("authorization", "")
        if auth.lower().startswith("bearer "):
            presented = auth[7:].strip()
        if presented != secret:
            raise HTTPException(status_code=401, detail="예측 시크릿이 필요해요. 화면 위쪽에 시크릿을 입력해 주세요.")

    @router.get("/health")
    def health() -> dict:
        entries = store.list()
        return {
            "status": "ok",
            "service": "reportist-ai-model",
            "models": len(entries),
            "ready": sum(1 for e in entries if e.status == "ready"),
        }

    @router.get("/api/models")
    def list_models() -> dict:
        return {"models": [summary(e) for e in store.list()]}

    @router.get("/api/models/{model_id}")
    def get_model(model_id: str) -> dict:
        entry = store.get(model_id)
        if entry is None:
            raise HTTPException(status_code=404, detail="모델을 찾지 못했어요. 목록에서 모델을 골라 주세요.")
        return detail(entry)

    @router.post("/api/models/{model_id}/predict", dependencies=[Depends(require_secret)])
    async def predict(model_id: str, request: Request) -> dict:
        entry = store.get(model_id)
        if entry is None:
            raise HTTPException(status_code=404, detail="모델을 찾지 못했어요. 목록에서 모델을 골라 주세요.")
        try:
            body = await request.json()
        except Exception:  # noqa: BLE001
            raise HTTPException(status_code=400, detail="JSON 본문을 보내 주세요.") from None
        if not isinstance(body, dict):
            raise HTTPException(status_code=400, detail="객체 형태의 입력값을 보내 주세요.")
        inputs = body.get("inputs") if isinstance(body.get("inputs"), dict) else body

        started = time.perf_counter()
        try:
            outputs = predictor.predict(entry, inputs)
        except PredictionInputError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        except ModelNotReadyError as exc:
            raise HTTPException(status_code=503, detail=str(exc)) from exc
        latency_ms = round((time.perf_counter() - started) * 1000, 2)

        return {
            "model_id": entry.meta.id,
            "version": entry.meta.version,
            "predicted_at": datetime.now(UTC).isoformat(),
            "latency_ms": latency_ms,
            "inputs": {name: inputs[name] for name in entry.meta.feature_columns},
            "outputs": outputs,
            "threshold": entry.meta.threshold,
            "target_unit": entry.meta.metrics.get("target_unit"),
        }

    return router
