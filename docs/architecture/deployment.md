# 배포 전략

## reportist-ai-gateway → Vercel

### 환경 구성
- **런타임**: Bun
- **프레임워크**: Elysia (Bun.serve 엔트리포인트)
- **리전**: ICN1 (Seoul) 또는 NRT1 (Tokyo) — 한국 시장 기준

### vercel.json
```json
{
  "buildCommand": "bun run build",
  "outputDirectory": "dist",
  "functions": {
    "src/index.ts": {
      "runtime": "bun@1.x"
    }
  }
}
```

### 환경변수 (Vercel Dashboard)
```
AUTH_TOKEN_SECRET=        # seedtick-auth 공유 서명 키 (중앙 Auth 로그인 검증)
GATEWAY_SECRET=           # 내부 호출 인증 토큰 (선택 폴백)
GEMINI_API_KEY_1=
GEMINI_API_KEY_2=
OPENAI_API_KEY_1=
CLAUDE_API_KEY_1=
```

### 무료 티어 제약
- 함수 실행 시간: 최대 10초 (Hobby 플랜)
- 월간 요청 수: 100,000건
- 대역폭: 100GB

---

## api-gateway → HuggingFace Docker Space (내장 분석 엔진 포함)

구 `reportist-analyzer`(HF Space `coin-bridge`)는 폐기했어요. 분석 엔진(FastAPI)은 `api-gateway/engine/`으로 흡수되어
같은 Docker 컨테이너 안에서 `127.0.0.1:8000`으로만 뜨고, 외부 요청은 `api-gateway`의 `/api/*` 프록시를 거쳐요.

### Space 설정
```
Space 이름: api-gateway
SDK: Docker
하드웨어: CPU Basic (무료)
Persistent Storage: 필요 없음 (Supabase 사용)
```

### 이미지 구성
- `Dockerfile`: `web/`(Vite 뷰어) → Bun 의존성 → Python 3.12 + `engine/requirements.txt` 순서로 합칩니다.
- `docker-entrypoint.sh`: `engine`(uvicorn, 127.0.0.1:8000)과 `api-gateway`(bun, `PORT`)를 함께 띄웁니다.
- 자동 배포: `.github/workflows/deploy-api-gateway-hf.yml` (변경 경로 `api-gateway/**`)

### HuggingFace Secrets (api-gateway Space에 설정)
```
AUTH_TOKEN_SECRET=          # seedtick-auth 공유 서명 키 (웹 콘솔 + 내장 분석 엔진 관리자 API 공용)
API_GATEWAY_SECRET=
REPORTIST_AI_GATEWAY_URL=
REPORTIST_AI_GATEWAY_SECRET=
SUPABASE_URL=
SUPABASE_SERVICE_ROLE_KEY=
SUPABASE_ANON_KEY=          # 관리자 JWT 검증 폴백 (비우면 SUPABASE_SERVICE_ROLE_KEY로 대체)
AI_GATEWAY_SECRET=          # 분석 엔진의 LLM 호출 (비우면 docker-entrypoint가 REPORTIST_AI_GATEWAY_SECRET → GATEWAY_SECRET 순으로 채움)
TIMING_GAME_SECRET=
DISCORD_WEBHOOK_URL=
RESEND_API_KEY=
DRY_RUN=false
```
(그 밖의 잡용 제공자 키는 `api-gateway/.env.example` 참고)

### 무료 티어 제약
- **Sleep 정책**: 48시간 유휴 시 슬립
  - 대응: scheduler가 GitHub Actions cron으로 매일 깨우기
  - 또는 Space 설정에서 "Always On" 활성화 (유료)
- **메모리**: 16GB RAM (CPU Basic)
- **영구 저장소**: 없음 (필요 시 Supabase Storage 사용)

### GitHub Actions Warm-up (무료 대안)
```yaml
# .github/workflows/warmup.yml
name: Warmup HF Space
on:
  schedule:
    - cron: '0 2 * * *'  # UTC 02:00 = KST 11:00 (배치 1시간 전)
jobs:
  warmup:
    runs-on: ubuntu-latest
    steps:
      - run: curl ${{ secrets.HF_SPACE_URL }}/health
```

---

## Supabase

서버 배포 없음. 클라이언트 라이브러리로만 사용.

```
프로젝트 이름: reportist
Region: ap-northeast-1 (Tokyo)
사용 테이블: reports, orders, error_logs
```

---

## 배포 순서

1. `reportist-ai-gateway` Vercel 배포 → URL 확보
2. Supabase 프로젝트 생성 → 스키마 적용
3. `api-gateway` HF Space 배포 (내장 분석 엔진 포함)
4. GitHub Actions warm-up 설정 (`/health`로 Space 깨우기)

---

## service-hub → Vercel (독립 프로젝트)

모든 서비스를 아이콘 바탕화면·아키텍처 맵으로 보여주는 `service-hub/` 정적 앱이에요.

- **Root Directory**: `service-hub`
- **Framework**: Vite (Output Directory `dist`)
- **환경변수**: 없음 (비밀값 미사용)
- **서버리스 함수**: `service-hub/api/status.js` — 고정 허용목록 URL의 상태만 점검
- **자동 배포**: `.github/workflows/deploy-vercel.yml`의 `deploy-recent` 매트릭스 잡. Vercel API에서 프로젝트 이름 `service-hub`으로 ID를 조회하므로 별도 시크릿 등록이 필요 없어요.
- **수동 배포**: Vercel 대시보드에서 프로젝트를 만들고 Root Directory를 `service-hub`로 설정한 뒤 Vercel Git 연동은 해제해요. `gh workflow run deploy-vercel.yml -f target=hub`로 배포할 수 있어요.

---

