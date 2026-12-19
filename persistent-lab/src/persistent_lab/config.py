"""환경 변수 기반 설정.

우선순위:
- PERSISTENT_LAB_GATEWAY_* > AI_GATEWAY_* > 기본값
- 비밀값은 환경 변수에서만 읽고 로그/상태 파일에 남기지 않는다.
"""

from __future__ import annotations

import os
from collections.abc import Mapping
from dataclasses import dataclass
from pathlib import Path

DEFAULT_GATEWAY_URL = "http://localhost:3000"
DEFAULT_STATE_DIR = ".state"
DEFAULT_TIMEOUT_S = 60.0
DEFAULT_RETRIES = 2
DEFAULT_RETRY_BACKOFF_S = 0.5
DEFAULT_MODEL_CACHE_TTL_S = 3600.0
DEFAULT_OUTPUT_LANGUAGE = "ko"


def _first_nonempty(env: Mapping[str, str], *names: str) -> str:
    for name in names:
        raw = env.get(name)
        if raw is None:
            continue
        value = raw.strip()
        if value:
            return value
    return ""


def _env_float(env: Mapping[str, str], name: str, default: float) -> float:
    raw = env.get(name)
    if raw is None or not raw.strip():
        return default
    try:
        value = float(raw.strip())
    except ValueError:
        return default
    return value if value > 0 else default


def _env_int(env: Mapping[str, str], name: str, default: int, *, minimum: int = 0) -> int:
    raw = env.get(name)
    if raw is None or not raw.strip():
        return default
    try:
        value = int(raw.strip())
    except ValueError:
        return default
    return value if value >= minimum else default


@dataclass(frozen=True)
class LabConfig:
    gateway_url: str = DEFAULT_GATEWAY_URL
    gateway_secret: str = ""
    gateway_model: str | None = None
    gateway_timeout_s: float = DEFAULT_TIMEOUT_S
    gateway_retries: int = DEFAULT_RETRIES
    gateway_retry_backoff_s: float = DEFAULT_RETRY_BACKOFF_S
    model_cache_ttl_s: float = DEFAULT_MODEL_CACHE_TTL_S
    state_dir: Path = Path(DEFAULT_STATE_DIR)
    output_language: str = DEFAULT_OUTPUT_LANGUAGE

    @classmethod
    def from_env(
        cls,
        env: Mapping[str, str] | None = None,
        *,
        state_dir: str | Path | None = None,
        gateway_url: str | None = None,
        gateway_model: str | None = None,
        gateway_timeout_s: float | None = None,
        gateway_retries: int | None = None,
    ) -> LabConfig:
        source: Mapping[str, str] = os.environ if env is None else env

        url = (
            gateway_url.strip()
            if gateway_url is not None and gateway_url.strip()
            else _first_nonempty(
                source,
                "PERSISTENT_LAB_GATEWAY_URL",
                "AI_GATEWAY_URL",
            )
            or DEFAULT_GATEWAY_URL
        )
        secret = _first_nonempty(
            source,
            "PERSISTENT_LAB_GATEWAY_SECRET",
            "AI_GATEWAY_SECRET",
            "GATEWAY_SECRET",
        )

        model: str | None
        if gateway_model is not None:
            model = gateway_model.strip() or None
        else:
            model = (
                _first_nonempty(
                    source,
                    "PERSISTENT_LAB_MODEL",
                    "AI_GATEWAY_MODEL",
                )
                or None
            )

        state_raw = (
            str(state_dir)
            if state_dir is not None and str(state_dir).strip()
            else _first_nonempty(source, "PERSISTENT_LAB_STATE_DIR")
            or DEFAULT_STATE_DIR
        )
        timeout = (
            gateway_timeout_s
            if gateway_timeout_s is not None and gateway_timeout_s > 0
            else _env_float(source, "PERSISTENT_LAB_GATEWAY_TIMEOUT_S", DEFAULT_TIMEOUT_S)
        )
        retries = (
            gateway_retries
            if gateway_retries is not None and gateway_retries >= 0
            else _env_int(source, "PERSISTENT_LAB_GATEWAY_RETRIES", DEFAULT_RETRIES, minimum=0)
        )
        backoff = _env_float(
            source, "PERSISTENT_LAB_GATEWAY_RETRY_BACKOFF_S", DEFAULT_RETRY_BACKOFF_S
        )
        ttl = _env_float(source, "PERSISTENT_LAB_MODEL_CACHE_TTL_S", DEFAULT_MODEL_CACHE_TTL_S)
        language = _first_nonempty(source, "PERSISTENT_LAB_OUTPUT_LANGUAGE") or DEFAULT_OUTPUT_LANGUAGE

        return cls(
            gateway_url=url,
            gateway_secret=secret,
            gateway_model=model,
            gateway_timeout_s=timeout,
            gateway_retries=retries,
            gateway_retry_backoff_s=backoff,
            model_cache_ttl_s=ttl,
            state_dir=Path(state_raw).expanduser(),
            output_language=language,
        )

    def public_dict(self) -> dict:
        """비밀값을 제외한 공개 설정."""
        return {
            "gateway_url": self.gateway_url,
            "gateway_model": self.gateway_model,
            "gateway_timeout_s": self.gateway_timeout_s,
            "gateway_retries": self.gateway_retries,
            "model_cache_ttl_s": self.model_cache_ttl_s,
            "state_dir": str(self.state_dir),
            "output_language": self.output_language,
        }
