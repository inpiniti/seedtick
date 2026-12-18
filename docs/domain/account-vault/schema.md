# Account Vault 스키마

마이그레이션: `reportist-ai-gateway/supabase/migration_vault_accounts.sql`

| 테이블 | 필드 | 설명 |
|---|---|---|
| `vault_accounts` | `id`, `service`, `alias` | 서비스 계정 식별 및 별칭 |
| `vault_accounts` | `login_id` | 로그인 ID 암호문 (AES-256-GCM `v1` 형식) |
| `vault_accounts` | `login_url`, `note`, `created_at`, `updated_at` | 로그인 링크, 메모, 생성·수정 시각 |
| `vault_secrets` | `id`, `account_id`, `kind`, `label` | 계정별 비밀 항목, 종류 및 라벨 |
| `vault_secrets` | `value` | 비밀번호·키·토큰 암호문 (AES-256-GCM `v1` 형식) |
| `vault_projects` | `id`, `account_id`, `name`, `url`, `note` | 계정별 관리 프로젝트 메모 |

`vault_secrets.account_id`와 `vault_projects.account_id`는 `vault_accounts.id`를 참조하며, 계정 삭제 시 하위 행도 삭제합니다. 모든 테이블은 RLS를 활성화하고 공개 정책을 추가하지 않습니다. service-role 키를 쓰는 서버 라우트만 DB에 접근합니다.
