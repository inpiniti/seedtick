"""HF Gradio Space 진입점: 게이트웨이 관리 페이지와 같은 레이아웃의 Gradio UI를 launch로 서빙해요.

ZeroGPU(zero-a10g) Space는 플랫폼이 7860 포트를 점유하므로 uvicorn 직접 실행이
안 돼요. 그래서 Space에서는 Gradio UI만 서빙하고, FastAPI REST API(`fastapi_app`)는
run.py/Docker 배포에서 그대로 유지해요.

화면 구성은 FastAPI 커스텀 UI(`app/ui.py`)와 같은 다크 테마:
왼쪽 모델 목록, 오른쪽 상세 카드(개요·입출력·성능), 폼/JSON 예측 테스트.
"""

from __future__ import annotations

import html
import json
import time
from datetime import UTC, datetime

import gradio as gr

from app.config import Settings
from app.domain.catalog import ModelEntry, ModelStore, build_output_schema
from app.domain.predictor import ModelNotReadyError, PredictionInputError, Predictor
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


SPACE_CSS = """
.gradio-container{background:#0a0a0b!important;color:#ececf1!important;max-width:none!important;width:100%!important;
margin:0!important;padding:0!important;height:100dvh!important;overflow:hidden!important;
--body-background-fill:#0a0a0b;--background-fill-primary:#101012;--background-fill-secondary:#151518;
--block-background-fill:#101012;--block-border-color:#26262b;--input-background-fill:#17171a;
--border-color-primary:#26262b;--border-color-accent:#32323a;--body-text-color:#ececf1;
--body-text-color-subdued:#9a9aa3;--label-text-color:#9a9aa3;--label-background-fill:transparent;
--button-secondary-background-fill:#26262c;--button-secondary-background-fill-hover:#303038;
--button-secondary-border-color:#32323a;--button-secondary-text-color:#ececf1;
--button-primary-background-fill:#2f6fed;--button-primary-background-fill-hover:#3d7dff;
--button-primary-text-color:#fff;--button-primary-border-color:transparent}
.gradio-container footer{display:none!important}
.gradio-container .contain{max-width:none!important;width:100%!important;margin:0!important;padding:0!important}
.gradio-container .main.fillable{width:100%!important;max-width:none!important;margin:0!important;padding:0!important}
.gradio-container .main.fillable>.wrap{width:100%!important;max-width:none!important;margin:0!important;padding:0!important}
body{background:#0a0a0b!important;overflow:hidden!important}
.aim-layout{gap:0!important;padding:0!important;flex-wrap:nowrap!important}
.aim-layout label span{background:transparent!important;color:#9a9aa3!important}
.aim-side [data-testid="block-info"]{display:none!important}
.aim-main [data-testid="block-info"]{background:transparent!important;color:#9a9aa3!important}
.aim-sub{color:#ececf1;font-size:13px;font-weight:650;margin:14px 0 4px}
.aim-head{display:flex;align-items:center;gap:14px;height:52px;box-sizing:border-box;padding:8px 16px;border-bottom:1px solid #26262b;background:#101012}
.aim-head h1{font-size:14px;font-weight:650;margin:0;color:#ececf1}
.aim-head .hint{color:#6d6d76;font-size:12.5px}
.aim-side{background:#101012;border-right:1px solid #26262b;padding:12px!important;width:304px!important;
flex:0 0 304px!important;height:calc(100dvh - 53px);overflow-y:auto;border-radius:0!important;box-sizing:border-box}
.aim-side .form{background:transparent!important;border:none!important;box-shadow:none!important;padding:0!important}
.aim-model-radio input[type="radio"]{display:none!important}
.aim-model-radio label span{font-weight:600}
@media (max-width:900px){
.aim-layout{flex-wrap:wrap!important}
.aim-side{width:100%!important;flex:1 1 100%!important;height:auto!important;max-height:36dvh;border-right:none;border-bottom:1px solid #26262b}
.aim-main{height:calc(100dvh - 53px - 36dvh)!important}
}
.aim-model-radio fieldset{border:none!important;background:transparent!important;box-shadow:none!important}
.aim-model-radio label{display:block!important;width:100%;padding:10px 11px!important;border-radius:10px!important;
border:1px solid transparent!important;background:transparent!important;margin:0 0 4px!important;cursor:pointer}
.aim-model-radio label:hover{background:#1c1c20!important}
.aim-model-radio label:has(input:checked){background:#232329!important;border-color:#32323a!important}
.aim-model-radio label span{color:#ececf1!important;font-weight:600}
.aim-main{flex:1!important;min-width:0!important;height:calc(100dvh - 53px);overflow-y:auto!important;
padding:22px 20px 40px!important;background:#0a0a0b;border-radius:0!important;box-sizing:border-box}
.aim-main{flex-direction:column!important}
.aim-wrap{max-width:880px;margin:0 auto;width:100%}
.aim-main .tabs{background:transparent!important}
.aim-main .tabitem{border-color:#26262b!important}
.aim-card{background:#101012;border:1px solid #26262b;border-radius:16px;padding:18px;margin-bottom:14px;color:#ececf1}
.aim-card h3{font-size:14px;font-weight:700;margin:0 0 10px;color:#ececf1}
.aim-card p{color:#9a9aa3;font-size:14px;line-height:1.65;white-space:pre-wrap;margin:0}
.aim-card p + p{margin-top:8px}
.aim-detail-head h2{font-size:20px;font-weight:700;margin:0 0 6px;color:#ececf1}
.aim-model-id{font-family:ui-monospace,monospace;font-size:12.5px;color:#9a9aa3}
.aim-badge-row{display:flex;gap:6px;flex-wrap:wrap;margin-top:8px}
.aim-badge{display:inline-flex;align-items:center;border-radius:999px;border:1px solid #32323a;padding:1px 8px;
font-size:11.5px;font-weight:600;line-height:1.6;white-space:nowrap;color:#9a9aa3}
.aim-badge.green{border-color:rgba(62,207,142,.45);color:#3ecf8e;background:rgba(47,191,113,.1)}
.aim-badge.red{border-color:rgba(242,85,90,.45);color:#ff8f94;background:rgba(242,85,90,.1)}
.aim-kv{display:flex;flex-direction:column;margin:0}
.aim-kv-row{display:flex;gap:12px;padding:9px 0;border-bottom:1px solid #26262b;font-size:13.5px}
.aim-kv-row:last-child{border-bottom:none}
.aim-kv-row dt{width:170px;flex-shrink:0;color:#6d6d76}
.aim-kv-row dd{margin:0;min-width:0;word-break:break-word;color:#ececf1}
.aim-metric-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(190px,1fr));gap:10px}
.aim-metric{background:#151518;border:1px solid #26262b;border-radius:12px;padding:12px}
.aim-metric .k{font-size:12px;color:#9a9aa3;margin-bottom:4px}
.aim-metric .v{font-size:17px;font-weight:700;color:#ececf1}
.aim-card details{margin-top:12px;color:#9a9aa3;font-size:12.5px}
.aim-card details pre{background:#0a0a0b;border:1px solid #26262b;border-radius:10px;padding:12px;overflow:auto;font-size:12px;line-height:1.6}
.aim-result-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(190px,1fr));gap:10px}
.aim-result-cell{background:#151518;border:1px solid #26262b;border-radius:12px;padding:14px}
.aim-result-cell .k{font-size:12.5px;color:#9a9aa3;margin-bottom:4px}
.aim-result-cell .v{font-size:22px;font-weight:800;color:#ececf1}
.aim-result-cell .sub{font-size:12px;color:#6d6d76;margin-top:2px}
.aim-error{background:rgba(242,85,90,.12);border:1px solid rgba(242,85,90,.4);color:#ffb3b8;
border-radius:12px;padding:14px;font-size:13.5px;white-space:pre-wrap;margin-bottom:14px}
.aim-empty{color:#6d6d76;font-size:14px;padding:28px 8px;text-align:center}
.aim-predict{background:#101012!important;border:1px solid #26262b!important;border-radius:16px!important;padding:18px!important}
.aim-predict .block{background:transparent!important;border-color:transparent!important;box-shadow:none!important}
.aim-predict-title{font-size:14px;font-weight:700;margin:0 0 6px;color:#ececf1}
"""


