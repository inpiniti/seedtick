"""닉네임별 통계에 쓰는 순수 집계 함수.

DB/네트워크/시간에 의존하지 않으므로 서비스와 테스트에서 그대로 호출한다.
프론트 analytics.ts의 처분 효과 태그 규칙과 같은 기준을 쓴다.
"""
from __future__ import annotations

import math
from collections.abc import Iterable


def archetype_of(
    win_trades: int,
    loss_trades: int,
    sum_win_hold_days: float,
    sum_loss_hold_days: float,
) -> str:
    """익절·손절 보유일 비율로 6종 매매 성향 태그를 정한다."""
    if win_trades + loss_trades == 0:
        return "#신중한_관망가"
    if win_trades == 0:
        return "#버티기_수행자"
    if loss_trades == 0:
        return "#무패_스나이퍼"
    avg_win = sum_win_hold_days / win_trades
    avg_loss = sum_loss_hold_days / loss_trades
    ratio = avg_loss / max(avg_win, 0.5)
    if ratio >= 1.5:
        return "#손실_존버주의"
    if ratio <= 0.7:
        return "#칼손절_추세추종"
    return "#밸런스_트레이더"


def payoff_ratio(
    win_trades: int,
    loss_trades: int,
    sum_win_pct: float,
    sum_loss_pct: float,
) -> float | None:
    """평균 익절률 / 평균 손절률(절댓값). 손절이 없으면 None."""
    if win_trades <= 0 or loss_trades <= 0:
        return None
    avg_win = sum_win_pct / win_trades
    avg_loss = abs(sum_loss_pct) / loss_trades
    if avg_loss == 0:
        return None
    return round(avg_win / avg_loss, 2)


def percentile_of(values: Iterable[float], target: float) -> int:
    """target보다 작거나 같은 값의 비율(상위 N%가 아니라 하위 누적 백분율).

    호출부에서 100 - percentile_of(...)로 '상위 N%'를 만든다.
    """
    items = [float(value) for value in values if math.isfinite(value)]
    if not items:
        return 0
    return round(sum(1 for value in items if value <= target) / len(items) * 100)
