"""프롬프트 조립 (LLM이 JSON 제안 하나만 내도록 강제)."""

from __future__ import annotations

import json
from collections.abc import Sequence
from typing import Any

from persistent_lab.types import jsonable

PRIMARY_HISTORY_LIMIT = 8


def _compact(value: Any) -> str:
    return json.dumps(jsonable(value), ensure_ascii=False, separators=(",", ":"))


def build_proposal_messages(
    *,
    goal: str,
    project_title: str,
    guidance: str,
    champion: dict[str, Any] | None,
    history: Sequence[dict[str, Any]],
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
            "metrics": champion.get("metrics"),
            "proposal": champion.get("proposal"),
            "rationale": champion.get("rationale"),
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
                "summary": item.get("summary"),
                "rationale": item.get("rationale"),
                "proposal": item.get("proposal"),
                "metrics": item.get("metrics"),
                "error": item.get("error"),
            }
        )
    user_parts = [
        f"목표: {goal}",
        f"프로젝트: {project_title}",
        "",
        "평가 규율:",
        "- 제안은 검증 가능한 1개 실험으로 실행된다. 주 지표가 챔피언보다 명확히 좋고 가드레일을 지켜야 승격된다.",
        "- 과거 실패 제안과 같은 값을 반복하지 말고, 실패 사유를 반영해 탐색하라.",
        "- 주어진 허용 범위/키/열거값을 벗어난 값은 거부된다. 데이터 누수나 테스트 구간 직접 사용은 금지.",
        "",
        "현재 챔피언:",
        _compact(champion_view),
        "",
        "최근 실험 기록(최신순):",
        _compact(recent) if recent else "[]",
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
