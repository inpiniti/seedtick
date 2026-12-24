"""HF Gradio Space 진입점: FastAPI(기존 UI·REST API)를 유지하고 최소 Gradio UI를 /gradio에 마운트해요.

- `/`           : 기존 커스텀 모델 열람 UI
- `/api/models` : REST API (api-gateway 연동용으로 그대로 유지)
- `/gradio/`    : Space 런타임 기대를 충족하는 최소 Gradio 예측 UI

Space는 app.py를 실행하고 7860 포트를 기다려요.
"""

from __future__ import annotations

import json

import gradio as gr
import uvicorn

from app.config import Settings
from app.domain.catalog import ModelStore
from app.domain.predictor import PredictionInputError, Predictor
from app.main import create_app


def build_gradio_app(store: ModelStore, predictor: Predictor) -> gr.Blocks:
    entries = store.list()
    choices = [entry.meta.id for entry in entries]

    def fill_sample(model_id: str | None) -> str:
        entry = store.get(model_id or "")
        if entry is None:
            return "{}"
        sample = entry.meta.sample_input or {
            name: 0.0 for name in entry.meta.feature_columns
        }
        return json.dumps(sample, ensure_ascii=False, indent=2)

    def run_predict(model_id: str | None, payload: str) -> str:
        entry = store.get(model_id or "")
        if entry is None:
            return json.dumps({"error": "모델을 찾을 수 없어요."}, ensure_ascii=False)
        try:
            inputs = json.loads(payload or "{}")
        except json.JSONDecodeError as exc:
            return json.dumps({"error": f"JSON이 올바르지 않아요: {exc}"}, ensure_ascii=False)
        if isinstance(inputs, dict) and isinstance(inputs.get("inputs"), dict):
            inputs = inputs["inputs"]
        try:
            outputs = predictor.predict(entry, inputs)
        except PredictionInputError as exc:
            return json.dumps({"error": str(exc)}, ensure_ascii=False)
        except Exception as exc:  # noqa: BLE001 - UI에서는 오류 문장으로 돌려줘요
            return json.dumps({"error": f"예측하지 못했어요: {exc}"}, ensure_ascii=False)
        return json.dumps(outputs, ensure_ascii=False, indent=2)

    with gr.Blocks(title="Reportist AI Model") as demo:
        gr.Markdown(
            "# Reportist AI Model\n"
            "저장된 모델 카탈로그와 예측 서버예요. 전체 UI와 REST API는 "
            "이 Space의 루트(`/`)와 `/api/models`를 참고하세요."
        )
        model_dropdown = gr.Dropdown(
            choices=choices,
            value=choices[0] if choices else None,
            label="모델",
        )
        payload_box = gr.Textbox(
            value=fill_sample(choices[0] if choices else None),
            label="입력 JSON",
            lines=12,
        )
        run_button = gr.Button("예측하기", variant="primary")
        output_box = gr.Textbox(label="예측 결과", lines=10)
        model_dropdown.change(fill_sample, model_dropdown, payload_box)
        run_button.click(run_predict, [model_dropdown, payload_box], output_box)
    return demo


settings = Settings.from_env()
store = ModelStore(settings.model_dir)
predictor = Predictor()
app = create_app(settings, store=store, predictor=predictor)
app = gr.mount_gradio_app(app, build_gradio_app(store, predictor), path="/gradio")

if __name__ == "__main__":
    uvicorn.run(app, host="0.0.0.0", port=7860)
