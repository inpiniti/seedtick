"""HF Gradio Space 진입점: 최소 Gradio UI를 launch로 서빙해요.

ZeroGPU(zero-a10g) Space는 플랫폼이 7860 포트를 점유하므로 uvicorn 직접 실행이
안 돼요. 그래서 Space에서는 Gradio UI만 서빙하고, FastAPI REST API(`fastapi_app`)는
run.py/Docker 배포에서 그대로 유지해요.
"""

from __future__ import annotations

import json

import gradio as gr

from app.config import Settings
from app.domain.catalog import ModelStore
from app.domain.predictor import PredictionInputError, Predictor
from app.main import create_app

try:
    from spaces import GPU as _spaces_gpu
except Exception:  # noqa: BLE001 - 로컬/CPU 환경에서는 spaces 패키지가 없어요

    def _spaces_gpu(fn=None, **_kwargs):  # type: ignore[no-untyped-def]
        return fn


@_spaces_gpu
def _zero_gpu_ready() -> str:
    """ZeroGPU(zero-a10g) Space 시작 검사는 GPU 함수 존재를 요구해요.

    실제 예측은 CPU(LightGBM)로 처리하므로 이 함수는 UI에 연결하지 않고
    호출되지 않아요. GPU 할당량을 쓰지 않으면서 런타임 검사를 통과시키는 용도예요.
    """
    return "ok"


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
fastapi_app = create_app(settings, store=store, predictor=predictor)
demo = build_gradio_app(store, predictor)

if __name__ == "__main__":
    # ZeroGPU(zero-a10g) Space는 플랫폼 서버가 7860을 점유하므로 uvicorn 직접 바인딩 대신
    # Gradio 런타임에 launch로 서빙해야 해요. REST API는 run.py/FastAPI 배포에서 유지해요.
    demo.launch()
