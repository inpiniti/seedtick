# 아키텍처 & 실계좌 집행 브릿지 (`seedtick/toss-broker`)

> **핵심 원칙**: 같은 `seedtick` 모노레포 안에서도 **웹 서비스 영역(판단·시각화, 주문 코드 0%)**과 **로컬 PC 전용 집행 영역(`toss-broker/`, Bun + Elysia)**을 패키지·배포·시크릿 단위로 완전히 분리해요.
> 두 영역은 **Supabase 테이블(`SwingPlan` ↔ `Portfolio/Executions`)**을 중심으로 비동기 계약으로 통신해요.

---

## 1. 패키지 경계와 책임 분리

| 구분 | 패키지 | 스택 / 실행 환경 | 역할 | 금지 사항 |
| :--- | :--- | :--- | :--- | :--- |
| **웹/분석** | `reportist-analyzer/` | Python · FastAPI (로컬/HF Space) | 520종목 일일 배치 스냅샷, 23개 스윙 도구 API, Supabase 읽기/쓰기 | 토스 브로커 키 보관, 주문 발주 코드 |
| **웹/분석** | `reportist-ai-gateway/` | Bun · Elysia · TS (로컬/Vercel) | 19마리 동물 위원회 오케스트레이션(Desk A~E), 모델 페일오버, `SwingPlan` 생성 | 임의 주문, 리스크 헌법 우회 |
| **웹/분석** | `reportist-ai-stock/` | Vite · React 19 (로컬/Vercel) | 4계절 대시보드 + 동물 위원회 무대 리플레이 UI (`@seedtick/dialogue-engine`) | 실계좌 주문 버튼 노출 |
| **로컬 전용** | **`toss-broker/`** | **Bun · Elysia · TS (로컬 PC 전용, 비배포)** | 토스 OAuth 단일 토큰 관리, 일일 배치/위원회 자동 오케스트레이션(`dailyOrchestrator`), 잔고 스냅샷 업로드, `SwingPlan` 소비 & **리스크 헌법 검증**, 토스 소수점 실주문, 정규장 30초 손절 감시, 체결 로그 업로드 | LLM 직접 추론 (주문·손절 경로는 100% 결정론), 공개 인터넷 무인증 노출, `.env`·체결 데이터 커밋 |

> **왜 `toss-broker/`는 Vercel이 아닌 로컬 PC에서 돌리나?**
> ① 토스증권 Open API(`openapi.tossinvest.com`)는 **사전 등록한 고정 공인 IP**가 아니면 `403` 차단 (Vercel Hobby 미지원, Pro 애드온 $100/월), ② 클라이언트당 유효 OAuth 토큰이 1개뿐이라 단일 상시 프로세스가 안전, ③ 장중 30초 간격 `-8%` 손절 감시 루프 필요.
> 단, `reportist-ai-gateway`와 동일한 **Bun + Elysia** 구조로 만들고 `TOSS_PROXY_URL` 옵션을 지원해, 나중에 고정 IP VPS나 프록시로 코드 수정 없이 이관할 수 있게 설계해요.

---

## 2. 전체 시스템 아키텍처

```mermaid
flowchart TB
  subgraph ANALYSIS["seedtick 분석 · 무대 영역 (주문코드 0%)"]
    AN["reportist-analyzer (:8000)<br/>일일 배치 + 23개 스윙 도구 API"]
    GW["reportist-ai-gateway (:3000)<br/>19마리 스윙 위원회 오케스트레이터"]
    UI["reportist-ai-stock (:5179)<br/>4계절 보드 + 동물 무대 UI"]
    AN <--> GW
    GW -->|SSE 스트림| UI
  end

  subgraph DB["Supabase (계약 저장소)"]
    T1["swing_market_snapshots"]
    T2["swing_plans"]
    T3["swing_deliberation_logs"]
    T4["swing_portfolio_snapshots"]
    T5["swing_executions"]
  end

  subgraph BROKER["seedtick/toss-broker (로컬 PC 전용 · Bun+Elysia :3100 · 단독 데몬)"]
    SC["dailyOrchestrator.ts<br/>미국장 달력 · 배치/심의 자동 트리거 · 시간창"]
    EX["executor.ts & stopMonitor.ts<br/>리스크 헌법 검증 + 정규장 30초 손절 감시"]
    CL["tossClient.ts<br/>토스증권 Open API (단일 OAuth 토큰)"]
    API["app.ts (Elysia)<br/>로컬 상태·수동 사이클·킬스위치 API"]
    SC --> EX --> CL
    SC -.->|POST /batch/snapshot| AN
    SC -.->|POST /v1/swing/deliberate| GW
    API --> EX
  end

  AN -->|스냅샷 저장/조회| T1
  GW -->|SwingPlan 저장| T2
  GW -->|동물별 근거·투표 저장| T3
  AN -->|잔고·체결 읽기| T4
  AN -->|복기용 읽기| T5
  EX -->|계획안 폴링| T2
  EX -->|잔고 스냅샷 업로드| T4
  EX -->|체결·손절 결과 업로드| T5
```

