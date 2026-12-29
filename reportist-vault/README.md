# Reportist Vault

AI Gateway와 독립적으로 배포하는 개인 계정·프로젝트·비밀값 관리 서비스입니다. Vercel 프로젝트의 Root Directory를 `reportist-vault`로 지정해 배포합니다.

## 설정

1. Supabase SQL Editor에서 `supabase/migration_vault_accounts.sql`을 실행합니다. 기존 테이블이 이미 있으면 `create table if not exists`로 보존합니다. 이전 버전을 이미 실행했다면 권한 부여를 반영하도록 파일을 다시 실행하세요.
2. `VAULT_ACCESS_SECRET`, `VAULT_ENCRYPTION_KEY`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`를 Vercel 환경변수로 설정합니다.
3. 이미 암호화된 계정 데이터를 계속 사용한다면 기존 `VAULT_ENCRYPTION_KEY`를 그대로 설정하세요. 기존 `GATEWAY_SECRET`은 Vault 인증에 사용되지 않습니다.
4. Vercel 프로젝트의 Root Directory를 `reportist-vault`로 지정하고 배포한 뒤 `/vault`를 엽니다.
   - Vercel Git 연동은 해제하고, `main`에 `reportist-vault/**` 변경이 푸시되면 `.github/workflows/deploy-vercel.yml`의 `deploy-recent` 잡이 프로젝트 이름 `reportist-vault`으로 ID를 조회해 자동 배포하게 해요.

`SUPABASE_SERVICE_ROLE_KEY`에는 legacy `service_role` JWT 또는 새 `sb_secret_...` 키를 사용할 수 있습니다. 새 secret key는 JWT가 아니므로 Supabase 요청에 `apikey` 헤더로만 전송합니다.

`VAULT_ACCESS_SECRET`은 Gateway 시크릿과 다른 긴 임의 문자열이어야 합니다. `VAULT_ENCRYPTION_KEY`는 Base64로 인코딩한 32바이트 키이며, 분실·변경하면 기존 암호문을 복구할 수 없습니다. 둘 다 서버 환경변수와 안전한 비밀 저장소에서만 관리하세요.

## 로컬 개발 및 검증

```powershell
bun install
bun run dev
bun run typecheck
bun test
npx biome check src/config/env.ts src/app.ts src/domain/vault src/routes/vault-ui.ts tests
```