def _esc(value: object) -> str:
    return html.escape(str(value if value is not None else ""), quote=True)


def _fmt_num(key: str, value: object) -> str:
    if not isinstance(value, (int, float)) or isinstance(value, bool):
        return str(value)
    if key.endswith("_rows") or "count" in key or key in ("best_iteration", "horizon_days"):
        return f"{int(value):,}"
    if key.endswith("_pct"):
        return f"{value:.2f}%"
    lower = key.lower()
    if "auc" in lower or lower.endswith("_ic") or lower.endswith("_corr"):
        return f"{value:.4f}"
    if any(token in lower for token in ("rate", "ret", "accuracy")) and abs(value) <= 1.5:
        return f"{value * 100:.2f}%"
    return f"{int(value):,}" if float(value).is_integer() else str(round(value, 4))


def _status_badge(status: str) -> str:
    if status == "ready":
        return '<span class="aim-badge green">준비됐어요</span>'
    if status == "missing_artifact":
        return '<span class="aim-badge red">파일이 없어요</span>'
    return '<span class="aim-badge red">확인해 주세요</span>'


def detail_html(entry: ModelEntry) -> str:
    """FastAPI 커스텀 UI의 상세 화면과 같은 섹션을 HTML로 그려요."""
    meta = entry.meta
    sample = meta.sample_input or {}
    feat_badges = " ".join(
        f'<span class="aim-badge">{i + 1}. {_esc(name)}</span>'
        for i, name in enumerate(meta.feature_columns)
    )
    props = build_output_schema(meta).get("properties", {})
    out_rows = "".join(
        f'<div class="aim-kv-row"><dt>{_esc(k)}</dt><dd>{_esc(v.get("type", ""))}</dd></div>'
        for k, v in props.items()
    ) or '<div class="aim-kv-row"><dt>출력</dt><dd>예측 결과를 반환해요</dd></div>'

    metric_cells = "".join(
        f'<div class="aim-metric"><div class="k">{_esc(k)}</div>'
        f'<div class="v">{_esc(_fmt_num(k, v))}</div></div>'
        for k, v in (meta.metrics or {}).items()
        if k != "feature_columns" and not isinstance(v, (dict, list))
    )
    if metric_cells:
        metrics_html = (
            f'<div class="aim-metric-grid">{metric_cells}</div>'
            f'<details><summary>원본 지표 전체 보기</summary>'
            f'<pre>{_esc(json.dumps(meta.metrics, ensure_ascii=False, indent=2))}</pre></details>'
        )
    else:
        metrics_html = "<p>아직 기록된 성능 지표가 없어요</p>"

    artifact_rows = ""
    for artifact in entry.artifacts:
        size_text = (
            f'{artifact["size_bytes"] // 1024:,} KB' if artifact["exists"] else "없어요"
        )
        artifact_rows += (
            f'<div class="aim-kv-row"><dt>{_esc(artifact["file"])}</dt>'
            f"<dd>{_esc(size_text)}</dd></div>"
        )
    tag_badges = "".join(f'<span class="aim-badge">{_esc(t)}</span>' for t in meta.tags)
    threshold_badge = (
        f'<span class="aim-badge">기준값 {_esc(meta.threshold)}</span>'
        if meta.threshold is not None
        else ""
    )
    error_box = (
        f'<div class="aim-error">{_esc(entry.error)}\n파일을 넣은 뒤 새로고침해 주세요.</div>'
        if entry.error
        else ""
    )
    created = f" · {meta.created_at}에 만들었어요" if meta.created_at else ""
    sample_hint = " · ".join(f"{k}: {v}" for k, v in list(sample.items())[:3])

    return (
        f'<div class="aim-detail-head"><h2>{_esc(meta.name)}</h2>'
        f'<div class="aim-model-id">{_esc(meta.id)} · v{_esc(meta.version)}{_esc(created)}</div>'
        f'<div class="aim-badge-row">{_status_badge(entry.status)}'
        f'<span class="aim-badge">{_esc(meta.kind)}</span>'
        f'<span class="aim-badge">{_esc(meta.predictor)}</span>{threshold_badge}{tag_badges}</div></div>'
        f"{error_box}"
        f'<section class="aim-card"><h3>개요</h3>'
        f"<p>{_esc(meta.description or '설명이 아직 없어요')}</p>"
        + (f"<p><strong>목적.</strong> {_esc(meta.purpose)}</p>" if meta.purpose else "")
        + "</section>"
        f'<section class="aim-card"><h3>입력 데이터 · {len(meta.feature_columns)}개</h3>'
        f"<p>아래 예측 테스트에서 이 피처들을 입력해요."
        + (f" 예시: {sample_hint}" if sample_hint else "")
        + f'</p><div style="margin-top:10px;line-height:2.2">{feat_badges}</div></section>'
        f'<section class="aim-card"><h3>출력 데이터</h3>'
        + (f"<p>{_esc(meta.output_description)}</p>" if meta.output_description else "")
        + f'<dl class="aim-kv">{out_rows}</dl></section>'
        f'<section class="aim-card"><h3>성능</h3>{metrics_html}</section>'
        f'<section class="aim-card"><h3>파일</h3><dl class="aim-kv">{artifact_rows}</dl></section>'
    )


