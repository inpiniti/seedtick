"""실패 기록 정규화·그룹화·교훈 생성 (순수 함수).

메모리 저장소에 쌓인 거절/평가 실패/무효 제안 기록을 숫자를 제거한 서명으로
묶어 반복 패턴과 다음 실험에 반영할 교훈을 결정론적으로 만든다. LLM 호출 없이
동작하며, 프롬프트에 넣을 짧은 텍스트로 바로 포맷할 수 있다.
"""

from __future__ import annotations

import re
from collections import Counter
from collections.abc import Mapping, Sequence
from typing import Any

FAILURE_KINDS = frozenset(
    {
        "rejected",
        "failed",
        "invalid",
        "candidate_rejected",
        "experiment_failed",
        "proposal_invalid",
    }
)
_NUMBER_RE = re.compile(r"[-+]?(?:\d+\.\d+|\d+)")
_WHITESPACE_RE = re.compile(r"\s+")
MAX_SIGNATURE_LENGTH = 180
MAX_GROUP_EXAMPLES = 3


def normalize_signature(text: Any, *, max_length: int = MAX_SIGNATURE_LENGTH) -> str:
    """숫자/공백 차이를 제거해 같은 원인의 실패를 같은 서명으로 만든다."""
    raw = str(text or "").strip()
    if not raw:
        return "unknown"
    raw = _NUMBER_RE.sub("<n>", raw)
    raw = _WHITESPACE_RE.sub(" ", raw).replace('"', "'")
    if max_length > 0 and len(raw) > max_length:
        raw = raw[:max_length].rstrip() + "…"
    return raw or "unknown"


def failure_signature(kind: Any, detail: Any) -> str:
    """실패 종류 + 정규화된 상세 문구로 안정적인 서명을 만든다."""
    kind_text = str(kind or "failure").strip().lower() or "failure"
    return f"{kind_text}: {normalize_signature(detail)}"


def is_failure_memory(memory: Mapping[str, Any]) -> bool:
    """실패 분석에 포함할 메모리인지 판별한다."""
    kind = str(memory.get("kind") or "").strip().lower()
    if not kind:
        return False
    if kind in FAILURE_KINDS:
        return True
    return any(token in kind for token in ("reject", "fail", "invalid"))


