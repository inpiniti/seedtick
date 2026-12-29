# 서비스 간 API 스펙 (Source of Truth)

> **중요**: 이 문서는 3개 프로젝트 모두의 인터페이스 계약입니다.
> 변경 시 이 문서를 먼저 수정하고, 각 프로젝트에 반영하세요.

---

## 1. AI Gateway API

**Base URL**: `https://seedtick-ai-gateway.vercel.app`

### POST /v1/chat/completions

OpenAI 규격과 동일합니다.

**Request**
```json
{
  "model": "gemini-pro",
  "messages": [
    { "role": "system", "content": "..." },
    { "role": "user", "content": "..." }
  ],
  "temperature": 0.7,
  "max_tokens": 2000
}
```

**Response (200)**
```json
{
  "id": "chatcmpl-xxx",
  "object": "chat.completion",
  "model": "gemini-pro",
  "choices": [
    {
      "index": 0,
      "message": {
        "role": "assistant",
        "content": "..."
      },
      "finish_reason": "stop"
    }
  ],
  "usage": {
    "prompt_tokens": 100,
    "completion_tokens": 200,
    "total_tokens": 300
  }
}
```

**Response (에러)**
```json
{
  "error": {
    "code": "GATEWAY_ALL_KEYS_EXHAUSTED",
    "message": "모든 LLM 키 소진됨",
    "type": "gateway_error"
  }
}
```

**Headers**
```
Authorization: Bearer {GATEWAY_SECRET}
Content-Type: application/json
```

### GET /v1/trends

실시간 한국 화제 목록을 반환합니다. 동물 대사는 클라이언트가 이 주제를 가지고
`POST /v1/chat/completions`를 통해 매 턴 생성합니다. 인증 불필요, 30분 CDN 캐시.

**Response (200)**
```json
{
  "items": [
    {
      "keyword": "겨울 간식",
      "topic": "붕어빵은 팥이 최고야 슈크림이 최고야?",
      "context": "날씨가 추워지면서 길거리 겨울 간식 지도 앱까지 다시 인기래"
    }
  ],
  "updatedAt": "2026-11-26T09:00:00.000Z",
  "source": "rss+llm"
}
```

**Headers**
```
Cache-Control: public, s-maxage=1800, stale-while-revalidate=3600
```

`source`는 `rss+llm` / `rss` / `fallback` 중 하나입니다.

---

## 2. 분석 엔진(api-gateway 내장) API

api-gateway 컨테이너 안에서만(`127.0.0.1:8000`) 뜨는 FastAPI 엔드포인트라 외부에는 직접 노출되지 않아요.
모든 호출은 api-gateway의 `/api/*` 프록시를 거칩니다.

### GET /health
엔진 프록시가 아닌 **api-gateway 병합 헬스 엔드포인트**예요. 게이트웨이 상태와 함께 내장 분석 엔진(`engine`)의 상태·개장 정보를 합쳐 반환해요.
엔진이 정상이면 200, 엔진에 연결하지 못하면 503으로 응답해요(본문의 `ok`/`engine`/`status` 필드는 유지).

```json
{
  "ok": true,
  "service": "api-gateway",
  "engine": "up",
  "status": "healthy",
  "env": "production",
  "dry_run": false,
  "us_market_today": { "is_open": true, "status_text": "정규장" },
  "kr_market_today": { "is_open": false, "status_text": "휴장" },
  "timestamp": "2026-09-22T09:00:00Z"
}
```

### POST /api/screener/run
스크리닝 수동 실행

**Response (200)**
```json
{
  "tickers": ["NVDA", "TSLA", "AAPL"],
  "count": 3,
  "criteria": {
    "min_volume": 1000000,
    "min_price": 10
  }
}
```

### GET /api/screener/roma
DataRoma Grand Portfolio(`https://www.dataroma.com/m/g/portfolio.php?o=c`)를 스크레이핑해
슈퍼인베스터들이 공동 보유한 종목을 반환하는 **두번째 스크리너**. (기본: 보유자 10명 이상)

**Query Parameters**
- `min_holders`: 최소 보유 투자자 수 (기본: `10`, 범위: `1~200`)
- `size`: 조회 건수 상한 (기본: `0` = 전체)

**Response (200)**
```json
{
  "tickers": [
    {
      "ticker": "MSFT",
      "stock_code": "MSFT",
      "name": "Microsoft Corp.",
      "price": 525.18,
      "screeners": ["roma"],
      "holders": 37,
      "weight_pct": 1.779,
      "hold_price": 373.02,
      "week52_low": 348.54,
      "week52_high": 549.2
    }
  ],
  "total_count": 50,
  "count": 50,
  "criteria": { "preset": "roma", "nation": "us", "size": 200 },
  "source": "dataroma_grand_portfolio"
}
```

**Error (502)**: 스크레이핑/파싱 실패 시 `DataRoma 스크리너 실행 실패: ...`


### GET /api/screener/chart/{ticker}
특정 종목의 일봉 캔들스틱 데이터 및 볼린저 밴드(20일 SMA, ±2 표준편차) 계산 결과 조회

