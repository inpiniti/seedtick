# Persistent Lab

`reportist-ai-gateway`에 연결해 **현재 챔피언만 유지하면서** 개선 제안을 생성·평가·승격하는 독립형 지속 연구 루프 패키지입니다. 기본으로 `reportist-analyzer`의 타이밍 모델 연구 자산(`timing_drill`)에 연결되어, 정책 설정, LightGBM 타이밍 모델 또는 종목별 거래 결과 시퀀스 모델을 반복 개선하며 S&P 500(SPY) 대비 초과수익을 추구합니다.

- **분석·연구 전용**: 브로커 연동, 주문/체결, 매매 실행 로직은 포함하지 않습니다.
- **비밀값은 환경 변수로만**: API 키/시크릿을 코드, 상태 파일, 커밋에 남기지 않습니다.
- **SQLite WAL 영속 상태**: 중단 후에도 실행/실험/이벤트/챔피언/장기 기억 기록을 이어서 연구합니다.
- **챔피언 전용 보존**: 탈락 후보 산출물은 임시(staging) 디렉터리에서 평가 후 삭제하고, 승격된 챔피언 산출물만 보존합니다.
- **거래 결과 시퀀스(`sequence`)**: 종목별 가격 이력에 고정된 기본 timing 정책을 순차 적용해 `(총 보유 거래일, 순수익률)` 거래를 생성하고, 희소 autoregressive n-그램 모델로 다음 결과의 확률분포를 학습합니다. 진행 중 거래의 경과 거래일·미실현 수익률을 prefix로 받아 완료 결과를 예측할 수 있습니다.
- **v2 지속 개선**: 장기 실험 기억(`memories`)과 결정론적 실패 분석을 프롬프트에 반영하고, 안전한 `feature_code` 파생 피처 샌드박스·expanding walk-forward OOF 검증·잠금 홀드아웃 리댁션·목표 달성 자동 종료(`completed`)·오류 자동 재시도(`auto_resume`)·7항목 쉬운 진단 리포트(`review`)를 제공합니다.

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
- LLM은 `{"rationale": "...", "proposal": {...}}` JSON 객체 하나만 출력하도록 요청합니다. JSON/스키마 검증 실패 시 오류를 알려 1회 복구 요청합니다. 복구까지 실패하면 무효 실험(`status=invalid`)으로 기록하고 실행을 `paused` 상태로 멈춥니다. `--auto-resume`이 켜져 있으면 게이트웨이 오류·무효 제안·평가 오류를 연속 오류 한도까지 자동 재시도합니다.
- 프롬프트에는 현재 챔피언, 최근 실험 기록, 장기 실험 기억, 실패 분석이 포함되며 잠금된 홀드아웃 수치(`holdout_*`, 홀드아웃 문구)는 제거됩니다.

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

# 종목별 거래 결과 시퀀스 모델 연구
python -m persistent_lab init --state-dir .state-sequence --mode sequence `
  --goal "종목별 보유 기간과 순수익률 분포를 개선"
python -m persistent_lab run --state-dir .state-sequence --run-id 1 `
  --steps 0 --max-seconds 86400 --auto-resume

# 학습된 시퀀스 챔피언에 완료 이력과 현재 거래 prefix를 넣어 분포 예측
@'
{
  "history": [
    {"holding_days": 2, "net_return_pct": -5.0},
    {"holding_days": 5, "net_return_pct": 10.0}
  ],
  "elapsed_days": 3,
  "unrealized_return_pct": 1.2
}
'@ | Set-Content -Encoding utf8 .\live-trade.json
python -m persistent_lab predict-sequence --state-dir .state-sequence `
  --input-json .\live-trade.json --json

# 4) 현황 조회 / 모델 카탈로그 조회
python -m persistent_lab status --run-id 1 --json
python -m persistent_lab models --json

# 5) v2: 목표 도달 시 자동 완료 + 오류 자동 재시도 + walk-forward fold 지정
python -m persistent_lab init --mode model --walk-forward-folds 3 `
  --target-metric val_top_mean_excess_pct --target-value 2.0 `
  --auto-resume --max-consecutive-errors 3 --retry-sleep-s 1.0
python -m persistent_lab run --run-id 1 --steps 10 --json

# 6) 7항목 쉬운 진단 리포트 (텍스트 또는 JSON)
python -m persistent_lab review --run-id 1
python -m persistent_lab review --run-id 1 --json
```

