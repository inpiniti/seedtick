# 타이밍 모델 파이프라인 (timing-drill AI 플레이어)

timing-drill이 쓰는 Yahoo 유니버스(24개 시장)를 전수 열거해 일봉 10년을 받고,
종가를 부호 런 구간으로 변환한 뒤, LightGBM으로 "20일 뒤 비용차감 플러스 확률"을 학습해
AI 플레이어(`player.py`)로 게임을 하게 하는 오프라인 파이프라인이다.

데이터와 모델 산출물은 용량이 커서 git에 올리지 않는다(`data/timing_model/`는 .gitignore 대상).

## 실행 순서

```powershell
cd reportist-analyzer
pip install -r scripts/timing_model/requirements-ml.txt

# 1) 유니버스 전수 열거 (Screener offset 페이지네이션, 시장당 250개씩)
python scripts/timing_model/collect_universe.py --data-dir data/timing_model

# 2) 전체 종목 일봉 10년 배치 다운로드 (100종목/배치, 배치 단위 재개됨)
#    장시간 실행은 감독자와 함께 분리 프로세스로 띄우는 것을 권장한다.
#    감독자는 20초마다 진행을 확인하고 5분 하트비트를 남기며, 중단 시 자동 재개한다.
python scripts/timing_model/download_history.py --data-dir data/timing_model
Start-Process powershell -WindowStyle Hidden -ArgumentList @('-NoProfile','-ExecutionPolicy','Bypass','-File','scripts/timing_model/run_download_supervised.ps1','-DataDir','data/timing_model')

# 3) 일봉 -> 부호 런 구간 테이블
python scripts/timing_model/build_segments.py --data-dir data/timing_model

# 4) 학습 (시간 분할 검증: 최근 3년데이터는 테스트로만 사용)
python scripts/timing_model/train_model.py --data-dir data/timing_model

# 5) AI 플레이어 오프라인 시뮬레이션 (게임 규칙 모사)
python scripts/timing_model/player.py --data-dir data/timing_model --rounds 200
```

## 저장 형식

| 파일 | 형식 | 내용 |
|---|---|---|
| `universe.parquet` / `.csv` | 종목 목록 | symbol, name, market, exchange (스크리너 평균거래량>1만 필터) |
| `raw/{MARKET}/batch_NNNN.parquet` | 일봉 원본 | symbol, market, date, open, high, low, close, adj_close, volume |
| `segments.parquet` / `segments.csv.gz` | 부호 런 구간 | symbol, market, seg_index, start_date, end_date, direction, days, cum_return_pct, speed_pct, first_day_pct, last_day_pct, max_abs_day_pct, segment_label |

구간 정의: 종가 일별 수익률 부호가 바뀌면 새 구간. -0.1% 하루 반전도 1일 구간이 되며
다음 날 랠리가 재개되면 그 구간이 이어진다. 0%일은 현재 구간에 붙는다.
`(2일, -5%)`와 `(5일, -5%)`는 cumulative는 같지만 `speed_pct`(기하평균 일간 속도)가
달라 서로 다른 신호로 학습된다. 구간을 만드는 데는 adj_close를 쓴다.

CSV 대신 Parquet를 기본으로 두는 이유: 전체 종목 10년 일봉은 수천만 행이라
CSV는 용량과 로딩 속도 모두 불리하다. 사람이 확인할 수 있게 segments는 CSV.GZ도 함께 낸다.

## 모델

- 라벨: 20거래일 뒤 순수익률에서 게임 왕복 슬리피지(약 1.05%)를 차감한 값의 부호/실수값
- 모델: LightGBM 분류기(P(플러스 확률)) + 회귀기(기대 순수익률)
- 피처: 수익률 구간(5/20/60/120일), 이평선 괴리(5/20/60/120), 변동성(20/60),
  52주 고저 대비 위치, RSI14, 거래량비, 현재/직전/직전전 구간의 기간·누적%·속도·마지막날%,
  속도 가속도, 부호 런 길이. 전부 시점 이하 데이터만 사용(미래 누수 방지).
- 검증: 시간 분할. `metrics.json`에 AUC와 상위 20% 선택 시 평균 순수익률,
  120일선 위 매수 베이스라인의 평균 순수익률을 함께 기록한다.

