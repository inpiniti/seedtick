---
title: Reportist AI Model
emoji: 🧠
colorFrom: blue
colorTo: indigo
sdk: gradio
app_file: app.py
app_port: 7860
pinned: false
---

# Reportist AI Model

저장된 AI 모델을 카탈로그로 보여 주고, 입력 데이터를 넣으면 예측을 돌려주는 모델 서빙 서버예요.
모델 저장과 예측만 담당해요. 학습은 `reportist-analyzer` 스크립트와 `persistent-lab`이 하고,
호출은 나중에 `api-gateway` 잡으로 감쌀 수 있어요.

## 화면

- 왼쪽: 등록된 모델 목록 (검색·상태 배지)
- 오른쪽: 모델을 고르면 개요(설명·목적), 입력 데이터, 출력 데이터, 성능 지표, 예측 테스트가 나와요
- 예측 테스트는 폼 입력과 JSON 입력을 모두 지원해요

`reportist-ai-gateway` 관리 페이지와 같은 좌측 목록 + 우측 상세 레이아웃이에요.

## API

| 메서드 | 경로 | 설명 |
| :--- | :--- | :--- |
| GET | `/health` | 상태와 준비된 모델 수 |
| GET | `/api/models` | 모델 목록 (공개) |
| GET | `/api/models/{model_id}` | 모델 상세 + 입출력 스키마 + 성능 지표 (공개) |
| POST | `/api/models/{model_id}/predict` | 피처를 넣으면 예측을 돌려줘요 |

예측 요청은 피처 객체를 그대로 보내요 (`{ "inputs": {...} }` 형태도 받아요).

```bash
curl -X POST localhost:8000/api/models/timing_lgbm/predict \
  -H 'Content-Type: application/json' \
  -d '{"ret_1d": 0.01, ...}'
```

응답의 `outputs`는 모델 종류에 따라 달라요.

- `classifier_regressor`: `probability`, `prediction`, `expected_value`, (기준값이 있으면) `label`
- `classifier`: `probability`, `prediction`
- `regressor`: `prediction`

## 모델 등록 (파일 배치)

```
data/models/<model_id>/
  meta.json        # 이름·설명·목적·생성일·피처·성능 지표·아티팩트 파일명
  clf_model.txt    # lgbm_native 분류기
  reg_model.txt    # lgbm_native 회귀기
```

지원 형식은 `lgbm_native`(LightGBM Booster 텍스트)와 `sklearn_pickle`(dict 또는 단일 estimator)예요.
`meta.json`의 `feature_columns`가 입력 스키마가 되고, 누락된 피처는 400으로 알려 줘요.

첫 모델인 `timing_lgbm`은 analyzer의 타이밍 모델을 복사해 등록했어요. 다시 등록하려면:

```bash
python scripts/register_timing_model.py
```

## 실행

```bash
pip install -r requirements.txt
python run.py            # http://localhost:8000 (로컬 개발)
python app.py            # http://localhost:7860 (HF Gradio Space 진입점, Gradio UI launch)
pytest -q
```

HF Space에는 `app.py`, `app/` 패키지, `data/models/`, `requirements.txt`와
`sdk: gradio` README frontmatter를 올리고, 예측은 CPU로 처리해요 (GPU 불필요).
단, ZeroGPU(`zero-a10g`) Space는 플랫폼 서버가 7860을 점유해 uvicorn 직접 실행이
안 되므로 Space에서는 Gradio UI만 서빙하고, REST API는 `run.py`/Docker 배포에서 유지해요.

## 환경 변수

| 이름 | 설명 |
| :--- | :--- |
| `AI_MODEL_DIR` | 모델 폴더 (기본값 `data/models`) |
| `AI_MODEL_SECRET` | 설정하면 예측 POST에 `X-Model-Secret` 또는 `Authorization: Bearer`가 필요해요 |

## api-gateway 연동 (후속)

`api-gateway`의 잡 레지스트리에 이 서버의 예측을 감싼 잡을 추가하면 돼요.
잡의 `inputSchema`/`outputSchema`에 모델 상세 API가 주는 스키마를 그대로 쓰면 돼요.
