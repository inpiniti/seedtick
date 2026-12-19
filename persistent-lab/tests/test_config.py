from __future__ import annotations

from pathlib import Path

from persistent_lab.config import DEFAULT_GATEWAY_URL, LabConfig


def test_defaults() -> None:
    cfg = LabConfig.from_env({})
    assert cfg.gateway_url == DEFAULT_GATEWAY_URL
    assert cfg.gateway_secret == ""
    assert cfg.gateway_model is None
    assert cfg.gateway_timeout_s == 60.0
    assert cfg.gateway_retries == 2
    assert cfg.gateway_retry_backoff_s == 0.5
    assert cfg.model_cache_ttl_s == 3600.0
    assert cfg.state_dir == Path(".state")
    assert cfg.output_language == "ko"


def test_env_precedence() -> None:
    env = {
        "PERSISTENT_LAB_GATEWAY_URL": "http://lab.local/",
        "AI_GATEWAY_URL": "http://ai.local",
        "PERSISTENT_LAB_GATEWAY_SECRET": "lab-secret",
        "AI_GATEWAY_SECRET": "ai-secret",
        "GATEWAY_SECRET": "gateway-secret",
        "PERSISTENT_LAB_MODEL": "lab-model",
        "AI_GATEWAY_MODEL": "ai-model",
        "PERSISTENT_LAB_STATE_DIR": "lab-state",
        "PERSISTENT_LAB_GATEWAY_TIMEOUT_S": "12.5",
        "PERSISTENT_LAB_GATEWAY_RETRIES": "5",
        "PERSISTENT_LAB_GATEWAY_RETRY_BACKOFF_S": "1.5",
        "PERSISTENT_LAB_MODEL_CACHE_TTL_S": "60",
        "PERSISTENT_LAB_OUTPUT_LANGUAGE": "en",
    }
    cfg = LabConfig.from_env(env)
    assert cfg.gateway_url == "http://lab.local/"
    assert cfg.gateway_secret == "lab-secret"
    assert cfg.gateway_model == "lab-model"
    assert cfg.state_dir == Path("lab-state")
    assert cfg.gateway_timeout_s == 12.5
    assert cfg.gateway_retries == 5
    assert cfg.gateway_retry_backoff_s == 1.5
    assert cfg.model_cache_ttl_s == 60.0
    assert cfg.output_language == "en"


def test_fallback_to_ai_gateway_env_and_blank_values() -> None:
    env = {
        "PERSISTENT_LAB_GATEWAY_URL": "   ",
        "AI_GATEWAY_URL": "http://ai.local/",
        "PERSISTENT_LAB_GATEWAY_SECRET": "",
        "AI_GATEWAY_SECRET": "",
        "GATEWAY_SECRET": "gateway-secret",
        "PERSISTENT_LAB_MODEL": "  ",
        "AI_GATEWAY_MODEL": "ai-model",
    }
    cfg = LabConfig.from_env(env)
    assert cfg.gateway_url == "http://ai.local/"
    assert cfg.gateway_secret == "gateway-secret"
    assert cfg.gateway_model == "ai-model"


def test_blank_model_means_auto_and_cli_overrides() -> None:
    env = {"PERSISTENT_LAB_MODEL": "env-model", "AI_GATEWAY_MODEL": "ai-model"}
    assert LabConfig.from_env(env, gateway_model="").gateway_model is None
    assert LabConfig.from_env(env, gateway_model="  ").gateway_model is None
    assert LabConfig.from_env(env, gateway_model=" pinned ").gateway_model == "pinned"
    cfg = LabConfig.from_env(
        env,
        state_dir=Path("override-state"),
        gateway_url="http://override.local",
        gateway_timeout_s=2.0,
        gateway_retries=0,
    )
    assert cfg.state_dir == Path("override-state")
    assert cfg.gateway_url == "http://override.local"
    assert cfg.gateway_timeout_s == 2.0
    assert cfg.gateway_retries == 0


def test_invalid_numeric_env_falls_back_to_defaults() -> None:
    env = {
        "PERSISTENT_LAB_GATEWAY_TIMEOUT_S": "not-a-number",
        "PERSISTENT_LAB_GATEWAY_RETRIES": "-3",
        "PERSISTENT_LAB_MODEL_CACHE_TTL_S": "0",
        "PERSISTENT_LAB_GATEWAY_RETRY_BACKOFF_S": "-1",
        "PERSISTENT_LAB_OUTPUT_LANGUAGE": "",
    }
    cfg = LabConfig.from_env(env)
    assert cfg.gateway_timeout_s == 60.0
    assert cfg.gateway_retries == 2
    assert cfg.model_cache_ttl_s == 3600.0
    assert cfg.gateway_retry_backoff_s == 0.5
    assert cfg.output_language == "ko"


def test_public_dict_hides_secret() -> None:
    cfg = LabConfig.from_env(
        {"PERSISTENT_LAB_GATEWAY_SECRET": "top-secret-value"}, state_dir="st"
    )
    public = cfg.public_dict()
    assert "gateway_secret" not in public
    assert "top-secret-value" not in str(public)
    assert public["state_dir"] == "st"
    assert public["gateway_url"] == "http://localhost:3000"
