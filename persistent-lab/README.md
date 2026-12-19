# Persistent Lab

`reportist-ai-gateway`에 연결해 **현재 챔피언만 유지하면서** 개선 제안을 생성·평가·승격하는 독립형 지속 연구 루프 패키지입니다. 기본으로 `reportist-analyzer`의 타이밍 모델 연구 자산(`timing_drill`)에 연결되어, 정책 설정 또는 LightGBM 타이밍 모델을 반복 개선하며 S&P 500(SPY) 대비 초과수익을 추구합니다.

- **분석·연구 전용**: 브로커 연동, 주문/체결, 매매 실행 로직은 포함하지 않습니다.
- **비밀값은 환경 변수로만**: API 키/시크릿을 코드, 상태 파일, 커밋에 남기지 않습니다.
- **SQLite WAL 영속 상태**: 중단 후에도 실행/실험/이벤트/챔피언 기록을 이어서 연구합니다.
- **챔피언 전용 보존**: 탈락 후보 산출물은 임시(staging) 디렉터리에서 평가 후 삭제하고, 승격된 챔피언 산출물만 보존합니다.

## 요구 사항

- Python 3.11 이상
- 의존성: `httpx`, `numpy`, `pandas`, `pyarrow`, `lightgbm`, `scikit-learn`
- 개발 도구: `pytest`, `ruff`

```powershell
cd persistent-lab
python -m pip install -e ".[dev]"
```

## 환경 변수

`.env.example`을 참고해 환경 변수를 설정합니다. (`.env*` 파일은 git에 커밋하지 않습니다.)

| 변수 | 설명 | 우선순위 |
| :--- | :--- | :--- |
| `PERSISTENT_LAB_GATEWAY_URL` | 게이트웨이 주소 | `PERSISTENT_LAB_GATEWAY_URL` > `AI_GATEWAY_URL` > `http://localhost:3000` |
| `PERSISTENT_LAB_GATEWAY_SECRET` | `Authorization: Bearer <secret>` 값 | `PERSISTENT_LAB_GATEWAY_SECRET` > `AI_GATEWAY_SECRET` > `GATEWAY_SECRET` |
| `PERSISTENT_LAB_MODEL` | 모델 고정(빈 값이면 자동 선택) | `PERSISTENT_LAB_MODEL` > `AI_GATEWAY_MODEL` |
| `PERSISTENT_LAB_STATE_DIR` | 상태 디렉터리 | CLI `--state-dir` > 환경 변수 > `.state` |
| `PERSISTENT_LAB_TIMING_DATA_DIR` | 타이밍 데이터 디렉터리 | CLI `--timing-data-dir` > 환경 변수 > 관례 경로 탐색 |
| `PERSISTENT_LAB_GATEWAY_TIMEOUT_S` | 요청 타임아웃(초) | CLI `--timeout` > 환경 변수 > `60` |
| `PERSISTENT_LAB_GATEWAY_RETRIES` | 재시도 횟수 | CLI `--retries` > 환경 변수 > `2` |
| `PERSISTENT_LAB_OUTPUT_LANGUAGE` | `X-Output-Language` 값 | 기본 `ko` |

PowerShell 예시:

```powershell
$env:AI_GATEWAY_URL = "http://localhost:3000"
$env:AI_GATEWAY_SECRET = "로컬 게이트웨이 시크릿"
$env:PERSISTENT_LAB_STATE_DIR = ".state"
```

## 게이트웨이 연동 규칙

- OpenAI 호환 엔드포인트 사용
  - `GET /v1/models` (모델 카탈로그)
  - `POST /v1/chat/completions` (`Authorization: Bearer <secret>`, `X-Output-Language: ko`, JSON 응답 모드)
- 모델 선택
  - 모델이 비어 있으면 `/v1/models`에서 최고 모델을 자동 선택합니다(지능지수 → 구조화 출력 지원 → 컨텍스트 크기 → 최신성, 채팅 불가/저한도 모델 제외). 목록 조회가 실패하면 `model`을 생략해 게이트웨이 자동 라우팅에 맡깁니다.
  - 자동 선택 모델 호출이 실패하면 `model`을 생략한 게이트웨이 자동 호출로 한 번 폴백합니다.
  - `--model` 또는 환경 변수로 모델을 명시하면 **그 모델로 고정**하며 다른 모델로 대체하지 않습니다.