---

## 3. `toss-broker/` 내부 구조 및 로컬 HTTP API

`reportist-ai-gateway`와 동일한 Bun + Elysia + Biome 컨벤션을 따르며, 외부 레거시 프로세스 없이 **로컬 PC 프로세스 1개(`toss-broker`)만으로 하루 스윙 사이클 전체를 자립 운용**해요.

```text
toss-broker/
├── package.json                 # Bun, Elysia, Biome
├── tsconfig.json
├── .env.example                 # TOSS_CLIENT_ID/SECRET, SUPABASE_*, ANALYZER_URL, GATEWAY_URL, BROKER_API_TOKEN, SWING_MODE, KILL_SWITCH
├── .gitignore                   # .env*, data/ 차단
├── src/
│   ├── index.ts                 # Elysia 서버 (127.0.0.1:3100 바인딩, Bearer 인증) + 데몬 루프 부팅
│   ├── app.ts                   # 로컬 관리 HTTP API (/health, /v1/broker/*)
│   ├── toss/
│   │   ├── authManager.ts       # OAuth2 client_credentials 단일 토큰 발급·20h 선제 갱신·401 재시도 락
│   │   ├── marketCalendar.ts    # GET /api/v1/market-calendar/US 파싱·서머타임·정규장/소수점 거래창 계산
│   │   └── tossClient.ts        # holdings, buying-power, sellable-quantity, exchange-rate, prices, orders, fractional buy/sell
│   ├── risk/
│   │   └── constitution.ts      # 리스크 헌법 10조(R1~R10) 순수 함수 검증기 (단위 테스트 100%)
│   ├── engine/
│   │   ├── dailyOrchestrator.ts # 장마감 배치·동기화·위원회 심의·주간 복기 자동 스케줄러 (us_date 멱등성)
│   │   ├── shadowLedger.ts      # mode=SHADOW 시 실제 시세 기반 가상 체결 원장
│   │   ├── executor.ts          # SwingPlan 소비 → 헌법 검증 → 매도/매수 집행 → 실행 로그 업로드
│   │   └── stopMonitor.ts       # 정규장 30초 간격 holding_stops & -8% 비상손절 감시 (장외 호출 차단, LLM 0%)
│   └── storage/
│       └── supabaseSync.ts      # swing_plans 폴링, swing_portfolio_snapshots / swing_executions 업로드
└── tests/
    ├── constitution.test.ts     # 리스크 헌법 R1~R10 경계값·거절 테스트
    ├── executor.test.ts         # 멱등성·추격금지·어닝블랙아웃·섀도 체결 모킹 테스트
    └── orchestrator.test.ts     # 미국장 달력 기반 일일 자동 사이클·중복 방지·정규장 가드 테스트
```

### 로컬 관리 API (`127.0.0.1:3100`, `Authorization: Bearer <BROKER_API_TOKEN>` 필수)
- `GET /health` — 프로세스·토큰 만료 잔여 시간·현재 모드(`SHADOW|LIVE`)·킬스위치 상태
- `GET /v1/broker/status` — 최신 잔고·보유 종목·활성 손절선·오늘의 시장 세션 시간창·오늘 오케스트레이션 상태
- `POST /v1/broker/sync` — 즉시 토스 계좌 스냅샷 → `swing_portfolio_snapshots` 동기화
- `POST /v1/broker/run-cycle` — 수동으로 즉시 `배치 스냅샷 → 잔고 동기화 → AI 위원회 심의` 실행
- `POST /v1/broker/execute` — 지정 `plan_id` 수동 드라이런/실행 (`dryRun: true` 기본)
- `POST /v1/broker/kill-switch` — 긴급 매수 차단 토글 (`enabled: true|false`)