## 실제 실행 결과 (2026-12-16)

- 유니버스 전수 열거: 24개 시장 36,159종목 (스크리너 offset 페이지네이션)
- 일봉 10년 다운로드: 376배치 완료, 최소 250봉 이상 33,370종목 적재 (2,611종목은 무데이터/이력 부족으로 제외)
- 부호 런 구간 테이블: 30,399,856구간 (segments.parquet 약 762MB, segments.csv.gz 약 940MB)
- 학습 데이터: 샘플 11,738,800행 (학습 7,166,829 / 시간분할 테스트 4,571,971, cutoff 2023-11-19)
- 테스트 지표: AUC 0.557, 기본 플러스율 42.8%,
  확률 상위 20% 선택 시 평균 순수익률(20일, 비용차감) +3.15% (120일선 위 베이스라인 +0.78%)
- AI 플레이어 오프라인 시뮬레이션(라운드 200, 게임 규칙 모사): 거래 123라운드 / 패스 77,
  승률 44.7%, 거래당 평균 +3.00%, 중앙값 -2.34%

AUC 0.557은 "완전 랜덤보다 유의미하게 낫지만 결정적이지는 않은" 수준이다.
중앙값이 음수라는 것은 다수 거래의 기대값이 완만히 깎이고 소수 큰 상승이 평균을 끌어올리는
정형적인 주식 분포이며, 모델이 다음 구간을 정확히 맞히는 수준은 아니다.

## 강화학습 파이프라인 (rl_env.py / rl_train.py)

게임과 동일 규칙(120봉 에피소드, 슬리피지 ±0.5%)의 빠른 가상 환경에서
현재 규칙 정책을 행동복제(BC)로 초기화한 뒤 PPO로 미세조정한다.

- 보상: 단계마다 Δlog(자본) - 시간 벌점(0.0002/봉), 종료 시 SPY 대비 알파 보너스 ×2.0
  (10년 챌린지 기준선 +209% 대비 0% 수익도 패배라는 조건을 반영)
- 데이터 이상치(|일간 수익률| 100% 초과 봉) 포함 에피소드는 만들지 않는다
- 학습/평가 분리: cutoff(2023-11-19) 이전으로 학습, 이후 구간 10년 챌린지 시뮬레이션으로 평가
- 재학습 이어하기: `--init rl_checkpoint.pt`

실측(2026-12-17, 홀드아웃 10년 챌린지 30시드): 규칙 정책 평균 1.82x/중앙값 1.04x,
RL 정책 평균 1.82x/중앙값 0.91x — RL이 유의미하게 낫지 않아 기본 활성화하지 않는다.
서버 활성화는 환경변수 `TIMING_AI_POLICY=rl`일 때만 동작하는 게이트를 뒀다.
신호 자체의 품질(AUC)이 병목이므로, 개선은 피처/라벨 고도화가 먼저다.

## 차트 해부 + 턴별 플레이 (dissect.py)

집계 지표(AUC)만 보지 않고 게임 한 판을 턴별로 복기하고 구간 통계를 직접 뜯는 실험 도구다.
라운드 트랜스크립트(매수/매도/패스 시점의 구간 상태와 사후 실현 경로)와 구간 지속 위험률 표를
`data/timing_model/dissect_report.md`로 낸다.

```powershell
python scripts/timing_model/dissect.py --data-dir data/timing_model --max-symbols 800 --rounds 80
```

실측 요약 (2026-12-17, 813종목·492,779행, 축소 학습):

- **구간 나이로 내일 지속은 거의 못 가른다.** 상승 구간 내일 지속률은 1일 47.7% → 6-8일 49.5%,
  하락은 49.7% → 49.5%로 동전 수준이다. 13-20일(57-61%)과 21일+(80-89%)은 이어지지만
  20일 플러스율은 상승 28.0%·하락 14.7%로 급락한다(오래간 런의 소진). 누적폭 10-20% 상승구간
  (예: 6일 +15%)의 내일 지속률은 47.4%다.
