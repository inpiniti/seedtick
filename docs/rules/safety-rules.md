# 시스템 운영 및 안전 규칙 🛡️

> **방침**: 웹·배포 서비스(`reportist-admin`, `reportist-analyzer`, `reportist-ai-gateway`, `reportist-ai-stock` 등)는 자동매매(주문 발주)를 일체 수행하지 않는 **순수 분석·보고서·스크리닝·심의 무대 전용 시스템**입니다.
> 단, 비배포 로컬 PC 전용 패키지인 `toss-broker/`만 개인 실계좌 집행 예외로 분리 운영합니다.

---

## 1. 매매 기능 경계 (Web Zero-Trading & Local Broker Exception)

- **웹·배포 서비스 (주문 코드 0%)**: `reportist-admin`, `reportist-analyzer`, `reportist-ai-gateway`, `reportist-ai-stock` 및 기타 프론트엔드 앱에는 브로커 시크릿 보관, 주문 발주, 그리드 매매 로직을 절대 두지 않습니다.
- **로컬 전용 `toss-broker/` 예외**: `toss-broker/`는 로컬 PC(`127.0.0.1:3100`)에서만 실행되는 비배포 Bun+Elysia 실행기로, 개인 토스증권 Open API 실계좌/섀도 집행을 전담합니다.
  - 내부 관리 API는 반드시 `Authorization: Bearer <BROKER_API_TOKEN>` 인증을 요구해야 합니다.
  - 모든 주문 직전에 결정론적 **리스크 헌법 10조(R1~R10)** 검증과 킬 스위치(`AI_SWING_KILL_SWITCH`)를 강제 통과해야 하며, 장중 손절 감시는 LLM 없이 결정론 코드만 실행합니다.
  - `.env*`, 토스 토큰 캐시, 개인 잔고/체결 로컬 파일(`toss-broker/data/`)은 커밋을 원천 차단합니다.
- **웹 ↔ 브로커 계약**: 웹 영역과 `toss-broker/`는 Supabase 테이블(`swing_plans`, `swing_portfolio_snapshots`, `swing_executions`)을 통한 비동기 계약으로만 통신합니다.

---

## 2. 외부 데이터 수집 보호 (Rate Limits & Resilience)

- **Toss WTS 비공개 API**: 종목 스크리닝 및 로고/한글명 조회 시 과도한 요청 방지 및 세션 TTL 준수
- **DataRoma 크롤러**: 타임아웃 및 네트워크 장애 시 조용히 실패 처리하고 파이프라인 중단 없이 통과
- **Yahoo Finance / SEC**: 데이터 수집 실패 시 기본값 폴백으로 보고서 생성 파이프라인 완주 보장

---

## 3. AI Gateway 및 LLM 키 보호

- **키 및 모델 로테이션**: 429, 500, 503 에러 발생 시 즉시 다음 키 또는 하위 모델로 자동 전환
- **타임아웃 보호**: 스트리밍 첫 토큰 20초, 청크 간 20초 타임아웃으로 먹통(Hang) 방지
- **프롬프트 버전 관리**: `REPORT_PROMPT_VERSION`을 통해 분석 품질 및 스키마 일관성 추적

---

## 4. 알림 필수 항목

다음 이벤트는 반드시 Discord 웹훅으로 알림:

- 일일 파이프라인 완료 (스크리닝 종목 수, 13인 거장 리포트 생성 수)
- 에러 발생 (모든 ERROR 이상 레벨, `error_logs` DB 및 Discord 알림)
- AI 모델 풀 전면 소진 (CRITICAL)

```python
DISCORD_WEBHOOK_URL = os.getenv("DISCORD_WEBHOOK_URL")
# 설정되어 있지 않으면 콘솔 로그로 기록
```

