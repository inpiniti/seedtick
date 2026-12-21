# Account Vault 기능

## 사용자 시나리오

- 서비스 종류별 계정 별칭을 추가하고 로그인 ID, 로그인 URL, 메모를 관리합니다.
- 계정별 비밀번호·API 키·토큰을 저장하고 목록에서는 마스킹된 값만 확인합니다.
- 복사 액션은 인증된 reveal API에서 값을 가져와 클립보드에 복사합니다.
- 계정별 프로젝트명과 URL, 메모를 기록하고 수정·삭제합니다.
- Supabase에 별칭, 로그인 ID, 비밀값, 프로젝트를 저장합니다. Vercel/Railway 등 외부 서비스에 자동 로그인하거나 API를 호출하지 않습니다.

## 초기 지원 서비스

Supabase, Vercel, Railway, GitHub, Hugging Face, Cloudflare, Fly.io, Render, 기타.

## 보안·운영 조건

- Vault 전용 `VAULT_ACCESS_SECRET`으로 모든 데이터 API를 인증합니다. AI Gateway의 `GATEWAY_SECRET`과 분리하고 사용자별 로그인을 추가하지 않습니다.
- 로그인 ID와 비밀값은 `VAULT_ENCRYPTION_KEY`를 이용한 AES-256-GCM 암호문으로 저장합니다.
- 목록 API는 비밀값을 마스킹하고, 클립보드 복사 동작만 전체 값을 받아옵니다.
- 키가 없거나 복호화에 실패하면 오류를 반환합니다. 평문 저장으로 폴백하지 않습니다.
- 레거시 평문 행은 인증된 조회 시 서버에서 암호화한 뒤 저장합니다.