def result_html(response: dict) -> str:
    """예측 응답을 FastAPI UI와 같은 결과 카드 HTML로 그려요."""
    outputs = response.get("outputs") or {}
    cells: list[str] = []
    if outputs.get("probability") is not None:
        prob = float(outputs["probability"])
        cells.append(
            '<div class="aim-result-cell"><div class="k">확률</div>'
            f'<div class="v">{prob * 100:.1f}%</div><div class="sub">{prob:.4f}</div></div>'
        )
    if outputs.get("expected_value") is not None:
        ev = float(outputs["expected_value"])
        if response.get("target_unit") == "percent":
            shown = f"{ev:+.2f}%"
        else:
            shown = f"{ev * 100:.2f}%" if abs(ev) <= 1.5 else f"{ev:.4f}"
        cells.append(
            '<div class="aim-result-cell"><div class="k">기대값</div>'
            f'<div class="v">{shown}</div><div class="sub">{ev}</div></div>'
        )
    if outputs.get("label") is not None:
        label_text = "긍정 신호예요" if outputs["label"] == "positive" else "부정 신호예요"
        cells.append(
            '<div class="aim-result-cell"><div class="k">신호</div>'
            f'<div class="v" style="font-size:17px">{label_text}</div>'
            f'<div class="sub">기준값 {_esc(response.get("threshold"))}</div></div>'
        )
    if outputs.get("prediction") is not None and outputs.get("probability") is None:
        raw_pred = outputs["prediction"]
        shown_pred = (
            f"{float(raw_pred):.4f}"
            if isinstance(raw_pred, (int, float)) and not isinstance(raw_pred, bool)
            else str(raw_pred)
        )
        cells.append(
            '<div class="aim-result-cell"><div class="k">예측값</div>'
            f'<div class="v">{_esc(shown_pred)}</div>'
            f'<div class="sub">{_esc(raw_pred)}</div></div>'
        )
    meta_line = ""
    if response.get("latency_ms") is not None:
        meta_line = f'{response["latency_ms"]}ms'
    if response.get("predicted_at"):
        meta_line += f' · {_esc(response["predicted_at"])}'
    return (
        '<div class="aim-result-grid">'
        + "".join(cells)
        + "</div>"
        + f'<div style="margin-top:10px;color:#6d6d76;font-size:12.5px">{meta_line}</div>'
        + f'<details open><summary>응답 원본 보기</summary>'
        f'<pre>{_esc(json.dumps(response, ensure_ascii=False, indent=2))}</pre></details>'
    )


