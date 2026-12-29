"""Deterministic aggregation of the report panel's structured outputs.

The language model supplies evidence, persona votes, and valuation ranges. This
module applies one fixed policy to those outputs; it never asks a final model
call to invent a new verdict or fair value.
"""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass, field
from math import ceil, isfinite
from statistics import median

from app.config.constants import (
    GURU_REPORT_PERSONA_KEYS,
    GURU_REPORT_ROSTER,
    VERDICT_SCORE_MAP,
)
from app.domains.report.models import PersonaSummaryBlock, StockDataPack

EXPECTED_PERSONA_COUNT = len(GURU_REPORT_ROSTER)
MIN_VALID_PERSONAS = ceil(EXPECTED_PERSONA_COUNT * 0.85)
MIN_PRICE_ESTIMATES = ceil(EXPECTED_PERSONA_COUNT * 0.60)
VERDICT_SUPERMAJORITY = 0.60
HIGH_DISPERSION_ALERT_PCT = 50.0

GURU_STYLE_BUCKETS: dict[str, list[str]] = {
    "가치/안전마진": ["벤저민-그레이엄", "세스-클라먼", "모니시-파브라이", "워런-버핏", "찰리-멍거", "존-템플턴"],
    "성장/GARP": ["피터-린치", "필립-피셔"],
    "퀀트/자본수익률": ["조엘-그린블라트"],
    "포렌식/회계검증": ["마이클-버리"],
    "DCF/가치평가": ["애스워스-다모다란"],
    "매크로/유동성": ["앙드레-코스톨라니"],
    "모멘텀/추세추종": ["잭-슈웨거"],
}


@dataclass(frozen=True)
class ReportConsensus:
    verdict: str
    score: int
    vote_counts: dict[str, int]
    valid_vote_count: int
    vote_summary: str
    fair_value: float | None
    band_low: float | None
    band_high: float | None
    safety_entry: float | None
    target_sell: float | None
    price_estimate_count: int
    dispersion_pct: float | None
    review_flags: list[str]
    # 연속 점수 및 통계
    mean_score: float | None = None          # 0.0(만장일치매수) ~ 3.0(만장일치매도)
    score_std: float | None = None           # 점수 표준편차 (의견 분열도)
    net_buy_ratio: float | None = None       # (매수 - 매도) / 유효표수 (-1.0 ~ +1.0)
    style_breakdown: dict[str, dict[str, int]] | None = None  # 스타일 버킷별 표결
    data_gap_watch_count: int = 0            # 데이터 부족으로 관망한 페르소나 수
    # DeepTRACE 인용 검증 / 스타일 직교 합의 / ReValue 감사 권고 (기본값은 기존 동작 유지)
    citation_verified_count: int = 0
    citation_mismatch_count: int = 0
    deeptrace_flags: list[str] = field(default_factory=list)
    style_sign_agree: bool | None = None     # 스타일 버킷 간 방향(매수-매도) 직교 일치 여부
    revalue_audit_recommended: bool = False
    revalue_reasons: list[str] = field(default_factory=list)


def _quantile(values: Sequence[float], probability: float) -> float:
    """Linearly interpolated quantile, independent of NumPy/Pandas versions."""
    ordered = sorted(values)
    if not ordered:
        raise ValueError("quantile requires at least one value")
    if len(ordered) == 1:
        return ordered[0]

    position = (len(ordered) - 1) * probability
    lower_index = int(position)
    upper_index = min(lower_index + 1, len(ordered) - 1)
    fraction = position - lower_index
    return ordered[lower_index] + (ordered[upper_index] - ordered[lower_index]) * fraction


