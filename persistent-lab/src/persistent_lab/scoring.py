"""챔피언 승격 게이트.

후보는 유효해야 하고, 주 지표(primary)가 챔피언보다 `min_delta` 이상 좋아야 하며,
모든 가드레일 지표가 허용 회귀폭 이내여야 승격한다. 동점/퇴보는 승격하지 않는다.
"""

from __future__ import annotations

import math
from collections.abc import Mapping
from dataclasses import dataclass, field
from typing import Any, Literal

MetricMode = Literal["max", "min"]


@dataclass(frozen=True)
class Guardrail:
    metric: str
    max_regression: float
    mode: MetricMode = "max"


@dataclass(frozen=True)
class ScoringPolicy:
    primary_metric: str
    primary_mode: MetricMode = "max"
    min_delta: float = 0.0
    guardrails: tuple[Guardrail, ...] = ()

    def __post_init__(self) -> None:
        if self.min_delta < 0:
            raise ValueError("min_delta는 0 이상이어야 합니다")
        if self.primary_mode not in ("max", "min"):
            raise ValueError("primary_mode는 'max' 또는 'min'이어야 합니다")

    def score(self, metrics: Mapping[str, Any]) -> float:
        value = _finite(metrics.get(self.primary_metric))
        if value is None:
            return float("-inf")
        return value if self.primary_mode == "max" else -value


@dataclass
class PromotionDecision:
    promote: bool
    reason: str
    score: float = float("-inf")
    primary_improvement: float | None = None
    guardrails: list[dict[str, Any]] = field(default_factory=list)


def _finite(value: Any) -> float | None:
    if isinstance(value, bool) or value is None:
        return None
    try:
        number = float(value)
    except (TypeError, ValueError):
        return None
    return number if math.isfinite(number) else None


def improvement(candidate: float, champion: float, mode: MetricMode) -> float:
    return candidate - champion if mode == "max" else champion - candidate


def regression(candidate: float, champion: float, mode: MetricMode) -> float:
    return champion - candidate if mode == "max" else candidate - champion


def evaluate_promotion(
    candidate_metrics: Mapping[str, Any],
    champion_metrics: Mapping[str, Any] | None,
    policy: ScoringPolicy,
    *,
    valid: bool = True,
) -> PromotionDecision:
    if not valid:
        return PromotionDecision(promote=False, reason="후보가 유효성 검사를 통과하지 못했습니다")
    candidate_primary = _finite(candidate_metrics.get(policy.primary_metric))
    if candidate_primary is None:
        return PromotionDecision(
            promote=False,
            reason=f"주 지표 {policy.primary_metric} 값이 없거나 유한하지 않습니다",
        )
    score = candidate_primary if policy.primary_mode == "max" else -candidate_primary
    if not champion_metrics:
        return PromotionDecision(
            promote=True,
            reason=f"초기 챔피언 등록 ({policy.primary_metric}={candidate_primary:.6g})",
            score=score,
        )
    champion_primary = _finite(champion_metrics.get(policy.primary_metric))
    if champion_primary is None:
        return PromotionDecision(
            promote=True,
            reason=f"챔피언 주 지표 누락 → 교체 ({policy.primary_metric}={candidate_primary:.6g})",
            score=score,
        )

    gain = improvement(candidate_primary, champion_primary, policy.primary_mode)
    required = max(float(policy.min_delta), 0.0)
    if gain <= 0 or gain + 1e-12 < required:
        return PromotionDecision(
            promote=False,
            reason=(
                f"주 지표 {policy.primary_metric} 개선 {gain:+.6g}이 "
                f"필요 기준 {required:.6g} 미만/동점"
            ),
            score=score,
            primary_improvement=gain,
        )

    reports: list[dict[str, Any]] = []
    for guard in policy.guardrails:
        cand_value = _finite(candidate_metrics.get(guard.metric))
        champ_value = _finite(champion_metrics.get(guard.metric))
        if champ_value is None:
            continue
        if cand_value is None:
            return PromotionDecision(
                promote=False,
                reason=f"가드레일 지표 {guard.metric} 값이 후보에 없습니다",
                score=score,
                primary_improvement=gain,
                guardrails=reports,
            )
        reg = regression(cand_value, champ_value, guard.mode)
        passed = reg <= guard.max_regression + 1e-12
        reports.append(
            {
                "metric": guard.metric,
                "candidate": cand_value,
                "champion": champ_value,
                "regression": round(reg, 6),
                "max_regression": guard.max_regression,
                "passed": passed,
            }
        )
        if not passed:
            return PromotionDecision(
                promote=False,
                reason=(
                    f"가드레일 {guard.metric} 악화 {reg:.6g} > 허용 {guard.max_regression:.6g}"
                ),
                score=score,
                primary_improvement=gain,
                guardrails=reports,
            )

    return PromotionDecision(
        promote=True,
        reason=f"주 지표 {policy.primary_metric} 개선 {gain:+.6g} + 가드레일 통과",
        score=score,
        primary_improvement=gain,
        guardrails=reports,
    )
