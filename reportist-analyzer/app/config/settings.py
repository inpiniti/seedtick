"""
애플리케이션 설정 관리 (Pydantic Settings)
"""
from typing import Literal

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=(".env", ".env.local"),
        env_file_encoding="utf-8",
        extra="ignore",
    )

    # 기본 환경
    ENV: Literal["development", "production", "test"] = "development"
    LOG_LEVEL: str = "INFO"
    DRY_RUN: bool = True  # 안전을 위해 기본값 True

    # AI-Gateway 연동 (LLM 전송은 전부 reportist-ai-gateway가 소유한다)
    AI_GATEWAY_URL: str = "http://localhost:3000"
    AI_GATEWAY_MODEL: str = "nvidia/nemotron-3.5-super-vl:free"
    # 보고서 판단값은 한 실행 안에서 모델이 섞이지 않도록 단일 모델을 고정한다.
    # 비우면 AI_GATEWAY_MODEL을 사용한다. 게이트웨이에 명시 모델로 전달되며,
    # 장애 시 다른 모델로 조용히 갈아타지 않고 게이트웨이 재시도 후 실패 처리한다.
    AI_REPORT_MODEL: str = ""
    AI_REPORT_TEMPERATURE: float = 0.0
    AI_GATEWAY_TIMEOUT: float = 300.0  # 긴 32K 응답 수용을 위해 300초로 상향
    AI_FIRST_TOKEN_TIMEOUT: float = 20.0  # 스트리밍 첫 글자(TTFT) 대기 상한(초). 20초 내 무응답 시 즉시 탈락 및 다음 슬롯 전환
    AI_CHUNK_TIMEOUT: float = 20.0  # 토큰 간 지연 상한(초). 생성 중 연결 정체(Hang) 감지
    # 생성 다양성(temperature). 내재가치·투자의견 변동 폭을 줄이기 위해 기본값을 낮춘다.
    AI_GATEWAY_TEMPERATURE: float = 0.1
    # 순위 강등까지 필요한 연속 모델 레벨 실패 횟수. 1이면 첫 실패 즉시 강등.
    # 2 이상이면 일시적 503 한 번으로는 순위를 내리지 않아 불필요한 하향을 줄인다.
    AI_MODEL_FAILURE_THRESHOLD: int = 1
    # 강등된 모델을 다시 시도하기 전까지 대기하는 초 (half-open 프로모션 쿨다운).
    # 프로바이더 과부하는 실제로 몇 분 안에 풀리므로 00:01 리셋까지 기다릴 필요가 없다.
    AI_MODEL_PROMOTION_COOLDOWN_SEC: float = 600.0
    # 반복 실패 시 백오프 상한(초)
    AI_MODEL_PROMOTION_MAX_COOLDOWN_SEC: float = 3600.0
    AI_GATEWAY_SECRET: str = ""  # reportist-ai-gateway의 GATEWAY_SECRET (Bearer 토큰)
    AI_CONCURRENCY: int = 13  # 전역 AI 동시 호출 상한 (여러 티커 파이프라인이 공유하는 세마포어 크기)
    AI_REQUEST_INTERVAL_SEC: float = 0.0  # 요청 간 대기시간(초)
    AI_RETRY_DELAY_SEC: float = 1.0  # AI 슬롯 재시도 및 429 RateLimit 대기시간(초)
    AI_GATEWAY_MAX_TOKENS: int = 32768  # 모델 최대 생성 토큰 (32K 지원)

    # 프롬프트 규격 버전 (guru_opinions.prompt_version 에 기록 → 품질 회귀 추적용)
    REPORT_PROMPT_VERSION: str = "2026-10-08.v4"

    MAX_ANALYZE_COUNT: int = 0  # 1일 최대 리포트 분석 종목 수 (0: 스크리너 전체 무제한)
    REPORT_TICKER_CONCURRENCY: int = 2  # 종목 단위 동시 분석 수 (기본 2: 2개 종목 병렬 파이프라인 실행)
    # Supabase 연동
    SUPABASE_URL: str = ""
    SUPABASE_SERVICE_ROLE_KEY: str = ""
    # 관리자 JWT 검증용 anon 키 (Auth /auth/v1/user 호출 시 apikey 헤더에 사용)
    SUPABASE_ANON_KEY: str = ""
    # 로컬 toss-broker가 일일 배치 스냅샷을 호출할 때 쓰는 서비스 토큰
    SWING_BATCH_TOKEN: str = ""
    # 타이밍 드릴 무로그인 게임 세션 HMAC 서명 키 (미설정 시 개발용 기본값)
    TIMING_GAME_SECRET: str = ""
    # 타이밍 게임 LLM 감사 게이트 (기본 OFF, .env/.env.local 또는 프로세스 env로 설정)
    TIMING_LLM_GATE: str = ""
    TIMING_LLM_TIMEOUT_SECONDS: float = 60.0
    # 감사 1건당 LLM 샘플 수 (다수결 + 최악 기대순익 히스테리시스). 1이면 단일 샘플.
    TIMING_LLM_K: int = 3
    # 감사 모델 (빈 값이면 기본: 게이트웨이 /v1/models를 하루 한 번 조회해 최고 성능 모델 자동 선택,
    # 조회 실패 시 마지막 선택/폴백 모델 유지). 값을 넣으면 그 모델로 고정한다.
    TIMING_LLM_MODEL: str = ""

    # 알림
    DISCORD_WEBHOOK_URL: str = ""

    # 타이밍 드릴 개발자 피드백 (Resend HTTP API — SMTP 포트가 막힌 배포 환경에서도 동작)
    RESEND_API_KEY: str = ""
    # 테스트 도메인(onboarding@resend.dev)은 Resend 가입 메일로만 발송 가능하다.
    # 다른 받는 사람에게 보내려면 Resend에서 도메인을 인증한 뒤 FROM/TO를 모두 변경한다.
    TIMING_FEEDBACK_TO_EMAIL: str = "younginpiniti@gmail.com"
    TIMING_FEEDBACK_FROM_EMAIL: str = "onboarding@resend.dev"

    # X (Twitter) API 연동
    TWITTER_API_KEY: str = ""
    TWITTER_API_SECRET: str = ""
    TWITTER_ACCESS_TOKEN: str = ""
    TWITTER_ACCESS_TOKEN_SECRET: str = ""
    TWITTER_CLIENT_ID: str = ""
    TWITTER_CLIENT_SECRET: str = ""


settings = Settings()