---

## 4. 하루 · 주간 실행 타임라인 (KST 기준, `toss-broker` 단독 자동 오케스트레이션)

`toss-broker`의 `dailyOrchestrator.ts`가 토스 미국장 달력 API(`marketCalendar.ts`)로 주말·미국 공휴일·서머타임을 자동 감지해 하루 사이클 전체를 트리거해요. (별도 외부 크론이나 레거시 스케줄러 불필요)

| 시점 (KST) | 트리거 → 실행 주체 | 수행 작업 |
| :--- | :--- | :--- |
| **장 마감 + 15분** (약 06:15 / 서머타임 05:15) | `toss-broker` → `reportist-analyzer` (`POST /api/tools/swing/batch/snapshot`) | ① 유니버스 일봉 + 지수 + 섹터 ETF + 매크로 스냅샷 → `swing_market_snapshots` 저장 |
| **장 마감 + 20분** | `toss-broker` (`executor.syncPortfolioSnapshot`) | ② 토스 실계좌 잔고·보유·예수금·환율 조회 → `swing_portfolio_snapshots` 업로드 (기존 보유 종목 자동 인수 포함) |
| **장 마감 + 25분** | `toss-broker` → `reportist-ai-gateway` (`POST /v1/swing/deliberate`) | ③ 19동물 AI 스윙 위원회 심의 실행 → `swing_plans`(`PENDING`) + `swing_deliberation_logs` 저장 + Discord 요약 알림 (`us_date`당 1회 멱등 실행) |
| **오전 (사용자 확인)** | `reportist-ai-stock` + Discord | ④ 웹 UI 무대 리플레이로 오늘의 계절·종목·손절선 확인. 원치 않으면 `POST /v1/broker/kill-switch`로 당일 매수 보류 |
| **정규장 개장 + 1분 ~ 마감 - 62분** | `toss-broker` (`stopMonitor` · `executor`) | ⑤ **정규장 한정 매 30초**: LLM 없이 코드만으로 `holding_stops` + `-8%` 비상손절 감시 (장외에는 토스 API 호출 중단)<br/>⑥ **소수점 거래창**: 최신 `PENDING` `SwingPlan` 헌법 검증 → 매도 → 3초 대기 → 매수 집행 → `swing_executions` 업로드 + Discord 알림 |
| **토요일 오전 09:00** | `toss-broker` → `reportist-ai-gateway` (`POST /v1/swing/weekly-review`) | ⑦ **비버(19번)** 주간 복기: `swing_executions` + SPY/QQQ 벤치마크 대비 성과 및 오답노트 Discord 발송 |

> **기존 보유 종목 자동 인수(Takeover)**: `toss-broker`를 처음 켤 때 토스 실계좌에 이미 보유 중인 미국 주식이 있으면 부팅 직후 `syncPortfolioSnapshot()`이 평단·수량을 읽어오고, `stopMonitor`가 즉시 평단 대비 `-8%` 하드 스톱을 걸며, 다음 심의에서 Desk D **코끼리(16번)**가 유지/축소/청산을 자동으로 관리해요.

---

## 5. `SwingPlan` 표준 JSON 스키마 (위원회 → `toss-broker` 계약)

펭귄(18번)이 최종 출력하고 게이트웨이가 스키마를 검증한 뒤 `swing_plans`에 저장하는 계약서예요.

```json
{
  "plan_id": "2026-12-04-us-01",
  "market": "US",
  "us_date": "2026-12-04",
  "created_at": "2026-12-04T06:35:00+09:00",
  "valid_until": "2026-12-05T05:00:00+09:00",
  "mode": "SHADOW | LIVE",
  "market_season": "ICE_AGE | THAW | BOOM | PULLBACK",
  "season_confidence": 0.76,
  "target_equity_exposure_pct": 30.0,
  "orders": [
    {
      "action": "SELL_ALL | TRIM_HALF | NEW_BUY | PYRAMID_ADD",
      "symbol": "NVDA",
      "sector": "Semi",
      "target_weight_pct": 12.0,
      "entry_trigger_price": 142.50,
      "chase_limit_price": 149.62,
      "stop_loss_price": 132.50,
      "target_price_1": 165.00,
      "reason": "해빙기 탐색 진입 · VCP 3차 수축 돌파 · RS 94 · 어닝 D-32",
      "evidence_refs": ["cat:vcp_3", "fox:pocket_pivot", "bear:eps_accel"]
    }
  ],
  "holding_stops": {
    "NVDA": { "stop_price": 132.50, "reason": "베이스 하단 / -7.0% 손절" }
  },
  "watchlist": ["AVGO", "JPM", "GEV"],
  "summary_3lines": [
    "지수 50일선 회복 시도와 시장폭 바닥 반전으로 해빙기(확신도 0.76)로 판정했어요.",
    "주식 비중을 30% 이내로 제한하고, 상대강도 최상위이면서 어닝 여유가 있는 후보만 절반 규모로 진입해요.",
    "진입가 대비 -7% 손절과 피벗 +5% 추격 금지 원칙을 코드로 고정해 방어해요."
  ]
}
```

