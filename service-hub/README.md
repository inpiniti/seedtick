# Seedtick Service Hub

Seedtick 모노레포의 모든 서비스를 **바탕화면 아이콘**처럼 한눈에 보고, 서로의 연결을 **아키텍처 맵**으로 확인하는 독립 Vite + React 19 + TypeScript 앱이에요.

## 화면 구성

- **바탕화면 보기**: 카테고리별 서비스 아이콘 타일 그리드. 검색·카테고리 필터를 지원하고, 타일을 누르면 `<dialog>` 상세 창(주소·스택·연결 서비스·저장소 경로)이 열려요.
- **아키텍처 보기**: `사용자 접점 → 게이트웨이 → AI 런타임 → 데이터·외부` 4계층 다이어그램. 노드를 선택하면 연결된 경로만 강조되고 오른쪽 패널에 연결 목록이 표시돼요.
- **실시간 상태**: 배포 환경(Vercel)에서는 서버리스 함수 `api/status.js`가 고정 허용목록의 `/health`·루트 주소를 점검해 타일·노드에 상태 점을 표시해요. 로컬 dev에서는 API가 없으므로 조용히 미확인 상태로 떨어져요.

## 데이터 관리

- 서비스 목록: `src/data/services.ts` (`SERVICES`)
- 서비스 간 연결: `src/data/connections.ts` (`CONNECTIONS`)
- 상태 점검 대상 URL: `api/status.js` (`TARGETS`, 보안을 위해 서버 하드코딩 allowlist)

새 서비스를 추가하려면 `SERVICES`에 항목을 추가하고, 연결이 있으면 `CONNECTIONS`와 필요 시 `api/status.js`의 `TARGETS`에 주소를 넣어요. 현재 중지된 서비스는 `stopped: true`로 두면 링크·상태 점검 없이 **중지됨** 배지로 표시돼요.

## 로컬 실행

```bash
npm install
npm run dev        # http://localhost:5190
npm run typecheck  # tsc -b --noEmit
npm run build      # tsc -b && vite build
npm run preview
```

## Vercel 배포

- 프로젝트 Root Directory: `service-hub`
- Framework Preset: Vite (Output Directory `dist`)
- SPA rewrite는 `vercel.json`, 상태 API는 `api/status.js`(서버리스 함수)로 자동 인식돼요.
- `NEXT_PUBLIC_`/`VITE_` 환경변수는 필요 없어요. 비밀값은 사용하지 않아요.
- 자동 배포: `main`에 `service-hub/**` 변경이 푸시되면 `.github/workflows/deploy-vercel.yml`의 `deploy-recent` 잡이 Vercel API에서 프로젝트 이름 `service-hub`으로 ID를 조회해 배포해요. Vercel Git 연동은 해제해 커밋당 자동 배포 한도를 아껴요.
