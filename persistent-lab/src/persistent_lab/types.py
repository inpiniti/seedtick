"""공용 타입·예외·JSON 유틸."""

from __future__ import annotations

import json
import math
from dataclasses import dataclass, field
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import numpy as np


class PersistentLabError(RuntimeError):
    """패키지 공통 예외."""


class ProposalError(ValueError):
    """LLM 제안이 스키마/범위 검증을 통과하지 못함."""


class EvaluationError(PersistentLabError):
    """프로젝트 평가 실행 실패."""


@dataclass
class ChatResult:
    content: str
    requested_model: str | None = None
    response_model: str | None = None
    auto_selected: bool = False
    fallback_used: bool = False
    usage: dict[str, Any] = field(default_factory=dict)


@dataclass
class EvaluationResult:
    metrics: dict[str, Any]
    summary: str
    artifacts: dict[str, Any] = field(default_factory=dict)


def utc_now() -> str:
    return datetime.now(UTC).isoformat(timespec="seconds")


def jsonable(value: Any) -> Any:
    """numpy/pandas/Path를 포함한 값을 JSON 직렬화 가능한 값으로 바꾼다."""
    if value is None or isinstance(value, (str, bool, int)):
        return value
    if isinstance(value, float):
        return value if math.isfinite(value) else None
    if isinstance(value, np.generic):
        item = value.item()
        return jsonable(item)
    if isinstance(value, np.ndarray):
        return [jsonable(item) for item in value.tolist()]
    if isinstance(value, Path):
        return str(value)
    if isinstance(value, dict):
        return {str(key): jsonable(item) for key, item in value.items()}
    if isinstance(value, (list, tuple, set)):
        return [jsonable(item) for item in value]
    if isinstance(value, datetime):
        return value.isoformat()
    # pandas.Timestamp, numpy datetime64 등
    if hasattr(value, "isoformat"):
        try:
            return str(value.isoformat())
        except Exception:  # pragma: no cover - 방어적
            pass
    return str(value)


def dumps_json(value: Any, *, indent: int | None = None) -> str:
    return json.dumps(
        jsonable(value),
        ensure_ascii=False,
        allow_nan=False,
        indent=indent,
    )


def loads_json(raw: str | None, default: Any = None) -> Any:
    if raw is None or not str(raw).strip():
        return default
    try:
        return json.loads(raw)
    except (TypeError, ValueError):
        return default
