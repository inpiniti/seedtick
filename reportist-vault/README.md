# Reportist Vault

AI Gateway와 독립적으로 배포하는 개인 계정·프로젝트·비밀값 관리 서비스입니다. Vercel 프로젝트의 Root Directory를 `reportist-vault`로 지정해 배포합니다.

## 설정

1. Supabase SQL Editor에서 `supabase/migration_vault_accounts.sql`을 실행합니다. 기존 테이블이 이미 있으면 `create table if not exists`로 보존합니다. 이전 버전을 이미 실행했다면 권한 부여를 반영하도록 파일을 다시 실행하세요.
2. `VAULT_ACCESS_SECRET`, `VAULT_ENCRYPTION_KEY`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`를 Vercel 환경변수로 설정합니다.
3. 로그인은 별도 `seedtick-auth` 서비스(`https://auth-lilac-sigma.vercel.app`)가 담당합니다. Auth와 같은 시크릿을 `AUTH_TOKEN_SECRET`에 설정하면 `/vault` 상단의 `Auth로 로그인` 팝업 버튼으로 받은 Auth v1 토큰을 Vault 접속 시크릿 대신 사용할 수 있어요. 필요하면 `AUTH_SERVICE_URL`로 Auth 서비스 주소를 바꿀 수 있으며 기본값은 `https://auth-lilac-sigma.vercel.app`입니다.
   - `AUTH_TOKEN_SECRET`을 비워 두면 기존 `VAULT_ACCESS_SECRET` 인증만 동작하고, `Auth로 로그인` 버튼으로 받은 토큰은 거부됩니다.
   - Vault는 자체 로그인 페이지를 제공하지 않습니다. 이미 로그인된 Auth 세션이 있으면 팝업이 토큰을 전달하고 바로 닫혀요.
4. 이미 암호화된 계정 데이터를 계속 사용한다면 기존 `VAULT_ENCRYPTION_KEY`를 그대로 설정하세요. 기존 `GATEWAY_SECRET`은 Vault 인증에 사용되지 않습니다.
5. Vercel 프로젝트의 Root Directory를 `reportist-vault`로 지정하고 배포한 뒤 `/vault`를 엽니다.
   - Vercel Git 연동은 해제하고, `main`에 `reportist-vault/**` 변경이 푸시되면 `.github/workflows/deploy-vercel.yml`의 `deploy-recent` 잡이 프로젝트 이름 `reportist-vault`으로 ID를 조회해 자동 배포하게 해요.

`SUPABASE_SERVICE_ROLE_KEY`에는 legacy `service_role` JWT 또는 새 `sb_secret_...` 키를 사용할 수 있습니다. 새 secret key는 JWT가 아니므로 Supabase 요청에 `apikey` 헤더로만 전송합니다.

`VAULT_ACCESS_SECRET`은 Gateway 시크릿과 다른 긴 임의 문자열이어야 합니다. `VAULT_ENCRYPTION_KEY`는 Base64로 인코딩한 32바이트 키이며, 분실·변경하면 기존 암호문을 복구할 수 없습니다. `AUTH_TOKEN_SECRET`은 `seedtick-auth` 서비스와 같은 값을 사용해야 합니다. 셋 다 서버 환경변수와 안전한 비밀 저장소에서만 관리하세요.

## 로컬 개발 및 검증

```powershell
bun install
bun run dev
bun run typecheck
bun test
npx biome check src tests
bun run build
```

Vercel 진입점은 `api/index.js`이므로 소스 변경 후 `bun run build`로 다시 번들링해 함께 커밋하세요.
