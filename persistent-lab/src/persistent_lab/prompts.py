"""프롬프트 조립 (LLM이 JSON 제안 하나만 내도록 강제)."""

from __future__ import annotations

import json
from collections.abc import Mapping, Sequence
from typing import Any

from persistent_lab.failure_analysis import analyze_failures, format_failure_analysis
from persistent_lab.types import jsonable

PRIMARY_HISTORY_LIMIT = 8
MEMORY_PROMPT_LIMIT = 12
_MEMORY_TEXT_LIMIT = 700


def _compact(value: Any) -> str:
    return json.dumps(jsonable(value), ensure_ascii=False, separators=(",", ":"))


def redact_locked_metrics(value: Any) -> Any:
    """잠금된 홀드아웃 지표(`holdout_*`) 키를 재귀적으로 제거한 사본을 반환한다."""
    if isinstance(value, Mapping):
        return {
            key: redact_locked_metrics(item)
            for key, item in value.items()
            if not str(key).strip().lower().startswith("holdout_")
        }
    if isinstance(value, (list, tuple)):
        return [redact_locked_metrics(item) for item in value]
    return value


def redact_locked_text(text: Any) -> str:
    """요약 문자열에서 홀드아웃 줄을 제거한다 (프롬프트 누출 차단)."""
    raw = str(text or "")
    if not raw:
        return ""
    kept: list[str] = []
    omitted = False
    for line in raw.splitlines():
        lowered = line.lower()
        if "holdout" in lowered or "홀드아웃" in line:
            omitted = True
            continue
        kept.append(line)
    if omitted:
        kept.append("[잠금된 홀드아웃 정보는 프롬프트에서 제외됨]")
    return "\n".join(kept)


def _clip_text(text: Any, limit: int = _MEMORY_TEXT_LIMIT) -> Any:
    if isinstance(text, str):
        text = redact_locked_text(text)
        return text if len(text) <= limit else text[:limit].rstrip() + "…"
    if isinstance(text, Mapping):
        return {key: _clip_text(value, limit) for key, value in text.items()}
    if isinstance(text, (list, tuple)):
        return [_clip_text(value, limit) for value in text]
    return text


def build_proposal_messages(
    *,
    goal: str,
    project_title: str,
    guidance: str,
    champion: dict[str, Any] | None,
    history: Sequence[dict[str, Any]],
    memories: Sequence[Mapping[str, Any]] | None = None,
    failure_analysis: Mapping[str, Any] | None = None,
) -> list[dict[str, str]]:
    system = (
        "너는 자율 퀀트 연구 루프 'Persistent Lab'의 수석 연구원이다. "
        "현재 챔피언을 능가할 다음 단일 실험을 제안하라. "
        "반드시 JSON 객체 하나만 출력한다. 코드블록/설명문/주석 금지. "
        "형식: {\"rationale\":\"한두 문장 근거\",\"proposal\":{...가이드의 스키마...}}"
    )
    champion_view = (
        {
            "experiment_id": champion.get("experiment_id"),
            "metrics": redact_locked_metrics(champion.get("metrics")),
            "proposal": redact_locked_metrics(champion.get("proposal")),
            "rationale": redact_locked_text(champion.get("rationale")),
        }
        if champion
        else None
    )
    recent = []
    for item in list(history)[:PRIMARY_HISTORY_LIMIT]:
        recent.append(
            {
                "experiment_id": item.get("id"),
                "status": item.get("status"),
                "valid": item.get("valid"),
                "promoted": item.get("promoted"),
                "score": item.get("score"),
                "summary": redact_locked_text(item.get("summary")),
                "rationale": redact_locked_text(item.get("rationale")),
                "proposal": redact_locked_metrics(item.get("proposal")),
                "metrics": redact_locked_metrics(item.get("metrics")),
                "error": redact_locked_text(item.get("error")),
            }
        )
    raw_memories = list(memories or [])
    memory_views: list[dict[str, Any]] = []
    for item in raw_memories[:MEMORY_PROMPT_LIMIT]:
        if not isinstance(item, Mapping):
            continue
        memory_views.append(
            {
                "kind": item.get("kind"),
                "experiment_id": item.get("experiment_id"),
                "signature": item.get("signature"),
                "summary": redact_locked_text(item.get("summary")),
                "detail": _clip_text(redact_locked_metrics(item.get("detail") or {})),
            }
        )
    if failure_analysis is None:
        analysis: dict[str, Any] = analyze_failures(raw_memories)
    else:
        analysis = dict(failure_analysis)
    failure_text = redact_locked_text(format_failure_analysis(analysis))
    user_parts = [
        f"목표: {goal}",
        f"프로젝트: {project_title}",
        "",
        "평가 규율:",
        "- 제안은 검증 가능한 1개 실험으로 실행된다. 주 지표가 챔피언보다 명확히 좋고 가드레일을 지켜야 승격된다.",
        "- 과거 실패 제안과 같은 값을 반복하지 말고, 실패 사유를 반영해 탐색하라.",
        "- 주어진 허용 범위/키/열거값을 벗어난 값은 거부된다. 데이터 누수나 테스트 구간 직접 사용은 금지.",
        "- 락된 홀드아웃(`holdout_*`)은 최종 확인용으로 잠겨 있다. 홀드아웃 수치를 보지도 쓰지도 말고 검증(walk-forward 포함) 기준으로 일반화하라.",
        "",
        "현재 챔피언:",
        _compact(champion_view),
        "",
        "최근 실험 기록(최신순):",
        _compact(recent) if recent else "[]",
        "",
        "실패 분석:",
        failure_text,
        "",
        "장기 실험 기억(최신순, 잠금 지표 제외):",
        _compact(memory_views) if memory_views else "[]",
        "",
        "제안 가이드:",
        guidance.strip(),
        "",
        "지금 바로 JSON 객체 하나만 출력하라.",
    ]
    return [
        {"role": "system", "content": system},
        {"role": "user", "content": "\n".join(user_parts)},
    ]
