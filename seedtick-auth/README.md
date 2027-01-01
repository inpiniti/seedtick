# seedtick-auth

Seedtick 서비스들의 **중앙 로그인·토큰 발급 서비스**예요. 한 번 로그인하면 시크릿 인증이 필요한 서비스(볼트, AI 게이트웨이, 서비스 허브, 채팅 등)가 이 서비스가 발급한 Auth v1 토큰을 검증해서 사용해요.

- 배포 URL(기본값): `https://auth-lilac-sigma.vercel.app`
- Vercel 프로젝트 이름: `seedtick-auth`
- **Root Directory**: `seedtick-auth`
- 런타임: Bun (`vercel.json`의 `bunVersion: "1.4.x"`), 프레임워크: Elysia
- 서버리스 함수: `api/index.js` (`src/index.ts`를 bun build한 커밋 산출물)

## Auth v1 토큰 계약

- 형식: `v1.<payloadB64Url>.<signatureB64Url>` (패딩 없는 base64url)
- payload JSON: `{"iss":"seedtick-auth","sub":"<loginId>","iat":<unixSec>,"exp":<unixSec>,"ver":1}`
- 서명: `base64url(HMAC-SHA256(AUTH_TOKEN_SECRET, "v1.<payloadB64Url>"))`
- 검증: 3파트·`v1` 접두 → HMAC 재계산 후 상수시간 비교 → payload JSON 파싱 → `iss === "seedtick-auth"`, `ver === 1`, `exp > now`, `sub` 비어 있지 않음

토큰 검증만 하는 서비스는 `AUTH_TOKEN_SECRET`만 같은 값으로 설정하면 돼요.

## 환경변수 (Vercel Dashboard에서 설정)

| 이름 | 필수 | 설명 |
| :--- | :--- | :--- |
| `AUTH_LOGIN_ID` | 예 | 중앙 로그인 아이디 |
| `AUTH_LOGIN_PASSWORD` | 예 | 중앙 로그인 비밀번호 |
| `AUTH_TOKEN_SECRET` | 예 | Auth v1 토큰 HMAC 서명 키. 검증 서비스와 **같은 값**을 공유해요 |
| `AUTH_TOKEN_TTL_DAYS` | 아니요 | 토큰 유효 기간(일). 기본 `30` |
| `AUTH_ALLOWED_ORIGINS` | 아니요 | 팝업 `postMessage`를 허용할 origin 목록(콤마 구분). 비우면 기본 허용목록 사용 |

세 값(`AUTH_LOGIN_ID`, `AUTH_LOGIN_PASSWORD`, `AUTH_TOKEN_SECRET`) 중 하나라도 비어 있으면 로그인 요청은 `503 AUTH_NOT_CONFIGURED`를 반환하고, `/health`·`/auth/verify` 등은 안전하게 동작해요.

기본 허용 origin 목록:

```text
https://auth-lilac-sigma.vercel.app
https://seedtick-auth.vercel.app
https://reportist-vault-sigma.vercel.app
https://younginpiniti-ai-gateway.hf.space
https://seedtick-ai-gateway.vercel.app
https://younginpiniti-api-gateway.hf.space
https://web-alpha-silk-vpgst9ht7z.vercel.app
https://agent-board.vercel.app
https://seedtick.vercel.app
https://www.reportist.kr
https://reportist.kr
https://reportist-admin.vercel.app
https://chat.reportist.kr
https://reportist-chat.vercel.app
https://game.reportist.kr
https://reportist-game.vercel.app
https://service-hub-delta-six.vercel.app
http://localhost:3000 (외 주요 로컬 개발 포트)
```

## 엔드포인트

| 메서드 | 경로 | 설명 |
| :--- | :--- | :--- |
| `GET` | `/` | 한국어 Auth 홈(로그인 상태·로그인 폼·토큰 발급 안내). 토큰 원문은 표시하지 않아요 |
| `GET` | `/health` | `{ "status": "ok" }` |
| `GET` | `/login` | 로그인 페이지. 팝업(`popup=1&origin=<origin>`)·OAuth 리다이렉트(`redirect_uri=<url>&state=<state>`)·`next=<상대경로>` 지원 |
| `POST` | `/auth/login` | `{ loginId, password, redirectUri?, state? }` → `{ token, sub, expiresAt, redirectUrl? }` + `seedtick_auth` HttpOnly 쿠키. 실패 시 `401 INVALID_CREDENTIALS`, 미설정 시 `503 AUTH_NOT_CONFIGURED` |
| `POST` | `/auth/token` | OAuth 2.0 리다이렉트 콜백 코드(`{ code, redirectUri }`)를 검증해 `v1` 토큰(`{ token, sub, expiresAt }`)으로 교환 (허용 origin CORS 지원) |
| `GET` | `/auth/session` | `{ authenticated, sub?, expiresAt? }` (쿠키 또는 Bearer) |
| `POST` | `/auth/logout` | 쿠키 삭제 + `{ ok: true }` |
| `GET` | `/auth/verify` | `Authorization: Bearer <token>` → `{ valid, sub?, exp? }`. 형식·서명 오류도 `200 { valid: false }` |
| `OPTIONS` | `/*` | `204` (CORS 허용 헤더는 붙이지 않음) |

## 다른 서비스 연동 방법

1. **팝업 로그인**: 서비스가 아래 URL을 `window.open`으로 열고, `message` 이벤트에서 `type === 'seedtick-auth'`인 `token`·`expiresAt`을 받아요.

   ```text
   https://auth-lilac-sigma.vercel.app/login?popup=1&origin=<encodeURIComponent(location.origin)>
   ```

   Auth 페이지는 `origin`이 허용목록에 있을 때만 `window.opener.postMessage({ type: 'seedtick-auth', token, expiresAt }, origin)`를 보내고 창을 닫아요. 허용목록 외 origin은 무시해요.

2. **서버 간 검증**: 서비스 서버는 `AUTH_TOKEN_SECRET`으로 토큰을 검증하거나 Auth 서비스의 `GET /auth/verify`를 호출해요.

3. **공유 시크릿**: `AUTH_TOKEN_SECRET`은 토큰을 검증하는 모든 서비스의 환경변수에 **같은 값**으로 설정해요. (서비스별 시크릿 값은 문서·로그·커밋에 남기지 않아요.)

## Vercel 프로젝트 생성 (사람이 1회 수행)

1. Vercel 대시보드에서 이 저장소를 Import해서 새 프로젝트 이름을 `seedtick-auth`로 만들어요.
2. **Root Directory**를 `seedtick-auth`로 설정해요.
3. Vercel Git 연동은 해제해요. 배포는 GitHub Actions(`deploy-vercel.yml`, target `auth` / `seedtick-auth`)에서만 수행해요.
4. 프로젝트 Settings → Environment Variables에 위 환경변수 이름으로 값을 설정해요.
5. `gh workflow run deploy-vercel.yml -f target=auth`로 첫 배포를 실행해요.

## 로컬 개발 · 검증

```powershell
cd seedtick-auth
bun install
bun run dev          # http://localhost:3000
bun run typecheck
bun test
npx biome check src tests
bun run build        # api/index.js 갱신 (커밋 대상)
```

로컬에서 로그인까지 확인하려면 `.env.example`을 참고해 `.env`에 `AUTH_LOGIN_ID`, `AUTH_LOGIN_PASSWORD`, `AUTH_TOKEN_SECRET`을 설정해요. (`AUTH_TOKEN_SECRET`은 길고 무작위인 값으로 만들어요.)