## partners → Vercel (선택)

네이버 키워드 × 쿠팡 파트너스 대시보드 `partners/`도 Vercel에 웹으로 배포할 수 있어요.

- **배포 URL**: https://seedtick.vercel.app/
- **Root Directory**: `partners` (같은 저장소를 Vercel 프로젝트로 한 번 더 Import한 뒤 Git 연동은 해제해요)
- **Framework**: Vite (Output Directory `dist`)
- **런타임**: Bun (`vercel.json`의 `bunVersion: "1.4.x"`)
- **서버리스 함수**: `api/index.js` — `src/server/vercel.ts`를 빌드한 번들이에요. `/api/*` 요청을 공용 `createApiHandler`로 넘겨요.
- **환경변수 (Vercel Dashboard)**: `NAVER_CLIENT_ID`, `NAVER_CLIENT_SECRET`, `COUPANG_ACCESS_KEY`, `COUPANG_SECRET_KEY`, (선택) `AUTH_TOKEN_SECRET` (설정 시 Seedtick Auth 로그인 필수), (선택) `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`
- **Supabase**: 일일 캐시를 쓰려면 `partners/supabase/migration_partners_keyword_cache.sql` 적용
- **자동 배포**: `.github/workflows/deploy-vercel.yml`의 `deploy-recent` 매트릭스 잡. Vercel API에서 프로젝트 이름 `seedtick`으로 ID를 조회하므로 별도 시크릿 등록이 필요 없어요. Vercel Git 연동은 해제해 커밋마다 자동 배포되지 않게 해요.
- **주의**: API 키를 서버 환경변수로 두더라도 공개 URL은 누구나 키 할당량을 소모할 수 있어요. 공개 배포 시에는 접근 제한(Vercel Deployment Protection 등)을 함께 검토해요.

---

## seedtick-auth → Vercel (독립 프로젝트)

Seedtick 서비스들의 중앙 로그인·토큰 발급 서비스예요. `reportist-vault`에서 분리한 별도 Vercel 프로젝트로 배포해요.

- **배포 URL**: https://auth-lilac-sigma.vercel.app
- **Vercel 프로젝트 이름**: `seedtick-auth` (Root Directory `seedtick-auth`)
- **런타임**: Bun (`vercel.json`의 `bunVersion: "1.4.x"`), Elysia
- **서버리스 함수**: `api/index.js` — `src/index.ts`를 bun build한 번들 산출물을 커밋해요.
- **환경변수 (Vercel Dashboard)**: `AUTH_LOGIN_ID`, `AUTH_LOGIN_PASSWORD`, `AUTH_TOKEN_SECRET`, (선택) `AUTH_TOKEN_TTL_DAYS`, (선택) `AUTH_ALLOWED_ORIGINS`
- **공유 키**: 토큰을 검증하는 모든 서비스(`api-gateway`, `reportist-ai-gateway`, `reportist-vault`, `agent-board`, `reportist-admin`, `partners`)에 `AUTH_TOKEN_SECRET`을 같은 값으로 설정해요. `agent-board` 웹(`/api/login`)은 `SUPABASE_SERVICE_ROLE_KEY`를 서버 전용으로 함께 설정해 두면 Supabase Users를 따로 등록하지 않아도 Seedtick Auth 로그인만으로 세션이 자동 발급돼요. 값은 문서·로그·커밋에 남기지 않아요.
- **자동 배포**: `.github/workflows/deploy-vercel.yml`의 `deploy-recent` 매트릭스 잡. Vercel API에서 프로젝트 이름 `seedtick-auth`으로 ID를 조회하므로 별도 시크릿 등록이 필요 없어요. 수동 배포는 `gh workflow run deploy-vercel.yml -f target=auth`.

자세한 설정·엔드포인트는 `seedtick-auth/README.md`를 참고해요.

---

## Vercel 서비스 공통 배포 규칙

Vercel Hobby 플랜은 하루 100회 배포 한도(`api-deployments-free-per-day`)가 있어요. 커밋마다 Vercel Git 연동이 프리뷰·프로덕션 배포를 만들면 금방 한도가 차므로, 모든 Vercel 프로젝트는 Git 연동을 해제하고 GitHub Actions에서만 배포해요.

- 배포 워크플로: `.github/workflows/deploy-vercel.yml` — `main` 푸시 시 변경 경로가 있는 서비스만 `vercel --prod` 실행
- Git 연동 일괄 해제: `.github/workflows/vercel-git-cleanup.yml`을 Actions에서 수동 실행(`inpiniti/seedtick`에 연결된 프로젝트만 해제)
- 최근 Vercel 프로젝트는 프로젝트 ID 시크릿 없이 이름으로 API 조회:

| 서비스 | Vercel 프로젝트 | 경로 | 수동 target |
| :--- | :--- | :--- | :--- |
| service-hub | `service-hub` | `service-hub/` | `hub`, `service-hub` |
| partners | `seedtick` | `partners/` | `partners`, `seedtick` |
| timing-drill | `timing-drill` | `timing-drill/` | `timing`, `timing-drill` |
| hype-archive | `hype-archive` | `hype-archive/` | `hype`, `hype-archive` |
| reportist-vault | `reportist-vault` | `reportist-vault/` | `vault`, `reportist-vault` |
| seedtick-auth | `seedtick-auth` | `seedtick-auth/` | `auth`, `seedtick-auth` |
| agent-board web | `agent-board` | `agent-board/web/` | `web`, `agent-board` |

기존 프로젝트(`reportist-video`, `reportist-ai-gateway`, `reportist-chat`, `reportist-game`)는 `VERCEL_PROJECT_ID_*` 시크릿으로 프로젝트 ID를 지정해요.
