# Account Vault 아키텍처

```mermaid
flowchart LR
  Browser[브라우저 /vault] -->|VAULT_ACCESS_SECRET| Route[Elysia Vault routes]
  Route --> Service[VaultService]
  Service --> Crypto[VaultEncryption AES-256-GCM]
  Service -->|service-role| Supabase[(Supabase PostgREST)]
  Crypto -->|VAULT_ENCRYPTION_KEY| Service
```

`reportist-vault`는 AI Gateway와 독립적으로 배포됩니다. `/vault`는 정적 HTML 셸만 반환하고, 브라우저는 전용 `VAULT_ACCESS_SECRET`으로 인증된 API를 호출합니다. Elysia 라우트는 요청 스키마를 확인해 VaultService로 전달합니다. 서비스는 입력과 도메인 규칙을 검증하고 민감값을 서버 측에서 암호화한 다음 Supabase에 저장합니다. 목록에서 복호화한 비밀값은 반환하지 않고 마스킹만 합니다. reveal API만 값을 복호화해 반환하며, 브라우저는 이를 클립보드 복사에 사용합니다.

암호화는 버전·랜덤 IV·인증 태그를 포함한 `v1` AES-256-GCM 형식으로 저장합니다. `VAULT_ENCRYPTION_KEY`는 Base64로 인코딩한 32바이트 키입니다. 키 누락이나 인증 태그 검증 실패 시 평문 폴백 없이 요청을 실패시킵니다. 키를 안전한 비밀 저장소에 백업하고 배포 간 동일하게 유지해야 합니다. 키 교체 기능은 제공하지 않으므로 임의로 바꾸면 기존 암호문을 복구할 수 없습니다.
