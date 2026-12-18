"""조건부 ReValue LMSR 감사 (ReValue 논문 근거).

평소에는 실행하지 않는다(0비용). 의견 분열이 크거나 소수파가 강하게 반대할 때만
이름·신뢰도를 가린 익명 요약본으로 이종 모델 패밀리들을 감사한다:
1라운드 블라인드 투표 → 의견이 갈리면 LMSR 가격만 공개한 2라운드 재투표.
최종 판정은 LMSR 가격 argmax이며, 이 모듈은 집계 수학만 소유한다 (LLM 호출은 주입식 콜러블).
"""
from __future__ import annotations

import math
from collections.abc import Callable, Mapping, Sequence

from app.domains.report.models import PersonaSummaryBlock

OUTCOMES = ("매수", "보유", "관망", "매도")

_DIRECTION_MAP = {
    "buy": "매수",
    "hold": "보유",
    "watch": "관망",
    "sell": "매도",
    "매수": "매수",
    "보유": "보유",
    "관망": "관망",
    "매도": "매도",
    "미응답": "관망",
}


def lmsr_prices(counts: Mapping[str, float], liquidity: float) -> dict[str, float]:
    """LMSR 가격 = softmax(q / b). outcomes 밖 키는 무시한다."""
    b = max(float(liquidity), 1e-6)
    qs = {outcome: float(counts.get(outcome, 0.0)) for outcome in OUTCOMES}
    peak = max(qs.values())
    exps = {outcome: math.exp((q - peak) / b) for outcome, q in qs.items()}
    total = sum(exps.values()) or 1.0
    return {outcome: value / total for outcome, value in exps.items()}


def needs_revalue_audit(consensus, summaries: Sequence[PersonaSummaryBlock]) -> dict:
    """감사 발동 조건: 분산 과다(IQR>50%) 또는 강한 매도 소수파 2인 이상."""
    from app.domains.report.decision_engine import HIGH_DISPERSION_ALERT_PCT

    reasons: list[str] = []
    dispersion = getattr(consensus, "dispersion_pct", None)
    if dispersion is not None and dispersion > HIGH_DISPERSION_ALERT_PCT:
        reasons.append(f"적정가 분산 {dispersion:.1f}% > 기준 {HIGH_DISPERSION_ALERT_PCT:.0f}%")
    strong_sells = [
        s.persona
        for s in summaries
        if s.verdict == "매도" and (s.confidence or 0) >= 7
    ]
    if len(strong_sells) >= 2:
        reasons.append(f"강한 매도 소수파 {len(strong_sells)}인 ({', '.join(strong_sells)})")
    return {"needed": bool(reasons), "reasons": reasons}


def anonymize_summaries(summaries: Sequence[PersonaSummaryBlock]) -> list[dict]:
    """이름·신뢰도·모델명을 제거한 익명 전문가 목록 (ReValue 블라인드 라운드 입력)."""
    from app.domains.report.decision_engine import GURU_STYLE_BUCKETS

    bucket_of: dict[str, str] = {}
    for bucket, personas in GURU_STYLE_BUCKETS.items():
        for persona in personas:
            bucket_of[persona] = bucket
    anonymized: list[dict] = []
    for index, summary in enumerate(summaries):
        anonymized.append(
            {
                "expert": f"전문가 {chr(ord('A') + index)}",
                "verdict": summary.verdict,
                "style_bucket": bucket_of.get(summary.persona, "기타"),
                "core_arguments": list(summary.core_arguments or [])[:3],
            }
        )
    return anonymized


def _normalize_vote(raw: str) -> str:
    return _DIRECTION_MAP.get(str(raw).strip().lower(), "관망")


def run_lmsr_audit(
    anonymized: Sequence[dict],
    family_voters: Mapping[str, Callable[[dict], str]],
    *,
    liquidity: float | None = None,
) -> dict:
    """2라운드 LMSR 감사를 실행한다. family_voters: {family: callable(payload)->verdict}."""
    if not family_voters:
        return {"early_stopped": False, "consensus": "관망", "round1_votes": {}, "final_prices": {}}
    b = float(liquidity) if liquidity else max(1.0, len(family_voters) / 2.0)

    round1: dict[str, str] = {}
    for family, voter in family_voters.items():
        round1[family] = _normalize_vote(voter({"experts": list(anonymized)}))
    counts1: dict[str, float] = {}
    for vote in round1.values():
        counts1[vote] = counts1.get(vote, 0.0) + 1.0
    prices1 = lmsr_prices(counts1, b)

    if len(set(round1.values())) <= 1:
        return {
            "early_stopped": True,
            "consensus": next(iter(round1.values())),
            "round1_votes": round1,
            "round1_prices": prices1,
            "final_prices": prices1,
        }

    round2: dict[str, str] = {}
    for family, voter in family_voters.items():
        revised = voter({"experts": list(anonymized), "lmsr_prices": prices1})
        round2[family] = _normalize_vote(revised)
    counts2: dict[str, float] = dict(counts1)
    for vote in round2.values():
        counts2[vote] = counts2.get(vote, 0.0) + 1.0
    final_prices = lmsr_prices(counts2, b)
    top = max(final_prices.values())
    leaders = [outcome for outcome, price in final_prices.items() if price == top]
    consensus = leaders[0] if len(leaders) == 1 else "관망"
    return {
        "early_stopped": False,
        "consensus": consensus,
        "round1_votes": round1,
        "round1_prices": prices1,
        "round2_votes": round2,
        "final_prices": final_prices,
    }
