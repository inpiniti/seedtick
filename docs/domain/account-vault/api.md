# Account Vault API

모든 데이터 API는 `Authorization: Bearer <VAULT_ACCESS_SECRET>` 인증이 필요합니다. AI Gateway 시크릿과 별개이며, `/vault`는 비밀값을 포함하지 않는 HTML 화면입니다.

| Method | Path | 기능 |
|---|---|---|
| `GET` | `/vault/state` | 서비스, 계정, 로그인 ID, 마스킹된 비밀값, 프로젝트 목록 |
| `POST`, `PATCH`, `DELETE` | `/vault/accounts[/:id]` | 서비스 계정 생성·수정·삭제 |
| `POST`, `PATCH`, `DELETE` | `/vault/secrets[/:id]` | 비밀값 생성·수정·삭제 |
| `GET` | `/vault/secrets/:id/reveal` | 특정 비밀값 복호화. UI의 클립보드 복사에 사용 |
| `POST`, `PATCH`, `DELETE` | `/vault/projects[/:id]` | 관리 프로젝트 생성·수정·삭제 |

`/vault/state`는 Supabase 설정이 없으면 `200`과 `supabaseConfigured: false`, 빈 목록을 반환합니다. 저장 API는 설정이 없으면 `503`을 반환합니다. Vault 암호화 키가 없거나 유효하지 않으면 데이터 API는 `503`, 인증 실패 시 `401`을 반환합니다. 로그인 ID는 인증된 state 응답에 포함되고, 비밀값 원문은 reveal 응답에만 포함됩니다.
