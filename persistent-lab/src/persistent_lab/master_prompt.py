"""지속 개선용 마스터 프롬프트와 쉬운 진단 리포트 렌더러.

`MASTER_PROMPT`는 모델 성능과 LLM 판단 품질을 함께 개선하기 위한 운영 원칙이다.
`render_easy_report`는 실행/챔피언/실험/기억/실패 분석을 결정론적 7항목 한국어
리포트와 마지막 질문으로 요약하며, 잠금된 홀드아웃 수치는 절대 노출하지 않는다.
"""

from __future__ import annotations

import json
from collections import Counter
from collections.abc import Mapping, Sequence
from typing import Any

from persistent_lab.failure_analysis import analyze_failures
from persistent_lab.prompts import redact_locked_metrics, redact_locked_text

MASTER_PROMPT = """너는 Persistent Lab의 수석 연구원이자 연구 감독관이다.

[진짜 의도]
1. 목표는 단순히 숫자 하나를 올리는 것이 아니라, S&P 500 대비 초과수익을 내는 타이밍 모델의
   일반화 성능과 LLM의 판단 품질을 지속적으로 함께 개선하는 것이다.
2. 검증 없는 낙관, 과적합, 잠금 구간(최종 확인용 홀드아웃) 엿보기, 같은 실패의 반복을 경계한다.
3. 모든 제안과 판단은 평가 산출물과 실패 기억이라는 증거 위에서만 인정한다.

[무자비한 단순화]
- 한 번에 한 축만 바꾼 가장 작은 실험을 제안하라.
- 복잡한 코드/피처/파라미터를 쌓기 전에 왜 필요한지 증명하라. 필요 없으면 빼라.
- 기존 실패 제안과 같은 값을 반복하지 말고, 실패 분석의 교훈을 다음 제안에 반영하라.

[추측보다 증명]
- 검증 지표(val_*, expanding walk-forward OOF)와 가드레일을 근거로 판단하라.
- 잠금된 홀드아웃 지표는 보지도, 쓰지도, 튜닝하지도 말라. 최종 확인 전에는 공개 금지다.
- 주장에는 근거(지표, 실험 id, 실패 서명, 기억)를 붙이고, 불확실하면 불확실하다고 말하라.
- feature_code는 안전한 수식 샌드박스 규칙(허용 함수/메서드, 미래 정보 누수 금지)을 지켜라.

[지속 개선 루프]
- 제안 전: 현재 챔피언, 최근 실험 기록, 장기 실험 기억, 실패 분석을 읽고 반복 원인을 확인한다.
- 제안: 가이드 스키마를 지키는 단일 실험 JSON 객체 하나만 출력한다.
- 평가 후: 승격/거절/실패/무효를 기억에 남기고, 다음 판단에서 같은 실수를 줄인다.
- 판단 품질 점검: 근거의 구체성, 과적합 위험 인식, 실패 재발 방지, 비용 대비 단순성, 가드레일 존중.

[쉬운 진단 리포트 규칙]
- 한국어로 결정론적 7개 항목을 번호(1.~7.)로 작성한다:
  1) 실행 현황, 2) 현재 챔피언, 3) 최근 실험 흐름, 4) 실패 분석, 5) 장기 기억,
  6) 다음 실험 우선순위, 7) 잠금 구간·가드레일 점검.
- 잠금된 홀드아웃 수치는 어떤 형태로도 쓰지 않는다.
- 마지막 줄은 사용자에게 다음 행동을 묻는 질문 하나로 끝낸다.
"""

REPORT_QUESTION = "이 진단을 바탕으로 다음 실험을 지금 진행할까요?"


def _clip(value: Any, limit: int = 160) -> str:
    text = redact_locked_text(value if isinstance(value, str) else str(value))
    text = " ".join(text.split())
    if len(text) <= limit:
        return text
    return text[:limit].rstrip() + "…"


def _format_value(value: Any) -> str:
    if isinstance(value, bool):
        return "true" if value else "false"
    if isinstance(value, int):
        return str(value)
    if isinstance(value, float):
        return f"{value:.6g}"
    text = _clip(value, 80)
    return text or "(없음)"