def analyze_failures(
    memories: Sequence[Mapping[str, Any]], *, max_groups: int = 8
) -> dict[str, Any]:
    """실패 메모리를 서명별로 묶고 패턴/교훈을 만든다."""
    failure_items = [
        dict(item)
        for item in (memories or [])
        if isinstance(item, Mapping) and is_failure_memory(item)
    ]
    groups: dict[str, dict[str, Any]] = {}
    kind_counts: Counter[str] = Counter()
    for item in failure_items:
        kind = str(item.get("kind") or "failure").strip().lower()
        kind_counts[kind] += 1
        summary = str(item.get("summary") or "").strip()
        signature = str(item.get("signature") or "").strip()
        if not signature:
            signature = failure_signature(kind, summary)
        group = groups.setdefault(
            signature,
            {
                "signature": signature,
                "kind": kind,
                "count": 0,
                "latest_experiment_id": None,
                "examples": [],
            },
        )
        group["count"] = int(group["count"]) + 1
        exp_id = item.get("experiment_id")
        if exp_id is not None:
            try:
                exp_num = int(exp_id)
            except (TypeError, ValueError):
                exp_num = None
            if exp_num is not None:
                latest = group["latest_experiment_id"]
                if latest is None or exp_num > int(latest):
                    group["latest_experiment_id"] = exp_num
            else:
                group["latest_experiment_id"] = exp_id
        if summary and len(group["examples"]) < MAX_GROUP_EXAMPLES:
            example = normalize_signature(summary, max_length=220)
            if example not in group["examples"]:
                group["examples"].append(example)

    ordered = sorted(
        groups.values(), key=lambda group: (-int(group["count"]), str(group["signature"]))
    )
    repeated = [group for group in ordered if int(group["count"]) >= 2]
    patterns: list[str] = []
    lessons: list[str] = []
    if not failure_items:
        patterns.append("아직 기록된 실패가 없다.")
        lessons.append("검증(walk-forward)과 가드레일 기준으로 첫 실험을 판단하라.")
    else:
        for kind, count in sorted(kind_counts.items(), key=lambda kv: (-kv[1], kv[0])):
            patterns.append(f"{kind} 실패 {count}회")
        for group in repeated[:max_groups]:
            patterns.append(f"반복 실패 {group['count']}회: {group['signature']}")

        if repeated:
            top = repeated[0]
            lessons.append(
                f"'{top['signature']}' 실패가 {top['count']}회 반복됐다. "
                "같은 제안을 그대로 반복하지 말고 원인 축을 바꿔라."
            )
        if len(ordered) == len(failure_items) and len(failure_items) >= 2:
            lessons.append(
                "모든 실패 원인이 서로 다르다. 새 제안 전에 스키마/범위/데이터 누수 "
                "규칙을 먼저 점검하라."
            )
        signatures = [str(group["signature"]) for group in ordered]
        lowered = [signature.lower() for signature in signatures]
        if any("가드레일" in signature for signature in signatures):
            lessons.append(
                "가드레일 위반 실패가 있다. 주 지표만 보지 말고 악화된 가드레일 "
                "지표를 함께 확인하라."
            )
        validation_tokens = (
            "유효성",
            "검증",
            "허용되지 않은",
            "필요",
            "스키마",
            "범위",
            "거부",
            "invalid",
        )
        if any(
            token in signature or token in lowered_text
            for signature, lowered_text in zip(signatures, lowered, strict=True)
            for token in validation_tokens
        ):
            lessons.append(
                "검증/스키마 오류를 줄이려면 제안 형식과 허용 범위를 먼저 확인하라."
            )
        runtime_tokens = ("평가", "실패", "error", "exception", "lightgbm", "학습")
        if any(
            token in signature or token in lowered_text
            for signature, lowered_text in zip(signatures, lowered, strict=True)
            for token in runtime_tokens
        ) and not any("검증/스키마" in lesson for lesson in lessons):
            lessons.append(
                "평가 실패 원인을 먼저 제거하고 한 번에 한 축만 바꿔 다시 검증하라."
            )
        if not lessons:
            lessons.append(
                "실패 사유를 반영해 이전과 다른 피처/파라미터/정책 축을 탐색하라."
            )

    return {
        "total_failures": int(len(failure_items)),
        "unique_signatures": int(len(ordered)),
        "repeated_count": int(len(repeated)),
        "groups": ordered[:max_groups],
        "repeated": repeated[:max_groups],
        "kind_counts": dict(sorted(kind_counts.items())),
        "patterns": patterns[:12],
        "lessons": lessons[:6],
    }


def format_failure_analysis(analysis: Mapping[str, Any] | None) -> str:
    """실패 분석 결과를 프롬프트용 짧은 텍스트로 포맷한다."""
    if not isinstance(analysis, Mapping) or not analysis.get("total_failures"):
        return "기록된 실패 없음."
    lines = [
        f"총 실패 {int(analysis.get('total_failures') or 0)}건, "
        f"고유 원인 {int(analysis.get('unique_signatures') or 0)}건, "
        f"반복 원인 {int(analysis.get('repeated_count') or 0)}건"
    ]
    patterns = [str(item) for item in (analysis.get("patterns") or []) if str(item).strip()]
    if patterns:
        lines.append("패턴: " + " | ".join(patterns[:6]))
    groups = analysis.get("groups") or []
    top_groups = [
        group
        for group in groups
        if isinstance(group, Mapping) and int(group.get("count") or 0) > 0
    ][:4]
    if top_groups:
        lines.append(
            "주요 실패 서명: "
            + " | ".join(
                f"{group.get('signature')} (x{group.get('count')})" for group in top_groups
            )
        )
    lessons = [str(item) for item in (analysis.get("lessons") or []) if str(item).strip()]
    if lessons:
        lines.append("교훈: " + " | ".join(lessons[:4]))
    return "\n".join(lines)


# 호환용 별칭
render_failure_analysis = format_failure_analysis
format_failure_prompt = format_failure_analysis


__all__ = [
    "FAILURE_KINDS",
    "MAX_SIGNATURE_LENGTH",
    "analyze_failures",
    "failure_signature",
    "format_failure_analysis",
    "format_failure_prompt",
    "is_failure_memory",
    "normalize_signature",
    "render_failure_analysis",
]