- **'가짜 반등' 가설은 승률로는 성립하지 않는다.** 깊은 하락(-8~-15%) 직후 1일 상승구간의
  20일 플러스율은 43.9%로 얕은 조정 직후(43.7%)와 같다. 매우 깊은 하락 직후 첫 반등은
  평균 fut20 +1.07%로 복권성 분산이 크므로, 진입 차단보다 손절·베팅 크기 문제로 다뤄야 한다.
- **엣지는 5일 이상 보유해야 비용을 넘는다.** 최상위 확률 디사일의 실현(순비용)은
  fut1 -0.85% → fut3 -0.34% → fut5 +0.63% → fut20 +2.56%다. 이 확률로는 1일 단타가 아니라
  수일~20일 보유 신호다.
- **가격대 효과는 통화/유동성 혼재다.** 전시장 기준 <$5의 AUC가 가장 높지만(0.564),
  US 전용으로는 <$5 AUC 0.52 / $100+ AUC 0.48(소표본)이라 가격대별 임계 분리는 보류하고
  시장 내에서 다시 검증해야 한다.
- **턴별 복기에서 드러난 정책 문제:** 매수는 하락 구간 중 dip 매수가 많고(prob 약 0.50 경계),
  1-4봉 뒤 단일봉 `prob < 0.42`로 바로 팔려 왕복 슬리피지(1.05%)를 넘지 못한다.
  `player.py`는 약신호 3봉 연속 조건인데 RL 환경의 teacher(`policy_action`)는 단일봉이라
  규칙이 어긋난다. 다음 실험은 매도 연속성/최소 보유를 검증한다.
  (80판 표본: V2 거래 평균 -1.72%·승률 37.5%, 패스 잘함 17건 vs 놓침 5건 — 꼬리 수익은 표본에 적게 잡힘)

### 전체 실험 결론 (experiment_v2.py, 11,580종목, 챌린지 5시드)

| 변형 | AUC 20일 | 상위20% 평균 순수익 20일 | 챌린지 평균 | 챌린지 중앙값 | 거래 수(2,500일) |
|---|---|---|---|---|---|
| OLD31_20D (현행) | 0.558 | +3.80% | 1.38x | 1.49x | 110-120 |
| V2_20D | 0.5558 | +3.30% | 0.70x | 0.40x | 174-190 |
| V2_60D | 0.5476 | +3.57% | 1.03x | 0.51x | 149-176 |

v2 지표는 20일 AUC와 상위 선택 수익 모두 OLD31을 넘지 못했고, 챌린지에서는 거래가 과도하게
자주 일어나(특히 V2_20D) 복리 결과가 더 나쁘다. V2_60D의 상위20% 60일 평균 +40.9%는
꼬리 종목이 주도하는 평균값이라 중앙값 챌린지(0.51x)가 이를 뒷받침하지 못한다.
따라서 **v2 피처는 승격하지 않고 현행 OLD31 모델을 유지**한다. 개선은 피처 추가가 아니라
위 해부에서 드러난 매도 연속성/최소 보유와 호라이즌 분리(3-5일 라벨) 검증이 먼저다.

## timing-drill 연동 (구현됨)

서버 쪽 `app/domains/timing/ai_player.py`가 이 모델을 로드해
`POST /api/timing/rounds/{round_id}/ai-step` 엔드포인트를 제공한다.
보이는 봉만으로 점수를 계산해 BUY/SELL/WAIT를 정하고, 체결은 기존 decide 경로를 타므로
슬리피지·정산 규칙이 사람 플레이와 동일하다. 수동 모드에서는 봉 한 개 전진 후 판단한다.
프론트는 DecisionBar의 "AI에게 맡기기" 토글로 이 엔드포인트를 폴링 주기에 맞춰 호출한다.

- 모델 경로: 환경변수 `TIMING_MODEL_PATH` 우선, 기본값 `data/timing_model/model/timing_lgbm.pkl`
- 모델/의존성(pandas, lightgbm)이 없으면 503(AI_MODEL_UNAVAILABLE)을 돌려주고 프론트는 AI를 끈다.
  즉 배포 서버에 pickle을 두지 않는 한 AI 버튼은 안전하게 비활성으로 동작한다.
- 일봉 라운드 전용이다. 오프라인 대량 시뮬레이션은 `player.py`를 그대로 쓴다.