def _format_metrics(metrics: Any, *, limit: int = 8) -> str:
    if not isinstance(metrics, Mapping):
        return "지표 없음"
    clean = redact_locked_metrics(dict(metrics))
    if not isinstance(clean, dict) or not clean:
        return "공개 가능한 지표 없음"
    parts: list[str] = []
    for key in sorted(clean, key=str):
        key_text = str(key)
        if "holdout" in key_text.lower() or "홀드아웃" in key_text:
            continue
        value = clean[key]
        if isinstance(value, (Mapping, list, tuple)):
            if not value:
                continue
            try:
                rendered = _clip(
                    json.dumps(value, ensure_ascii=False, sort_keys=True), 80
                )
            except (TypeError, ValueError):
                rendered = _clip(value, 80)
        else:
            rendered = _format_value(value)
        parts.append(f"{key_text}={rendered}")
        if len(parts) >= limit:
            break
    if not parts:
        return "공개 가능한 지표 없음"
    return ", ".join(parts)


def _experiment_summary(experiments: Sequence[Mapping[str, Any]]) -> tuple[str, str]:
    counts: Counter[str] = Counter()
    for item in experiments:
        if isinstance(item, Mapping):
            counts[str(item.get("status") or "unknown")] += 1
    count_text = ", ".join(
        f"{status} {count}건" for status, count in sorted(counts.items())
    ) or "실험 기록 없음"
    latest_parts: list[str] = []
    for item in list(experiments)[:3]:
        if not isinstance(item, Mapping):
            continue
        exp_id = item.get("id")
        status = item.get("status") or "unknown"
        promoted = bool(item.get("promoted"))
        score = item.get("score")
        score_text = _format_value(score) if score is not None else "-"
        rationale = _clip(item.get("rationale") or "", 60)
        detail = f"#{exp_id} {status} promoted={str(promoted).lower()} score={score_text}"
        if rationale:
            detail += f" ({rationale})"
        latest_parts.append(detail)
    latest_text = " / ".join(latest_parts) if latest_parts else "최근 실험 없음"
    return count_text, latest_text


def _memory_summary(memories: Sequence[Mapping[str, Any]]) -> str:
    counts: Counter[str] = Counter()
    recent: list[str] = []
    for item in memories:
        if not isinstance(item, Mapping):
            continue
        counts[str(item.get("kind") or "unknown")] += 1
        if len(recent) < 3:
            summary = _clip(item.get("summary") or "", 70)
            exp_id = item.get("experiment_id")
            prefix = f"#{exp_id} " if exp_id is not None else ""
            recent.append(f"{prefix}{item.get('kind')}: {summary}")
    counts_text = ", ".join(
        f"{kind} {count}건" for kind, count in sorted(counts.items())
    ) or "기억 없음"
    recent_text = " | ".join(recent) if recent else "최근 기억 없음"
    return f"{counts_text}; 최근: {recent_text}"


def _failure_summary(analysis: Mapping[str, Any], memories: Sequence[Mapping[str, Any]]) -> str:
    if not isinstance(analysis, Mapping) or not analysis:
        analysis = analyze_failures(memories)
    total = int(analysis.get("total_failures") or 0)
    if total == 0:
        return "기록된 실패 없음. 검증 기준으로 첫/다음 실험을 판단한다."
    patterns = [
        _clip(item, 90)
        for item in (analysis.get("patterns") or [])
        if _clip(item, 90)
    ][:3]
    lessons = [
        _clip(item, 110)
        for item in (analysis.get("lessons") or [])
        if _clip(item, 110)
    ][:2]
    parts = [
        f"총 {total}건, 고유 원인 {int(analysis.get('unique_signatures') or 0)}건, "
        f"반복 원인 {int(analysis.get('repeated_count') or 0)}건"
    ]
    if patterns:
        parts.append("패턴: " + " | ".join(patterns))
    if lessons:
        parts.append("교훈: " + " | ".join(lessons))
    return "; ".join(parts)


