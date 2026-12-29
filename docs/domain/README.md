# Reportist 도메인 지도 (Domain Map)

| 도메인 | 상태 | 관련 경로 | 한 줄 요약 |
| :--- | :--- | :--- | :--- |
| **[Subscription & Auth](file:///c:/Users/user/repositories/reportist/docs/domain/subscription/README.md)** | 개발 중 | `reportist-admin/src/lib/subscription`, `src/components/subscription` | 사용자 인증(Supabase OAuth) 및 PortOne V2 기반 정기 결제/Free-Pro 멤버십 티어 관리 |
| **[Report](file:///c:/Users/user/repositories/reportist/docs/domains/report/overview.md)** | 운용 중 | `reportist-admin/src/components/research`, `api-gateway/engine` | 13인 투자 거장 AI 합의 표결 및 SEC 공시 데이터팩 기반 종합 투자 보고서 |
| **[Screener](file:///c:/Users/user/repositories/reportist/docs/domains/screener/)** | 운용 중 | `reportist-admin/src/app/screener` | 실시간 미국/한국 주식 후보군 및 가치주 스크리너 |
| **[Admin](file:///c:/Users/user/repositories/reportist/docs/domains/admin/)** | 운용 중 | `reportist-admin/src/app/admin` | 시스템 상태 점검 및 파이프라인 트리거 |
| **[Feedback](file:///c:/Users/user/repositories/seedtick/docs/domain/feedback/README.md)** | 개발 중 | `reportist-admin/src/app/feedback`, `src/components/feedback` | 사용자 불편 사항(버그) 및 기능 제안 수집, 공감 투표, 상태 추적 및 관리자 공식 답변 |
| **[Account Vault](account-vault/README.md)** | 개발 중 | `reportist-vault/src/routes/vault-ui.ts`, `src/domain/vault` | 외부 서비스 계정·프로젝트 메모와 암호화된 로그인 ID·비밀값 관리 |