---

## 6. Supabase 데이터 모델 (신규 5개 테이블)

| 테이블 | 주 쓰기 주체 | 주 읽기 주체 | 핵심 컬럼 |
| :--- | :--- | :--- | :--- |
| `swing_market_snapshots` | `reportist-analyzer` | `reportist-analyzer`, UI | `us_date` (PK), `market`, `breadth_json`, `sectors_json`, `candidates_json`, `macro_json`, `created_at` |
| `swing_plans` | `reportist-ai-gateway` | `toss-broker`, UI, 독수리, 비버 | `plan_id` (PK), `us_date`, `market`, `mode`, `season`, `confidence`, `target_exposure_pct`, `plan_json`, `status` (`PENDING\|CONSUMED\|EXPIRED\|REJECTED`), `reject_reason` |
| `swing_deliberation_logs` | `reportist-ai-gateway` | UI(리플레이), 비버 | `id`, `plan_id` (FK), `desk`, `agent_id`, `symbol` (nullable), `verdict`, `confidence`, `line`, `handoff_note`, `evidence_json`, `result_json`, `model`, `elapsed_ms` |
| `swing_portfolio_snapshots` | `toss-broker` | 거북이, 코끼리, UI | `id`, `account_id`, `synced_at`, `total_equity_usd`, `total_equity_krw`, `cash_usd`, `cash_krw`, `fx_rate`, `exposure_pct`, `holdings_json` |
| `swing_executions` | `toss-broker` | 비버, 독수리, UI | `id`, `plan_id`, `us_date`, `mode` (`SHADOW\|LIVE`), `symbol`, `side`, `action`, `requested_usd`, `filled_qty`, `filled_price`, `order_id`, `client_order_id` (UNIQUE), `reason`, `executed_at` |

> **보안 원칙**: 모든 테이블은 RLS를 활성화하고, 서버와 로컬 `toss-broker`는 서비스 키(환경변수)로만 접근해요. 토스 계좌 번호·OAuth 시크릿은 어떤 테이블에도 저장하지 않아요.

---

## 7. 리스크 헌법 (Risk Constitution — 코드 강제 불변식)

`toss-broker/src/risk/constitution.ts`가 주문을 토스 API로 보내기 직전에 **LLM의 판단보다 우선해 강제하는 규칙**이에요.

| # | 규칙 | 강제 수치 / 조건 | 위반 시 처리 |
| :---: | :--- | :--- | :--- |
| R1 | **계절별 주식 비중 밴드** | ❄️ 빙하기 `0~10%` · 🌱 해빙기 `10~40%` · ☀️ 호황기 `60~100%` · 🍂 반락기 `20~50%` | 밴드 밖 비중은 상·하한으로 자동 클램핑 |
| R2 | **계절 전환 히스테리시스** | 직전 계절과 다를 때 `2거래일 연속 동일 판정` 또는 `confidence ≥ 0.70` | 미충족 시 직전 계절 밴드 유지 |
| R3 | **일일 비중 변동 상한** | 하루 순 주식 비중 변화 `±30%p` 이내 (단, 빙하기 긴급 현금화는 예외 가능) | 초과 매수분은 다음 거래일로 이월 |
| R4 | **단일 종목 / 섹터 상한** | 종목당 최대 `20%`, 섹터당 최대 `1종목` (호황기만 설정으로 2종목 허용 가능) | 초과 비중 축소 또는 중복 섹터 주문 스킵 |
| R5 | **손절선 상한 & 물타기 금지** | 손절가는 `max(LLM 제안 손절가, 평단 × 0.92)` (최대 `-8.0%`). 손실 중인 종목 `PYRAMID_ADD` 전면 차단 | `-8%` 초과 손절선 자동 상향, 물타기 주문 거절 |
| R6 | **추격 매수 금지** | 실행 시점 현재가 > `chase_limit_price` (피벗 `+5%`) | 해당 매수 주문 스킵 (`SKIP_CHASE`) |
| R7 | **어닝 블랙아웃** | 실적 발표 `D-3 ~ D+1` 종목의 `NEW_BUY` / `PYRAMID_ADD` 차단 | 주문 스킵 (`SKIP_EARNINGS`) |
| R8 | **신선도 & 스키마 가드** | `valid_until` 만료, `status != PENDING`, 또는 `evidence_refs` 비어있음 | 전체 신규 매수 중단 (보유 종목 손절 감시만 유지) |
| R9 | **중복 주문 방지 (멱등성)** | `client_order_id = aiswing-{plan_id}-{symbol}-{side}` + 미체결 주문 사전 조회 | 동일 키 주문 존재 시 재발주 금지 |
| R10 | **비상 정지 (킬 스위치)** | `AI_SWING_KILL_SWITCH=true` 또는 일일 계좌 손실 `-5%` 도달 | 모든 신규 매수 즉시 차단, Discord 긴급 알림 |