def aggregate_report_consensus(
    summaries: Sequence[PersonaSummaryBlock],
    datapack: StockDataPack | None = None,
) -> ReportConsensus:
    """Apply deterministic vote and valuation rules to every report run.

    Verdicts require an 85% complete panel and a 60% supermajority. If the panel
    does not meet that bar, the result is WATCH. Fair value is the median of the
    persona range midpoints; its displayed band is the central 50% (Q1–Q3).
    Dispersion is measured by the robust relative IQR ((Q3 - Q1) / median),
    protecting consensus values from single extreme outliers.
    """
    by_persona: dict[str, PersonaSummaryBlock] = {}
    duplicate_personas: set[str] = set()
    active_keys = set(GURU_REPORT_PERSONA_KEYS)
    for summary in summaries:
        if summary.persona not in active_keys:
            continue
        if summary.persona in by_persona:
            duplicate_personas.add(summary.persona)
            continue
        by_persona[summary.persona] = summary

    # Duplicate records make that persona ambiguous; do not arbitrarily pick
    # whichever response happened to arrive first.
    for persona in duplicate_personas:
        by_persona.pop(persona, None)

    usable = [
        by_persona[key]
        for key in GURU_REPORT_PERSONA_KEYS
        if key in by_persona and by_persona[key].parse_mode != "fallback"
    ]
    vote_counts = {verdict: 0 for verdict in VERDICT_SCORE_MAP}
    for summary in usable:
        if summary.verdict in vote_counts:
            vote_counts[summary.verdict] += 1

    valid_vote_count = sum(vote_counts.values())
    top_count = max(vote_counts.values(), default=0)
    top_verdicts = [v for v, count in vote_counts.items() if count == top_count and count > 0]
    required_votes = ceil(valid_vote_count * VERDICT_SUPERMAJORITY)

    if valid_vote_count < MIN_VALID_PERSONAS or len(top_verdicts) != 1 or top_count < required_votes:
        verdict = "관망"
    else:
        verdict = top_verdicts[0]

    vote_summary = (
        f"매수 {vote_counts['매수']} · 보유 {vote_counts['보유']} · "
        f"관망 {vote_counts['관망']} · 매도 {vote_counts['매도']}"
    )
    if valid_vote_count != EXPECTED_PERSONA_COUNT:
        vote_summary += f" · 유효 의견 {valid_vote_count}/{EXPECTED_PERSONA_COUNT}"

    scores = [VERDICT_SCORE_MAP[s.verdict] for s in usable if s.verdict in VERDICT_SCORE_MAP]
    mean_score = (sum(scores) / len(scores)) if scores else None
    score_std = (
        (sum((x - mean_score) ** 2 for x in scores) / len(scores)) ** 0.5
        if scores and mean_score is not None
        else None
    )
    net_buy_ratio = (
        (vote_counts["매수"] - vote_counts["매도"]) / valid_vote_count
        if valid_vote_count > 0
        else 0.0
    )

    # 스타일 버킷별 소계 (가치 vs 성장 vs 퀀트 등)
    style_breakdown: dict[str, dict[str, int]] = {}
    for bucket_name, p_keys in GURU_STYLE_BUCKETS.items():
        b_counts = {v: 0 for v in VERDICT_SCORE_MAP}
        for s in usable:
            if s.persona in p_keys and s.verdict in b_counts:
                b_counts[s.verdict] += 1
        style_breakdown[bucket_name] = b_counts

    # 데이터 부족으로 관망한 페르소나 수 추적
    data_gap_watch_count = sum(
        1 for s in usable if s.verdict == "관망" and bool(getattr(s, "data_gaps", None))
    )

    review_flags: list[str] = []
    if data_gap_watch_count > 0:
        review_flags.append(
            f"데이터 지표 부족으로 인한 조건부 관망: {data_gap_watch_count}인"
        )
    if valid_vote_count < EXPECTED_PERSONA_COUNT:
        review_flags.append(
            f"유효 페르소나 {valid_vote_count}/{EXPECTED_PERSONA_COUNT}; "
            "패널 완전성 기준 미달 시 종합 의견은 관망 처리"
        )
    if duplicate_personas:
        review_flags.append(
            "중복 페르소나 응답 제외: " + ", ".join(sorted(duplicate_personas))
        )

    intervals: list[tuple[float, float, float]] = []
    buy_below_candidates: list[float] = []
    sell_above_candidates: list[float] = []

    for summary in usable:
        low = summary.target_price_low
        high = summary.target_price_high
        fv = summary.fair_value
        bb = summary.buy_below
        sa = summary.sell_above

        if bb is not None and isfinite(bb) and bb > 0:
            buy_below_candidates.append(float(bb))
        elif low is not None and isfinite(low) and low > 0:
            buy_below_candidates.append(float(low))

        if sa is not None and isfinite(sa) and sa > 0:
            sell_above_candidates.append(float(sa))
        elif high is not None and isfinite(high) and high > 0:
            sell_above_candidates.append(float(high))

        if (
            low is not None
            and high is not None
            and isfinite(low)
            and isfinite(high)
            and low > 0
            and high > 0
        ):
            lower, upper = sorted((float(low), float(high)))
            midpoint = float(fv) if (fv is not None and isfinite(fv) and fv > 0) else (lower + upper) / 2.0
            intervals.append((lower, upper, midpoint))
        elif fv is not None and isfinite(fv) and fv > 0:
            lower = float(bb) if (bb is not None and isfinite(bb) and bb > 0) else float(fv)
            upper = float(sa) if (sa is not None and isfinite(sa) and sa > 0) else float(fv)
            intervals.append((min(lower, upper), max(lower, upper), float(fv)))

    fair_value: float | None = None
    band_low: float | None = None
    band_high: float | None = None
    safety_entry: float | None = None
    target_sell: float | None = None
    dispersion_pct: float | None = None

    if len(intervals) < MIN_PRICE_ESTIMATES:
        review_flags.append(
            f"유효 적정가 구간 {len(intervals)}/{EXPECTED_PERSONA_COUNT}; "
            f"단일 적정가는 {MIN_PRICE_ESTIMATES}개 이상 필요"
        )
    else:
        midpoints = [interval[2] for interval in intervals]
        median_value = float(median(midpoints))
        band_low = _quantile(midpoints, 0.25)
        band_high = _quantile(midpoints, 0.75)
        dispersion_pct = ((band_high - band_low) / median_value) * 100.0

        if len(intervals) < EXPECTED_PERSONA_COUNT:
            review_flags.append(
                f"적정가 추정에 사용한 페르소나 {len(intervals)}/{EXPECTED_PERSONA_COUNT}"
            )

        if dispersion_pct > HIGH_DISPERSION_ALERT_PCT:
            review_flags.append(
                f"개별 적정가 중앙 50% 분산이 {dispersion_pct:.1f}%로 "
                f"기준 {HIGH_DISPERSION_ALERT_PCT:.0f}% 초과 (의견 편차 큼)"
            )

        if valid_vote_count < MIN_VALID_PERSONAS:
            review_flags.append("분석 응답 누락으로 단일 적정가 신뢰도 주의")

        fair_value = median_value
        safety_pool = buy_below_candidates if len(buy_below_candidates) >= MIN_PRICE_ESTIMATES else [interval[0] for interval in intervals]
        target_pool = sell_above_candidates if len(sell_above_candidates) >= MIN_PRICE_ESTIMATES else [interval[1] for interval in intervals]

        safety_candidate = float(median(safety_pool))
        target_candidate = float(median(target_pool))
        if safety_candidate <= fair_value:
            safety_entry = safety_candidate
        else:
            safety_entry = min(safety_candidate, band_low)
            review_flags.append("안전마진 가격 후보가 적정가보다 높아 밴드 하단(Q1)으로 보정")

        if target_candidate >= fair_value:
            target_sell = target_candidate
        else:
            target_sell = max(target_candidate, band_high)
            review_flags.append("목표 매도가 후보가 적정가보다 낮아 밴드 상단(Q3)으로 보정")

    # 스타일 직교 합의: 버킷별 (매수-매도) 순방향 부호가 모두 같을 때만 True.
    bucket_signs: set[int] = set()
    for b_counts in style_breakdown.values():
        net = b_counts.get("매수", 0) - b_counts.get("매도", 0)
        if net > 0:
            bucket_signs.add(1)
        elif net < 0:
            bucket_signs.add(-1)
    style_sign_agree: bool | None = (len(bucket_signs) == 1) if bucket_signs else None

    # DeepTRACE: 구조화 인용(key_metrics_used)을 DataPack 원값과 코드로 대조 (집계 규칙은 불변).
    citation_verified_count = 0
    citation_mismatch_count = 0
    deeptrace_flags: list[str] = []
    if datapack is not None:
        from app.domains.report.deeptrace import citation_summary, verify_citations

        verdicts = verify_citations(usable, datapack)
        counts = citation_summary(verdicts)
        citation_verified_count = counts["verified"]
        citation_mismatch_count = counts["mismatch"]
        for verdict_row in verdicts:
            if verdict_row["status"] == "mismatch":
                deeptrace_flags.append(
                    f"인용 불일치: {verdict_row['persona']} {verdict_row['metric']}"
                    f"={verdict_row['cited']} (원본 {verdict_row['datapack_value']})"
                )
        if deeptrace_flags:
            review_flags.append(
                f"DeepTRACE 수치 인용 불일치 {len(deeptrace_flags)}건 — 근거로 쓰지 않도록 검토 필요"
            )

    # ReValue 조건부 감사 권고: 분산 과다 또는 강한 매도 소수파 2인 이상일 때만 (평소는 0비용).
    from types import SimpleNamespace

    from app.domains.report.revalue import needs_revalue_audit

    audit_need = needs_revalue_audit(
        SimpleNamespace(dispersion_pct=dispersion_pct), usable
    )
    revalue_audit_recommended = bool(audit_need["needed"])
    revalue_reasons = list(audit_need["reasons"])
    if revalue_audit_recommended:
        review_flags.append("ReValue 조건부 감사 권고: " + "; ".join(revalue_reasons))

    return ReportConsensus(
        verdict=verdict,
        score=VERDICT_SCORE_MAP[verdict],
        vote_counts=vote_counts,
        valid_vote_count=valid_vote_count,
        vote_summary=vote_summary,
        fair_value=fair_value,
        band_low=band_low,
        band_high=band_high,
        safety_entry=safety_entry,
        target_sell=target_sell,
        price_estimate_count=len(intervals),
        dispersion_pct=dispersion_pct,
        review_flags=review_flags,
        mean_score=round(mean_score, 2) if mean_score is not None else None,
        score_std=round(score_std, 2) if score_std is not None else None,
        net_buy_ratio=round(net_buy_ratio, 2) if net_buy_ratio is not None else None,
        style_breakdown=style_breakdown,
        data_gap_watch_count=data_gap_watch_count,
        citation_verified_count=citation_verified_count,
        citation_mismatch_count=citation_mismatch_count,
        deeptrace_flags=deeptrace_flags,
        style_sign_agree=style_sign_agree,
        revalue_audit_recommended=revalue_audit_recommended,
        revalue_reasons=revalue_reasons,
    )
