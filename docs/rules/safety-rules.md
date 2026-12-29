# 시스템 운영 및 안전 규칙 🛡️

> **방침**: 모든 서비스(`reportist-admin`, `api-gateway/engine`, `reportist-ai-gateway`, `api-gateway` 등)는 자동매매(주문 발주)를 일체 수행하지 않는 **순수 분석·보고서·스크리닝 전용 시스템**입니다.

---

## 1. 매매 기능 경계 (Zero-Trading)

- **주문 코드 0%**: `reportist-admin`, `api-gateway/engine`, `reportist-ai-gateway` 및 기타 모든 앱에는 브로커 시크릿 보관, 주문 발주, 그리드 매매 로직을 절대 두지 않습니다.
- `.env*` 및 개인 계정 토큰/잔고/체결 파일은 커밋을 원천 차단합니다.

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