공통 옵션:

- `--state-dir PATH`, `--json`
- `--project timing_drill`
- 게이트웨이: `--gateway-url`, `--model`, `--timeout`, `--retries`
- 타이밍 어댑터: `--mode policy|model|sequence`, `--timing-data-dir`, `--policy-seeds`, `--late-seeds`, `--cutoff`, `--eval-start`, `--val-end`, `--max-train-rows`, `--max-val-rows`, `--max-holdout-rows`, `--max-estimators`, `--n-jobs`, `--min-delta`, `--walk-forward-folds`
- 시퀀스 예측: `predict-sequence --input-json PATH`, 선택적 `--max-holding-days` (최대 60)
- 루프 v2: `--target-metric`, `--target-value`, `--auto-resume/--no-auto-resume`, `--max-consecutive-errors`, `--retry-sleep-s`
- 실행 선택: `--new-run`, `--run-id`, `--goal`, `--steps`(0=무제한, 이때 `--max-seconds` 필수), `--max-seconds`
- `review`: `--project`, `--run-id`, `--limit`

`run`/`step`은 `--new-run`이 없으면 `--run-id` 또는 해당 프로젝트의 최신 실행을 이어서 진행합니다. 실행 설정은 상태 DB에 저장된 어댑터 설정을 기본으로 하고, 이번 명령에서 명시한 옵션만 덮어씁니다. 루프 v2 옵션은 `init`/`run`/`step`에서 실행 설정의 `loop` 객체로 저장·병합되며(`--no-auto-resume`으로 해제 가능), 어댑터 생성자에는 전달되지 않습니다. `review`는 게이트웨이를 호출하지 않고 저장된 상태만 읽습니다.

### 종목별 결과 시퀀스 모드 (`--mode sequence`)

- 게이트웨이 LLM 자체의 가중치를 학습하는 기능은 아닙니다. LLM은 `order`·`smoothing` 설정을 제안하고, 로컬 희소 n-그램 모델이 완료 거래 쌍을 토큰처럼 학습합니다. PyTorch 등 추가 의존성은 필요하지 않습니다.
- 종목별 캐시의 `days`/`closes`와 V5 확률·기대값에 고정된 기본 정책을 과거순 적용합니다. 거래 종목·진입일·청산일·중간 미실현 수익률을 기록하고, 완료 거래가 서로 겹치지 않게 다음 거래를 생성합니다.
- 모델은 완료 쌍을 `D:<1..60>`과 `R:<0.1%포인트 bin>`으로 인코딩하고, 현재 거래의 경과일(0..60)·미실현 수익률을 live prefix로 학습합니다. 순수익률 범위는 -100%..+100%를 0.1%포인트 간격으로 표현하고 바깥은 꼬리 bin으로 묶습니다. 꼬리 분포는 `net_return_pct: null`과 `return_range_pct`로 표시하며, 정확한 단일 수익률처럼 반환하지 않습니다.
- 입력은 0..99,999개 과거 쌍을 순서대로 스트리밍 집계합니다. 전체 이력의 거래 수·평균 보유일·평균 수익률·승률 요약과 최근 문맥을 결합하며, 후보 `order`는 1..16입니다. 학습은 각 거래에서 최대 3개의 진행 중(prefix) 시점을 표본으로 사용하고 청산 시점은 입력에서 제외해 미래 결과 누수를 막습니다. 이 모델은 전체 과거 토큰을 그대로 LLM에 보내는 Transformer가 아니라, 전체 이력 요약 및 희소 n-그램 백오프를 사용하는 로컬 확률 모델입니다.
- 기본 정책은 기준값으로 고정되어 LLM이 만든 정책에 따라 학습 정답이 달라지지 않습니다. 학습/검증/홀드아웃은 청산·관측 날짜로 시간 순 분리하며, validation 평균 로그 확률을 개선하는 설정만 후보로 승격합니다.
- `predict-sequence` 입력 JSON은 `history`의 각 항목에 `holding_days`와 퍼센트 단위 `net_return_pct`, 현재 상태에 `elapsed_days`(0..60)와 `unrealized_return_pct`를 받습니다. 모델은 확률분포와 함께 조건부 기대 로그성장률/일이 가장 높은 추천 기간을 반환합니다. 꼬리 수익률은 범위 밖의 크기를 알 수 없으므로, 순위 계산에서 경계값을 보수적으로 사용하고 `has_tail_return`으로 알립니다. 이 예측은 분석 전용이며 주문을 실행하지 않습니다.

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