- LLM은 `{"rationale": "...", "proposal": {...}}` JSON 객체 하나만 출력하도록 요청합니다. JSON/스키마 검증 실패 시 오류를 알려 1회 복구 요청합니다. 복구까지 실패하면 무효 실험(`status=invalid`)으로 기록하고 실행을 `paused` 상태로 멈춥니다.

## 명령줄 사용법

```powershell
# 1) 새 실행 생성 + LLM 없이 기본 챔피언 부트스트랩 (상태: paused / initialized)
python -m persistent_lab init --goal "타이밍 전략을 지속 개선해 SPY 대비 초과수익을 극대화"

# 2) 기본 챔피언을 평가만 빠르게 부트스트랩 (정책 모드, 시드 축소 예시)
python -m persistent_lab init --mode policy --policy-seeds 3 --late-seeds 2 `
  --timing-data-dir ..\reportist-analyzer\data\timing_model

# 3) 루프 진행 (기본 1스텝; --new-run, --run-id, --steps, --max-seconds)
python -m persistent_lab run --run-id 1 --steps 3 --json

# 시간 예산까지 무제한 스텝
python -m persistent_lab run --run-id 1 --steps 0 --max-seconds 3600

# 4) 현황 조회 / 모델 카탈로그 조회
python -m persistent_lab status --run-id 1 --json
python -m persistent_lab models --json
```

공통 옵션:

- `--state-dir PATH`, `--json`
- `--project timing_drill`
- 게이트웨이: `--gateway-url`, `--model`, `--timeout`, `--retries`
- 타이밍 어댑터: `--mode policy|model`, `--timing-data-dir`, `--policy-seeds`, `--late-seeds`, `--cutoff`, `--eval-start`, `--val-end`, `--max-train-rows`, `--max-val-rows`, `--max-holdout-rows`, `--max-estimators`, `--n-jobs`, `--min-delta`
- 실행 선택: `--new-run`, `--run-id`, `--goal`, `--steps`(0=무제한, 이때 `--max-seconds` 필수), `--max-seconds`

`run`/`step`은 `--new-run`이 없으면 `--run-id` 또는 해당 프로젝트의 최신 실행을 이어서 진행합니다. 실행 설정은 상태 DB에 저장된 어댑터 설정을 기본으로 하고, 이번 명령에서 명시한 옵션만 덮어씁니다.

## 타이밍 연구 어댑터 (`timing_drill`)

데이터 디렉터리 기본 구조:

```text
<timing_data_dir>/
  spy_daily.parquet          # date, close
  model/
    v5_cache_4000.pkl        # {"cache": {symbol: {days, closes, probs, exp, seg_dir, seg_days, bad, ...}}}
    v5_dataset.parquet       # date, fut_ret_20d_net, label_profit_20d, fut_ret_5d, 피처 54개
