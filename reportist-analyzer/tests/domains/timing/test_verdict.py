"""해답 평가 순수 함수 테스트."""
from app.domains.timing.models import TimingBar
from app.domains.timing.verdict import build_result, return_pct


def make_bars(prices: list[tuple[float, float, float]]) -> list[TimingBar]:
    """(open, high, low) 리스트를 봉으로 변환."""
    return [
        TimingBar(
            time=i,
            label=f"12-{i + 1:02d} 09:35",
            open=price[0],
            high=price[1],
            low=price[2],
            close=price[0],
            volume=100,
        )
        for i, price in enumerate(prices)
    ]


def test_return_pct():
    assert return_pct(110, 100) == 10.0
    assert return_pct(90, 100) == -10.0
    assert return_pct(100, 0) == 0.0


def test_pass_missed_rally():
    result = build_result(
        action="PASS",
        entry_price=None,
        exit_price=100.0,
        future_bars=make_bars([(101, 104, 99), (103, 106, 102)]),
        capital_krw=10_000_000,
    )
    assert result.tone == "miss"
    assert "살껄" in result.verdict
    assert result.best_return_pct == 6.0
    assert result.pnl_krw == 0


def test_pass_avoided_drop():
    result = build_result(
        action="PASS",
        entry_price=None,
        exit_price=100.0,
        future_bars=make_bars([(99, 101, 95), (96, 97, 92)]),
        capital_krw=10_000_000,
    )
    assert result.tone == "good"
    assert "패스 잘했네요" in result.verdict
    assert result.worst_return_pct == -8.0


def test_sell_held_too_short():
    result = build_result(
        action="SELL",
        entry_price=100.0,
        exit_price=102.0,
        future_bars=make_bars([(103, 108, 101), (107, 112, 105)]),
        capital_krw=10_000_000,
        holding_bars=12,
    )
    assert result.pnl_pct == 2.0
    assert result.pnl_krw == 200_000
    assert result.tone == "miss"
    assert "좀 더 들고 있을걀요" in result.verdict


def test_sell_good_stop_loss():
    result = build_result(
        action="SELL",
        entry_price=100.0,
        exit_price=97.0,
        future_bars=make_bars([(96, 97, 92), (93, 94, 89)]),
        capital_krw=10_000_000,
    )
    assert result.pnl_pct == -3.0
    assert result.pnl_krw == -300_000
    assert result.tone == "good"
    assert "손절 잘했네요" in result.verdict


def test_slippage_applies_to_entry_and_exit_only():
    result = build_result(
        action="SELL",
        entry_price=100.0,
        exit_price=102.0,
        future_bars=make_bars([(103, 108, 101), (107, 112, 105)]),
        capital_krw=10_000_000,
        slippage_pct=0.5,
    )
    assert result.entry_fill_price == 100.5
    assert result.exit_fill_price == 101.49
    assert result.pnl_pct == 0.99
    assert result.pnl_krw == 99_000
    # 이후 최고/최저는 슬리피지 없이 가격 자체의 움직임을 보여준다.
    assert result.best_return_pct == 12.0


def test_slippage_does_not_apply_to_pass():
    result = build_result(
        action="PASS",
        entry_price=None,
        exit_price=100.0,
        future_bars=make_bars([(101, 104, 99)]),
        capital_krw=10_000_000,
        slippage_pct=0.5,
    )
    assert result.entry_fill_price is None
    assert result.exit_fill_price is None
    assert result.pnl_pct == 0.0
    assert result.pnl_krw == 0


def test_auto_closed_note():
    result = build_result(
        action="AUTO_SELL",
        entry_price=100.0,
        exit_price=101.0,
        future_bars=make_bars([(101, 102, 100)]),
        capital_krw=10_000_000,
        auto_closed=True,
    )
    assert result.auto_closed
    assert "자동으로 정리" in result.verdict


def test_instant_auto_close_note():
    result = build_result(
        action="AUTO_SELL",
        entry_price=100.0,
        exit_price=101.0,
        future_bars=[],
        capital_krw=10_000_000,
        auto_closed=True,
        instant=True,
    )
    assert result.auto_closed
    assert result.instant
    assert "최근 시점이라 바로 자동 매도" in result.verdict
    assert "시간이 다 돼" not in result.verdict