- 기본 제안: `label_profit_20d`, 기준 피처 42개(`OLD31 + V3 8 + RS 3`), `top_quantile=0.20`, LightGBM 기본 파라미터
- 분할: 학습 `date < 2023-11-19`, 검증 `[2023-11-19, 2025-06-01)`, 홀드아웃 `>= 2025-06-01`
- `feature_code`(v2): LLM이 `{"새_피처명": "수식 문자열"}` 형태로 최대 8개의 파생 피처를 제안할 수 있습니다.
  - 이름은 식별자 형식이며 기존 데이터셋 피처·예약 컬럼(`date`, 라벨, `fut_*` 등)·안전 함수/예약 이름과 충돌할 수 없습니다.
  - 앞서 정의한 파생 피처만 참조하는 순차 체인을 허용합니다(뒤에 정의된 이름 참조 금지).
  - AST 허용 목록 샌드박스: import/dunder/속성 남용/문자열 리터럴/`inplace` 금지, 허용된 함수(`abs`, `sign`, `log`, `log1p`, `sqrt`, `tanh`, `clip`, `minimum`, `maximum`, `where`, `np.*`)와 허용된 Series/DataFrame 메서드만 호출 가능
  - 미래 정보 누수 차단: `shift`/`diff` 기간은 0 이상, `pct_change` 기간은 1 이상, `rolling` 창은 1 이상 정수, `expanding(min_periods)`는 0 이상, 거듭제곱 리터럴 지수는 |지수| ≤ 10만 허용
  - 결과는 행 길이를 유지하는 수치 Series/스칼라만 허용하며 inf는 NaN으로 치환합니다.
- 전처리: 이상치 제외(`|20일 순수익| > 500%` 또는 `|5일 순수익| > 200%`), SPY는 동일 거래일 기준 20일/5일 순수익으로 정렬해 비교
- 라벨: `label_profit_20d` 또는 `label_profit_5d`(5일 순수익 `(1+fut_ret_5d)*(1-0.0105)-1 > 0`)
- 표본 상한(`--max-*-rows`)은 고정 시드로 무작위 추출하며, `0`이면 전체 사용
- 검증(walk-forward): `val_*` 지표는 `[cutoff, val_end)` 구간을 `walk_forward_folds`개(기본 3, 최소 2; `--walk-forward-folds`) 날짜 fold로 나눠 expanding walk-forward OOF 예측으로 계산합니다. fold 0은 `date < cutoff`, 이후 fold는 이전 fold들의 검증 구간까지 포함한 `date < fold 시작일` 데이터로 학습합니다.
- 최종 모델과 잠금 홀드아웃: 최종 모델은 `date < cutoff` 데이터로 학습해 홀드아웃 `>= val_end`를 예측하고 `holdout_*` 지표를 기록합니다. 홀드아웃 수치는 기록·기존 승격 가드레일 판정에만 쓰고, LLM 제안 프롬프트와 `review` 리포트에서는 제거(잠금)됩니다.
- 기록 지표: 검증/홀드아웃의 `auc`, `brier`, `top_mean_net_pct`, `top_mean_excess_pct`, `top_excess_win_rate`, `n` 등. v2는 `walk_forward_*`(검증 지표 별칭), fold별 `walk_forward_fold_{i}_*`, `walk_forward_folds`, `walk_forward_folds_completed`를 추가합니다.
- 산출물(`model.txt`, `metadata.json`, `metrics.json`, `summary.txt`): `metadata.json`에 `feature_columns`, `feature_code`(사용 시), `walk_forward`(방식·fold별 학습/검증 구간·지표)를 포함합니다.
- 승격 게이트
  - 주 지표: `val_top_mean_excess_pct` 최대화, 최소 개선 `+0.05` (`--min-delta`)
  - 가드레일: `val_auc` 악화 ≤ `0.003`, `val_brier` 악화 ≤ `0.003`(min), `holdout_top_mean_excess_pct` 악화 ≤ `0.10`, `holdout_top_excess_win_rate` 악화 ≤ `0.01`

## 상태 저장 구조와 승격 동작