def error_html(message: str) -> str:
    return f'<div class="aim-error">{_esc(message)}</div>'


def _choice_label(entry: ModelEntry) -> str:
    return f"{entry.meta.name} ({entry.meta.id})"


def build_gradio_app(store: ModelStore, predictor: Predictor) -> gr.Blocks:
    def entries_now() -> list[ModelEntry]:
        return store.list()

    def choices_now() -> list[tuple[str, str]]:
        return [(_choice_label(e), e.meta.id) for e in entries_now()]

    def first_id() -> str | None:
        items = entries_now()
        return items[0].meta.id if items else None

    def detail_for(model_id: str | None) -> str:
        entry = store.get(model_id or "")
        if entry is None:
            return '<div class="aim-empty">모델을 골라 주세요</div>'
        return detail_html(entry)

    def fill_sample(model_id: str | None) -> str:
        entry = store.get(model_id or "")
        if entry is None:
            return "{}"
        sample = entry.meta.sample_input or {name: 0.0 for name in entry.meta.feature_columns}
        return json.dumps(sample, ensure_ascii=False, indent=2)

    def run_and_render(model_id: str | None, inputs: dict) -> str:
        entry = store.get(model_id or "")
        if entry is None:
            return error_html("모델을 찾을 수 없어요. 목록에서 모델을 골라 주세요.")
        started = time.perf_counter()
        try:
            outputs = predictor.predict(entry, inputs)
        except PredictionInputError as exc:
            return error_html(str(exc))
        except ModelNotReadyError as exc:
            return error_html(str(exc))
        except Exception as exc:  # noqa: BLE001 - 화면에서는 오류 문장으로 돌려줘요
            return error_html(f"예측하지 못했어요: {exc}")
        return result_html(
            {
                "model_id": entry.meta.id,
                "version": entry.meta.version,
                "predicted_at": datetime.now(UTC).isoformat(),
                "latency_ms": round((time.perf_counter() - started) * 1000, 2),
                "inputs": {name: inputs[name] for name in entry.meta.feature_columns},
                "outputs": outputs,
                "threshold": entry.meta.threshold,
                "target_unit": entry.meta.metrics.get("target_unit"),
            }
        )

    def predict_json_html(model_id: str | None, payload: str) -> str:
        try:
            inputs = json.loads(payload or "{}")
        except json.JSONDecodeError as exc:
            return error_html(f"JSON 형식이 맞지 않아요. {{ }} 안에 키와 값을 넣어 주세요. ({exc})")
        if not isinstance(inputs, dict):
            return error_html("객체 형태의 입력값을 보내 주세요.")
        if isinstance(inputs.get("inputs"), dict):
            inputs = inputs["inputs"]
        return run_and_render(model_id, inputs)

    def filter_models(query: str | None, current: str | None):
        q = (query or "").strip().lower()
        items = [
            e
            for e in entries_now()
            if not q or q in f"{e.meta.name} {e.meta.id} {e.meta.description}".lower()
        ]
        choices = [(_choice_label(e), e.meta.id) for e in items]
        ids = [e.meta.id for e in items]
        value = current if current in ids else (ids[0] if ids else None)
        return gr.update(choices=choices, value=value)

    with gr.Blocks(title="AI 모델 관리") as demo:
        gr.HTML(
            '<div class="aim-head"><h1>AI 모델 관리</h1>'
            '<span class="hint">저장된 모델 카탈로그와 예측 테스트예요</span></div>'
        )
        with gr.Row(equal_height=False, elem_classes="aim-layout"):
            with gr.Column(scale=1, min_width=280, elem_classes="aim-side"):
                search_box = gr.Textbox(
                    label="모델 검색", placeholder="모델 검색", lines=1,
                    elem_classes="aim-search",
                )
                model_radio = gr.Radio(
                    choices=choices_now(),
                    value=first_id(),
                    label="모델 목록",
                    elem_classes="aim-model-radio",
                )
                refresh_button = gr.Button("새로고침")
            with gr.Column(scale=3, elem_classes="aim-main"):
                with gr.Column(elem_classes="aim-wrap"):
                    detail_out = gr.HTML(value=detail_for(first_id()))
                    with gr.Group(elem_classes="aim-predict"):
                        gr.HTML('<h3 class="aim-predict-title">예측 테스트</h3>')
                        gr.HTML('<div class="aim-sub">폼 입력</div>')

                        @gr.render(inputs=model_radio)
                        def render_form(model_id: str | None):
                            entry = store.get(model_id or "")
                            if entry is None:
                                gr.Markdown("모델을 골라 주세요")
                                return
                            sample = entry.meta.sample_input or {}
                            feature_columns = list(entry.meta.feature_columns)
                            boxes = []
                            chunk = 3
                            for start in range(0, len(feature_columns), chunk):
                                with gr.Row():
                                    for name in feature_columns[start : start + chunk]:
                                        default = sample.get(name, 0.0)
                                        boxes.append(
                                            gr.Number(
                                                label=name,
                                                value=float(default)
                                                if isinstance(default, (int, float))
                                                else 0.0,
                                            )
                                        )
                            form_out = gr.HTML()
                            form_button = gr.Button("예측하기", variant="primary")

                            def predict_form(*values: float | None) -> str:
                                inputs: dict[str, float] = {}
                                missing: list[str] = []
                                for name, value in zip(feature_columns, values, strict=True):
                                    if value is None:
                                        missing.append(name)
                                    else:
                                        inputs[name] = float(value)
                                if missing:
                                    return error_html(
                                        "아직 비어 있는 값이 있어요. 채워 주세요: "
                                        + ", ".join(missing)
                                    )
                                return run_and_render(entry.meta.id, inputs)

                            form_button.click(predict_form, boxes, form_out)

                        gr.HTML('<div class="aim-sub">JSON 입력</div>')
                        json_box = gr.Textbox(
                            value=fill_sample(first_id()),
                            label="입력 JSON",
                            lines=12,
                        )
                        json_button = gr.Button("예측하기", variant="primary")
                        json_out = gr.HTML()
                        json_button.click(
                            predict_json_html, [model_radio, json_box], json_out
                        )
        search_box.change(filter_models, [search_box, model_radio], model_radio)
        refresh_button.click(filter_models, [search_box, model_radio], model_radio)
        model_radio.change(detail_for, model_radio, detail_out)
        model_radio.change(fill_sample, model_radio, json_box)
    return demo


settings = Settings.from_env()
store = ModelStore(settings.model_dir)
predictor = Predictor()
fastapi_app = create_app(settings, store=store, predictor=predictor)
demo = build_gradio_app(store, predictor)

if __name__ == "__main__":
    # ZeroGPU(zero-a10g) Space는 플랫폼 서버가 7860을 점유하므로 uvicorn 직접 바인딩 대신
    # Gradio 런타임에 launch로 서빙해요. REST API는 run.py/FastAPI 배포에서 유지해요.
    demo.launch(
        theme=gr.themes.Soft(primary_hue="blue", neutral_hue="zinc"),
        css=SPACE_CSS,
    )