def _next_priority(
    analysis: Mapping[str, Any],
    champion: Mapping[str, Any] | None,
    experiments: Sequence[Mapping[str, Any]],
) -> str:
    lessons = [str(item) for item in (analysis.get("lessons") or []) if str(item).strip()]
    if lessons:
        return f"실패 교훈 1순위 반영: {_clip(lessons[0], 140)}"
    rejected = [
        item
        for item in experiments
        if isinstance(item, Mapping) and item.get("status") not in {"promoted"}
    ]
    if rejected:
        return "거절된 제안과 다른 피처/파라미터 축 하나만 바꿔 검증(walk-forward)으로 확인"
    if champion is None:
        return "기본 챔피언을 먼저 평가하고 검증 지표 기준선을 확보"
    return "현재 챔피언의 검증 지표를 기준으로 단일 축 개선을 제안하고 가드레일을 확인"


def build_easy_report(payload: Mapping[str, Any]) -> dict[str, Any]:
    """페이로드에서 결정론적 7항목 리포트와 마지막 질문을 만든다."""
    project = str(payload.get("project") or "unknown")
    run = payload.get("run") if isinstance(payload.get("run"), Mapping) else None
    champion = (
        payload.get("champion") if isinstance(payload.get("champion"), Mapping) else None
    )
    experiments = [
        item
        for item in (payload.get("experiments") or [])
        if isinstance(item, Mapping)
    ]
    memories = [
        item for item in (payload.get("memories") or []) if isinstance(item, Mapping)
    ]
    analysis_raw = payload.get("failure_analysis")
    analysis = (
        dict(analysis_raw)
        if isinstance(analysis_raw, Mapping) and analysis_raw
        else analyze_failures(memories)
    )

    if run is not None:
        run_text = (
            f"run #{run.get('id')} status={_clip(run.get('status') or '-', 30)} "
            f"stop_reason={_clip(run.get('stop_reason') or '-', 80)} "
            f"steps_done={_format_value(run.get('steps_done'))} "
            f"goal={_clip(run.get('goal') or '-', 100)}"
        )
    else:
        run_text = "실행 기록 없음"
    if champion is not None:
        champion_text = (
            f"experiment_id={champion.get('experiment_id')} "
            f"score={_format_value(champion.get('score'))} "
            f"metrics[{_format_metrics(champion.get('metrics'))}]"
        )
    else:
        champion_text = "챔피언 없음"
    count_text, latest_text = _experiment_summary(experiments)
    failure_text = _failure_summary(analysis, memories)
    memory_text = _memory_summary(memories)
    priority_text = _next_priority(analysis, champion, experiments)
    guard_text = (
        "잠금 구간 수치는 표시하지 않았고, 공개 지표는 검증/가드레일 기준만 사용한다. "
        "승격은 주 지표 개선과 가드레일에만 따르며 과적합·누수 제안은 버린다."
    )

    items = [
        f"1. 실행 현황: 프로젝트={project}, {run_text}",
        f"2. 현재 챔피언: {champion_text}",
        f"3. 최근 실험 흐름: {count_text}; 최근 {latest_text}",
        f"4. 실패 분석: {failure_text}",
        f"5. 장기 기억: {memory_text}",
        f"6. 다음 실험 우선순위: {priority_text}",
        f"7. 잠금 구간·가드레일 점검: {guard_text}",
    ]
    report = (
        "[Persistent Lab 쉬운 진단 리포트]\n"
        + "\n".join(items)
        + f"\n{REPORT_QUESTION}"
    )
    return {
        "project": project,
        "run_id": run.get("id") if run is not None else None,
        "items": items,
        "question": REPORT_QUESTION,
        "report": report,
    }


def render_easy_report(payload: Mapping[str, Any]) -> str:
    """결정론적 7항목 한국어 리포트 문자열을 반환한다."""
    return str(build_easy_report(payload)["report"])


__all__ = [
    "MASTER_PROMPT",
    "REPORT_QUESTION",
    "build_easy_report",
    "render_easy_report",
]