---

## 8. 자립형 도입과 단계별 비중 확대

토스증권 Open API는 클라이언트당 유효 OAuth 토큰이 1개뿐이므로 **다른 자동매매 프로세스와 절대 병행하지 않고 `toss-broker` 단독으로 운용**해요. 비교 벤치마크는 **SPY · QQQ**를 사용해요.

| 단계 | 권장 기간 | `toss-broker` 설정 | 목표 및 다음 단계 조건 |
| :--- | :--- | :--- | :--- |
| **Phase 0: 연결 & 드라이런** | **1 ~ 3거래일** | `SWING_MODE=SHADOW` (또는 `POST /v1/broker/execute` `dryRun: true`) | ① 토스 OAuth 토큰 단독 갱신·잔고 동기화 정상<br/>② 자동 일일 사이클(스냅샷 → 위원회 심의 → `SwingPlan` 생성 → Discord 알림) 완주<br/>③ R1~R10 헌법 검증·장중 정규장 감시 로그 정상 |
| **Phase 1: 소액 실전** | **2 ~ 4주** | `SWING_MODE=LIVE`, `LIVE_CAPITAL_CAP_PCT=0.20~0.30` | 소액 비중 캡 + `-8%` 강제 손절 + 킬 스위치 아래 실계좌 소수점 주문·슬리피지·장중 손절·비버 주간 복기 실전 검증 |
| **Phase 2: 전액 상시 운용** | 상시 | `SWING_MODE=LIVE`, `LIVE_CAPITAL_CAP_PCT=1.00` | SPY·QQQ 대비 성과와 월간 비버 복기 리포트를 바탕으로 동물 프롬프트·도구 기준 지속 개선 |

> **참고**: Phase 0에서 `SHADOW` 가상 원장 검증을 더 길게(1~4주) 보고 싶다면 `SWING_MODE=SHADOW`만 유지하면 되고, 코드 변경 없이 `.env`의 `SWING_MODE=LIVE`와 `LIVE_CAPITAL_CAP_PCT`만 조정해 즉시 Phase 1으로 전환할 수 있어요.

---

## 9. `reportist-ai-stock` UI 변경 범위 요약

1. **브랜드·모드 전환**: `AI 단타 릴레이` → **`AI 스윙 위원회`** (상단에 오늘의 **4계절 배지 + 목표 주식 비중 게이지** 표시).
2. **후보 바 교체**: 기존 단타 `hot-movers` 칩 → **강아지가 뽑은 스윙 후보 + 현재 보유 종목 칩** (클릭 시 해당 종목의 Desk C~E 심의 리플레이).
3. **데스크 필터 & 무대**: `@seedtick/dialogue-engine`에 `turtle`, `eagle`, `beaver` 3종 추가 후, `시장 국면(5)` / `종목 심사(6)` / `최종 심의(5)` 탭 또는 전체 릴레이로 재생.
4. **우측 패널 확장**: 기존 `RelayChainPanel`에 동물별 `evidence`(인용 숫자) 배지와 펭귄의 최종 `SwingPlan` 요약 카드(계절·비중·손절가·주의 플래그) 표시.