```

무거운 데이터 파일은 저장소에 커밋하지 않으며, 로컬 `reportist-analyzer/data/timing_model`을 `--timing-data-dir` 또는 `PERSISTENT_LAB_TIMING_DATA_DIR`로 지정합니다.

### `--mode policy` (기본)

`v5_cache_4000.pkl` 확률 캐시와 `spy_daily.parquet`로 120봉 챌린지 정책 게임을 시뮬레이션합니다 (`reportist-analyzer`의 `RoundEnv`/`play_seed` 규칙 이식, 동일 시드 결과 일치).

- 제안 스키마: `{"cache_model": "V5_OLD"|"V5_V3RS", "policy": {...}}`
  - `sell_streak` 1..12, `min_hold` 0..60, `exp_gate` bool, `exp_min` -0.2..0.2, `momentum_only` bool, `min_seg_days` 0..60, `trail_pct` null|0.02..0.5, `sell_thr` 0.05..0.95, `q` 0.35..0.98
  - 알 수 없는 키는 거부되며, 생략한 정책 키는 기본값으로 병합됩니다.
- `q` 분위수 임계값은 `cutoff` 이전 확률 표본(`[::7]`)에서 평가마다 계산합니다.
- 평가 구성
  - 전체: `eval_start=cutoff`, 시드 오프셋 `5000`
  - 후반: `eval_start=2025-06-01`, 시드 오프셋 `6000`
- 기록 지표: `alpha_win_rate`, `mean/median_final_capital_x`, `mean/median_alpha_pct`, `mean_trades`, `late_*` 지표와 시드별 결과
- 승격 게이트
  - 주 지표: `alpha_win_rate` 최대화, 최소 개선 `+0.01` (`--min-delta`)
  - 가드레일: `late_alpha_win_rate` 악화 ≤ `0.03`, `median_alpha_pct` 악화 ≤ `5.0`, `mean_trades` 증가 ≤ `10.0`

### `--mode model`

`v5_dataset.parquet`에서 LightGBM 분류기를 학습/평가합니다.

- 기본 제안: `label_profit_20d`, 피처 42개(`OLD31 + V3 8 + RS 3`), `top_quantile=0.20`, LightGBM 기본 파라미터
- 분할: 학습 `date < 2023-11-19`, 검증 `[2023-11-19, 2025-06-01)`, 홀드아웃 `>= 2025-06-01`
- 전처리: 이상치 제외(`|20일 순수익| > 500%` 또는 `|5일 순수익| > 200%`), SPY는 동일 거래일 기준 20일/5일 순수익으로 정렬해 비교
- 라벨: `label_profit_20d` 또는 `label_profit_5d`(5일 순수익 `(1+fut_ret_5d)*(1-0.0105)-1 > 0`)
- 표본 상한(`--max-*-rows`)은 고정 시드로 무작위 추출하며, `0`이면 전체 사용
- 기록 지표: 검증/홀드아웃의 `auc`, `brier`, `top_mean_net_pct`, `top_mean_excess_pct`, `top_excess_win_rate`, `n` 등
- 승격 게이트
  - 주 지표: `val_top_mean_excess_pct` 최대화, 최소 개선 `+0.05` (`--min-delta`)
  - 가드레일: `val_auc` 악화 ≤ `0.003`, `val_brier` 악화 ≤ `0.003`(min), `holdout_top_mean_excess_pct` 악화 ≤ `0.10`, `holdout_top_excess_win_rate` 악화 ≤ `0.01`

## 상태 저장 구조와 승격 동작

```text
<state_dir>/
  persistent_lab.sqlite3     # WAL 모드: runs / experiments / events / champion
  projects/<project>/
    champion/                # 승격된 챔피언 산출물만 보존
      policy: metrics.json, evaluation.json, summary.txt
      model:  model.txt, metadata.json, metrics.json, summary.txt
    staging/                 # 평가 중인 후보 임시 디렉터리 (탈락 시 삭제)
```

- `init_run`은 실행과 함께 LLM 없이 기본 제안을 평가해 최초 챔피언으로 등록합니다.
- 각 스텝은 LLM 제안 → 검증 → 임시 디렉터리 평가 → 승격 게이트 판정 순서로 진행합니다.
- 승격 시 기존 챔피언은 백업으로 옮겼다가 새 산출물을 원자적으로 교체하고 백업을 삭제합니다. 탈락 후보의 산출물은 삭제됩니다.
- 실험 상태: `promoted`(승격) / `rejected`(유효하나 게이트 미통과) / `invalid`(제안 검증 실패) / `failed`(평가 오류)
- `run_steps`는 예산 종료 시 `step_budget`/`time_budget`, 게이트웨이 오류 시 `gateway_error: ...`, 복구 불가 제안은 `proposal_invalid: ...`를 `stop_reason`으로 남기고 `paused` 상태에서 재개할 수 있습니다.

## 검증

```powershell
cd persistent-lab
python -m pytest -q
ruff check .
```

테스트는 합성 타이밍 데이터 픽스처로 정책/모델 어댑터, 게이트웨이 클라이언트, 승격 게이트, 상태 저장소, 루프, CLI를 검증합니다.
