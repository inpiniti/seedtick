# toss-broker (로컬 PC 전용 AI 스윙 집행기)

> **보안 원칙**: 이 패키지는 Vercel 등 퍼블릭 클라우드에 배포하지 않고 로컬 PC(`127.0.0.1:3100`)에서만 실행합니다.
> 모든 `/v1/broker/*` 관리 엔드포인트는 `Authorization: Bearer <BROKER_API_TOKEN>` 인증이 필요하며, 주문 직전 **리스크 헌법 10조(R1~R10)**를 코드로 강제합니다.

## 주요 기능

- `authManager.ts`: 토스 OAuth2 `client_credentials` 단일 토큰 관리 (20시간 선제 갱신 + 401 단일 락 재발급)
- `marketCalendar.ts`: 토스 미국장 달력(`/api/v1/market-calendar/US`) 파싱 및 서머타임·소수점 거래창 계산
- `tossClient.ts`: 잔고·매수여력·환율·실시간 시세·소수점 시장가 매수/매도 (단일 OAuth 토큰)
- `dailyOrchestrator.ts`: 미국장 달력 기반 단독 데몬 — 장마감 배치 스냅샷 → 잔고 동기화 → 위원회 심의 → 소수점 거래창 집행 → 주간 복기를 `us_date`당 1회 멱등 자동 실행 (`AUTO_ORCHESTRATE=false`로 비활성화 가능)
- `constitution.ts`: 리스크 헌법 R1~R10 결정론적 검증기
- `shadowLedger.ts`: `SWING_MODE=SHADOW` 시 실제 시세 기반 가상 원장 체결·평가
- `executor.ts`: `SwingPlan` 소비 → 헌법 검증 → 매도 → 3초 대기 → 매수 집행 → `swing_executions` 기록
- `stopMonitor.ts`: 장중 30초 간격 보유 종목 손절선(`holding_stops` 및 `-8%` 비상손절) 감시

## 검증 명령

```bash
bun install
bun run typecheck
bun test
bun run lint
```