```text
<state_dir>/
  persistent_lab.sqlite3     # WAL 모드: runs / experiments / events / champion / memories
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
- v2 기억: 위 각 실험 결과를 `memories`에 `promoted`/`rejected`/`failed`/`invalid` 종류로 기록합니다. 기억 기록 실패는 연구 루프 본 흐름을 중단시키지 않습니다.
- `run_steps`는 예산 종료 시 `step_budget`/`time_budget`, 게이트웨이 오류 시 `gateway_error: ...`, 복구 불가 제안은 `proposal_invalid: ...`, 평가 오류는 `experiment_failed: ...`를 `stop_reason`으로 남기고 `paused` 상태에서 재개할 수 있습니다.
- **목표 자동 종료(v2)**: `--target-metric`과 `--target-value`를 함께 지정하면 챔피언 지표가 목표에 도달했는지 시작 전·베이스라인 확보 후·각 스텝 평가 후 확인합니다. 지표 방향은 어댑터 승격 정책의 주 지표/가드레일 모드(`min` 또는 `max`, 기본 `max`)를 따르며, 도달 시 `status=completed`, `stop_reason=target_reached: <metric>=<value> >=|<= <target>`으로 종료하고 `target_reached`/`run_completed` 이벤트를 남깁니다.
- **오류 자동 재시도(v2)**: `--auto-resume`이 켜져 있으면 게이트웨이 오류·무효 제안(복구 요청 포함)·평가 오류 시 `--max-consecutive-errors`(기본 3) 연속 오류 한도까지 `--retry-sleep-s`(기본 1.0초) 대기 후 재시도합니다. 중간 재시도는 스텝 카운터를 올리지 않고, 한도에 도달한 최종 실패는 1스텝으로 기록한 뒤 `paused`로 정지합니다. 성공하면 연속 오류 카운터가 초기화됩니다.

## 장기 기억·실패 분석·마스터 프롬프트(v2)

- **장기 기억(`memories`)**: 프로젝트/실행/실험 id, 종류, 정규화 서명, 요약, 상세 JSON, 생성 시각을 SQLite에 보존합니다. 최근 기억은 다음 LLM 제안 프롬프트에 포함됩니다.
- **실패 분석(`failure_analysis`)**: 거절/평가 실패/무효 기억만 골라 숫자·공백을 정규화한 서명으로 묶고, 실패 건수·고유 원인·반복 원인·패턴·결정론적 교훈을 만듭니다. LLM 호출 없이 동작하며 프롬프트와 `review` 리포트에 사용됩니다.
- **홀드아웃 리댁션**: 챔피언·최근 실험·기억·실패 분석에서 `holdout_*` 키를 재귀적으로 제거하고, `holdout`/`홀드아웃`이 포함된 문구 줄은 `[잠금된 홀드아웃 정보는 프롬프트에서 제외됨]`으로 대체합니다. `review` 텍스트/JSON 출력에서도 잠금 수치는 노출되지 않습니다.
- **마스터 프롬프트(`MASTER_PROMPT.md`)**: 모델 일반화 성능과 LLM 판단 품질을 함께 개선하기 위한 원칙(진짜 의도, 무자비한 단순화, 추측보다 증명, 지속 개선 루프, 쉬운 진단 리포트 규칙, `feature_code` 샌드박스 규칙)을 담으며 코드 상수 `persistent_lab.master_prompt.MASTER_PROMPT`와 동일 내용을 유지합니다.
- **쉬운 진단 리포트(`review`)**: 실행 현황, 현재 챔피언, 최근 실험 흐름, 실패 분석, 장기 기억, 다음 실험 우선순위, 잠금 구간·가드레일 점검의 7개 항목을 한국어 결정론적 리포트로 출력하고 마지막 줄은 다음 행동을 묻는 질문으로 끝냅니다. `--json`은 `project`, `run_id`, `items`, `question`, `report`를 반환합니다. 실행 기록이 없거나 `--project`와 run의 프로젝트가 다르면 오류(종료 코드 1)로 실패합니다.

## 검증

```powershell
cd persistent-lab
python -m pytest -q
ruff check .
```

테스트는 합성 타이밍 데이터 픽스처로 정책/모델 어댑터(`feature_code` 샌드박스, walk-forward 검증 포함), 게이트웨이 클라이언트, 승격 게이트, 상태 저장소(기억 포함), 실패 분석, 프롬프트 리댁션, 마스터 프롬프트/리뷰, 루프(목표 종료·자동 재시도 포함), CLI v2를 검증합니다.
