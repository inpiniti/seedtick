"""해답 평가 순수 함수.

매도/패스 이후의 봉만으로 손익·최고/최저·한 줄 평가를 계산한다.
테스트에서 시간·네트워크 없이 호출할 수 있도록 모든 입력을 인자로 받는다.
"""
from __future__ import annotations

from app.domains.timing.models import DecisionResult, TimingBar


def return_pct(value: float, reference: float) -> float:
    if reference == 0:
        return 0.0
    return round((value - reference) / reference * 100, 2)


def build_result(
    *,
    action: str,
    entry_price: float | None,
    exit_price: float,
    future_bars: list[TimingBar],
    capital_krw: int,
    bet_krw: int | None = None,
    entry_time: int | None = None,
    exit_time: int = 0,
    holding_bars: int = 0,
    auto_closed: bool = False,
    slippage_pct: float = 0.0,
    game_days: int = 0,
    instant: bool = False,
) -> DecisionResult:
    """해답 계산. PASS는 entry_price가 None이고 exit_price가 결정 시점 가격이다.

    slippage_pct는 매수·매도 체결가에 각각 적용한다 (매수 +, 매도 -).
    이후 최고/최저는 가격 자체의 움직임을 보여주므로 슬리피지를 적용하지 않는다.
    instant는 최근 시점이라 플레이 없이 바로 청산된 라운드를 뜻한다.
    """
    is_sell = action in ("SELL", "AUTO_SELL")
    best_price = max((bar.high for bar in future_bars), default=exit_price)
    worst_price = min((bar.low for bar in future_bars), default=exit_price)
    reference = entry_price if is_sell and entry_price else exit_price
    has_entry = is_sell and entry_price is not None

    entry_fill = (
        round(entry_price * (1 + slippage_pct / 100), 2)
        if has_entry and entry_price is not None
        else None
    )
    exit_fill = round(exit_price * (1 - slippage_pct / 100), 2) if is_sell else None

    best_return = return_pct(best_price, reference)
    worst_return = return_pct(worst_price, reference)
    pnl_pct = (
        return_pct(exit_fill, entry_fill)
        if entry_fill is not None and exit_fill is not None
        else 0.0
    )
    # 마틴게일 배팅금이 있으면 손익은 전체 자본이 아니라 그 배팅금 기준으로 계산한다.
    stake_krw = capital_krw if bet_krw is None else bet_krw
    pnl_krw = round(stake_krw * pnl_pct / 100)
    future_days = len({bar.label[:10] for bar in future_bars})

    if is_sell:
        verdict, tone = _sell_verdict(pnl_pct, best_return, worst_return, best_price, exit_price)
    else:
        verdict, tone = _pass_verdict(best_return, worst_return)

    if auto_closed:
        reason = (
            "최근 시점이라 바로 자동 매도했어요."
            if instant
            else "시간이 다 돼 자동으로 정리했어요."
        )
        verdict = f"{verdict} ({reason})"

    return DecisionResult(
        action=action,  # type: ignore[arg-type]
        entry_price=entry_price,
        entry_time=entry_time,
        exit_price=round(exit_price, 2),
        entry_fill_price=entry_fill,
        exit_fill_price=exit_fill,
        exit_time=exit_time,
        pnl_pct=pnl_pct,
        pnl_krw=pnl_krw,
        bet_krw=stake_krw,
        holding_bars=holding_bars,
        best_price=round(best_price, 2),
        worst_price=round(worst_price, 2),
        best_return_pct=best_return,
        worst_return_pct=worst_return,
        future_days=future_days,
        game_days=game_days,
        verdict=verdict,
        tone=tone,
        auto_closed=auto_closed,
        instant=instant,
        future_bars=future_bars,
    )


def _sell_verdict(
    pnl_pct: float,
    best_return: float,
    worst_return: float,
    best_price: float,
    exit_price: float,
) -> tuple[str, str]:
    if pnl_pct > 0 and best_price > 0 and exit_price >= best_price * 0.97:
        return ("거의 고점에서 잘 매도했어요.", "good")
    if pnl_pct > 0 and best_return > pnl_pct + 1.0:
        return (f"수익은 냈지만 좀 더 들고 있을걸요. 최고 +{best_return:.1f}%까지 갔었어요.", "miss")
    if pnl_pct <= 0 and worst_return < pnl_pct - 1.0:
        return (f"손절 잘했네요. 이후 {worst_return:.1f}% 더 빠졌어요.", "good")
    if pnl_pct <= 0 and best_return > 1.0:
        return (f"아쉬운 손절이었어요. 이후 +{best_return:.1f}% 반등했어요.", "miss")
    if pnl_pct > 0:
        return (f"작은 수익이지만 잘 챙겼어요. 이후 최고 +{best_return:.1f}%.", "ok")
    return (f"나쁘지 않은 타이밍이었어요. 이후 최저 {worst_return:.1f}%.", "ok")


def _pass_verdict(best_return: float, worst_return: float) -> tuple[str, str]:
    if best_return >= 1.5:
        return (f"살껄... 이후 +{best_return:.1f}% 올랐어요.", "miss")
    if worst_return <= -1.5:
        return (f"패스 잘했네요. 이후 {worst_return:.1f}% 빠졌어요.", "good")
    return ("크게 달라지진 않았어요. 다음 기회를 노려봐요.", "ok")
