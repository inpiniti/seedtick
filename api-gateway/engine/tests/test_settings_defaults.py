"""환경변수 미설정 시 설정 기본값 검증."""
from app.config.settings import Settings


def test_ai_gateway_url_default_matches_api_gateway(monkeypatch):
    """AI_GATEWAY_URL 미설정 시 api-gateway의 기본 업스트림 주소와 같은 값을 쓴다.

    api-gateway/src/config/env.ts의 DEFAULT_UPSTREAM_GATEWAY_URL과 일치하지 않으면
    HF Space에서 REPORTIST_AI_GATEWAY_URL 없이 배포했을 때 게이트웨이 잡은 동작하지만
    분석 엔진의 LLM 호출만 localhost로 가서 실패한다.
    """
    monkeypatch.delenv("AI_GATEWAY_URL", raising=False)
    settings = Settings(_env_file=None)
    assert settings.AI_GATEWAY_URL == "https://younginpiniti-ai-gateway.hf.space"


def test_ai_gateway_model_and_max_tokens_have_defaults(monkeypatch):
    """AI_GATEWAY_MODEL/AI_GATEWAY_MAX_TOKENS 미설정 시에도 엔진 LLM 호출이 동작한다."""
    monkeypatch.delenv("AI_GATEWAY_MODEL", raising=False)
    monkeypatch.delenv("AI_GATEWAY_MAX_TOKENS", raising=False)
    monkeypatch.delenv("AI_REPORT_MODEL", raising=False)
    settings = Settings(_env_file=None)
    assert settings.AI_GATEWAY_MODEL == "nvidia/nemotron-3.5-super-vl:free"
    assert settings.AI_GATEWAY_MAX_TOKENS == 32768
    assert settings.AI_REPORT_MODEL == ""