**Query Parameters**
- `range`: 조회 기간 (기본: `6mo`, 선택: `3mo`, `6mo`, `1y`)
- `interval`: 캔들 주기 (기본: `1d`)

**Response (200)**
```json
{
  "ticker": "AAPL",
  "period": "6mo",
  "interval": "1d",
  "candles": [
    { "time": "2024-04-01", "open": 170.0, "high": 172.5, "low": 169.5, "close": 171.2, "volume": 45000000 }
  ],
  "bollinger": [
    { "time": "2024-04-26", "upper": 175.4, "middle": 170.2, "lower": 165.0, "percent_b": 0.596 }
  ],
  "summary": {
    "current_price": 171.2,
    "upper": 175.4,
    "middle": 170.2,
    "lower": 165.0,
    "percent_b": 0.596,
    "bandwidth": 0.061,
    "status": "MIDDLE",
    "status_label": "중심선 영역",
    "status_description": "볼린저 밴드 중심선 부근에서 안정적인 추세를 유지하고 있어요."
  }
}
```

### GET /api/screener/logo/{ticker}
티커별 로고 URL 조회. 우선 Supabase `ticker_logos` 캐시를 조회하고, 캐시에 없으면 토스 스크리너를 탐색해 로고를 찾아 캐시에 저장한 뒤 반환합니다.

**Path Parameters**
- `ticker`: 종목 티커 (예: `AAPL`)

**Response (200)**
```json
{
  "ticker": "AAPL",
  "logo_image_url": "https://.../aapl.png",
  "source": "cached"
}
```

`source` 값:
- `cached`: Supabase 캐시에서 조회됨
- `toss_lookup`: 토스 조회 후 캐시에 저장되어 반환됨
- `none`: 로고를 찾지 못함 (`logo_image_url = null`)

### POST /api/screener/logos
여러 티커 로고를 한 번에 조회합니다. (Supabase 캐시 우선, 미스 시 Toss 폴백)

**Request**
```json
{
  "tickers": ["AAPL", "MSFT", "BRK.B"],
  "max_count": 12
}
```

**Response (200)**
```json
{
  "items": [
    { "ticker": "AAPL", "logo_image_url": "https://.../aapl.png", "source": "cached" },
    { "ticker": "MSFT", "logo_image_url": null, "source": "none" }
  ]
}
```

### GET /api/screener/name/{ticker}
티커별 한글 종목명 조회. Supabase `ticker_logos.korean_name` 캐시를 우선 조회하고,
캐시에 없으면 토스 검색/주식상세 API로 한글명을 찾아 캐시에 저장한 뒤 반환합니다.
로고(`ticker_logos`)와 동일한 캐시·워밍업 구조를 공유합니다.

**Path Parameters**
- `ticker`: 종목 티커 (예: `BRK.B`, `007660`)

**Response (200)**
```json
{
  "ticker": "BRK.B",
  "korean_name": "버크셔 해서웨이 B",
  "source": "cached"
}
```

`source` 값:
- `cached`: Supabase 캐시에서 조회됨
- `toss_lookup`: 토스 조회 후 캐시에 저장되어 반환됨
- `none`: 한글명을 찾지 못함 (`korean_name = null`)

### POST /api/screener/names
여러 티커 한글명을 한 번에 조회합니다. (Supabase 캐시 우선, 미스 시 Toss 폴백)

**Request**
```json
{
  "tickers": ["BRK.B", "MSFT", "007660"],
  "max_count": 30
}
```

**Response (200)**
```json
{
  "items": [
    { "ticker": "BRK.B", "korean_name": "버크셔 해서웨이 B", "source": "cached" },
    { "ticker": "MSFT", "korean_name": null, "source": "none" }
  ]
}
```

> **표시 규칙**: 관리자 화면의 종목명은 모든 메뉴에서 한글명으로 통일합니다.
> `guru_reports.company_name`, 스크리너 `name` 필드 모두 이 캐시를 기준으로 채워집니다.

### POST /api/report/generate
단일 종목 리포트 생성

**Request**
```json
{ "ticker": "NVDA" }
```

**Response**: [report-schema.md](./report-schema.md) 참조

### POST /api/scheduler/trigger
수동으로 일일 배치 실행 (테스트/긴급 재실행용)

**Request**
```json
{ "dry_run": false }
```

**Response**
```json
{
  "job_id": "daily-2026-09-22",
  "status": "started",
  "tickers_queued": 5
}
```

---

## 3. Supabase 테이블 스키마

자세한 내용은 [report-schema.md](./report-schema.md) 참조

### reports 테이블
```sql
CREATE TABLE reports (
  id          UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  ticker      TEXT NOT NULL,
  date        DATE NOT NULL,
  verdict     TEXT CHECK (verdict IN ('BUY', 'SELL', 'HOLD', 'WATCH')),
  confidence  INTEGER CHECK (confidence BETWEEN 0 AND 100),
  content     JSONB NOT NULL,
  created_at  TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE(ticker, date)
);
```
