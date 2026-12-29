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
GATEWAY_SECRET=           # 내부 호출 인증 토큰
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

## reportist-analyzer → HuggingFace Docker Space

### Space 설정
```
Space 이름: reportist-analyzer
SDK: Docker
하드웨어: CPU Basic (무료)
Persistent Storage: 필요 없음 (Supabase 사용)
```

### Dockerfile
```dockerfile
FROM python:3.12-slim

WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY app/ ./app/

EXPOSE 7860
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "7860"]
```

### HuggingFace Secrets
```
SUPABASE_URL=
SUPABASE_KEY=
AI_GATEWAY_URL=          # reportist-ai-gateway Vercel URL
AI_GATEWAY_SECRET=
TOSS_API_KEY=
KIS_API_KEY=
DISCORD_WEBHOOK_URL=
PAPER_TRADING_MODE=true  # 실거래 전 반드시 false로 변경
```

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
3. `reportist-analyzer` HF Space 배포 (PAPER_TRADING_MODE=true)
4. GitHub Actions warm-up 설정
5. 최소 1주일 paper-trading 모드로 검증
6. `PAPER_TRADING_MODE=false` 로 변경 → 실거래 시작

---

## service-hub → Vercel (독립 프로젝트)

모든 서비스를 아이콘 바탕화면·아키텍처 맵으로 보여주는 `service-hub/` 정적 앱이에요.

- **Root Directory**: `service-hub`
- **Framework**: Vite (Output Directory `dist`)
- **환경변수**: 없음 (비밀값 미사용)
- **서버리스 함수**: `service-hub/api/status.js` — 고정 허용목록 URL의 상태만 점검
- **자동 배포**: `.github/workflows/deploy-vercel.yml`의 `deploy-hub` 잡. GitHub Actions 시크릿 `VERCEL_PROJECT_ID_HUB`가 등록된 경우에만 실행돼요.
- **수동 배포**: Vercel 대시보드에서 프로젝트를 만들고 Root Directory를 `service-hub`로 설정한 뒤, `main` 브랜치를 연결해요.

---

## partners → Vercel (선택)

네이버 키워드 × 쿠팡 파트너스 대시보드 `partners/`도 Vercel에 웹으로 배포할 수 있어요.

- **배포 URL**: https://seedtick.vercel.app/
- **Root Directory**: `partners` (같은 저장소를 Vercel 프로젝트로 한 번 더 Import해야 해요)
- **Framework**: Vite (Output Directory `dist`)
- **런타임**: Bun (`vercel.json`의 `bunVersion: "1.4.x"`)
- **서버리스 함수**: `api/index.js` — `src/server/vercel.ts`를 빌드한 번들이에요. `/api/*` 요청을 공용 `createApiHandler`로 넘겨요.
- **환경변수 (Vercel Dashboard)**: `NAVER_CLIENT_ID`, `NAVER_CLIENT_SECRET`, `COUPANG_ACCESS_KEY`, `COUPANG_SECRET_KEY`, (선택) `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`
- **Supabase**: 일일 캐시를 쓰려면 `partners/supabase/migration_partners_keyword_cache.sql` 적용
- **자동 배포**: `.github/workflows/deploy-vercel.yml`의 `deploy-partners` 잡. GitHub Actions 시크릿 `VERCEL_PROJECT_ID_PARTNERS`가 등록된 경우에만 실행돼요.
- **주의**: API 키를 서버 환경변수로 두더라도 공개 URL은 누구나 키 할당량을 소모할 수 있어요. 공개 배포 시에는 접근 제한(Vercel Deployment Protection 등)을 함께 검토해요.
