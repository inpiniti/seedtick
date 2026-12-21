# Account Vault 도메인

## 책임

별도 `reportist-vault` 서비스에서 Supabase, Vercel, Railway 등 외부 서비스 계정과 그 계정이 관리하는 프로젝트를 정리합니다. 서비스 연동이나 운영 작업을 실행하지 않고, 계정 식별 정보와 비밀값을 개인이 관리하는 단일 사용자용 도구입니다. AI Gateway는 이 도메인이나 화면을 제공하지 않습니다.

## 도메인 모델

- **Account (애그리게이트 루트)**: 서비스 종류, 별칭, 로그인 ID, 로그인 URL, 메모를 관리합니다.
- **Secret (Account 하위 엔티티)**: 비밀번호, API 키, 토큰 등 라벨과 값을 관리합니다.
- **Project (Account 하위 엔티티)**: 서비스 계정에 속한 프로젝트명, URL, 메모를 관리합니다.
- **VaultService (도메인 서비스)**: 계정·비밀값·프로젝트의 유효성, 저장, 조회와 응답 모델을 관리합니다.
- **Vault encryption (도메인 서비스)**: 로그인 ID와 비밀값을 AES-256-GCM으로 암호화·복호화합니다.

## 불변식

1. 모든 API는 기존 `GATEWAY_SECRET` 인증을 요구합니다. `/vault` HTML에는 비밀 데이터를 포함하지 않습니다.
2. 로그인 ID와 비밀값은 전용 서버 환경변수 `VAULT_ENCRYPTION_KEY`로 암호화한 뒤에만 DB에 기록합니다.
3. 목록 응답은 비밀값의 마스킹만 포함하고, 인증된 reveal 요청만 전체 비밀값을 반환합니다.
4. 암호화 키가 없거나 형식이 맞지 않으면 Vault API는 저장·조회하지 않습니다. 키를 잃으면 암호화된 값을 복구할 수 없습니다.
5. Supabase service-role 키와 Vault 암호화 키는 브라우저에 전달하거나 저장소에 커밋하지 않습니다.

자세한 기능, 흐름, 스키마와 API는 [feature.md](feature.md), [architecture.md](architecture.md), [schema.md](schema.md), [api.md](api.md)를 확인하세요.
