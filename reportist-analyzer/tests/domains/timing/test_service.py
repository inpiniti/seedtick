"""타이밍 라운드 서비스 테스트: 서버 시계·상태 전이·미래 비공개."""
import random
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

import pytest

from app.domains.timing.errors import RoundAlreadyEndedError, RoundStateError
from app.domains.timing.service import TimingService
from app.domains.timing.session import PLAY_TIME_BASE, first_52w_index, week52_range

ET = ZoneInfo("America/New_York")
BARS_COUNT = 600
SESSION_BARS = 78


def make_raw(count: int, start: datetime, step_seconds: int, session_break: int = 0) -> dict:
    timestamps = []
    current = start
    for index in range(count):
        timestamps.append(int(current.timestamp()))
        current += timedelta(seconds=step_seconds)
        if session_break and (index + 1) % session_break == 0:
            current = datetime(current.year, current.month, current.day + 1, 9, 30, tzinfo=ET)
    closes = [100.0 + index * 0.1 for index in range(count)]
    return {
        "chart": {
            "result": [
                {
                    "meta": {"exchangeTimezoneName": "America/New_York"},
                    "timestamp": timestamps,
                    "indicators": {
                        "quote": [
                            {
                                "open": closes,
                                "high": [close + 0.5 for close in closes],
                                "low": [close - 0.5 for close in closes],
                                "close": closes,
                                "volume": [1000] * count,
                            }
                        ]
                    },
                }
            ]
        }
    }


@pytest.fixture
def service(monkeypatch):
    raw_5m = make_raw(BARS_COUNT, datetime(2026, 11, 2, 9, 30, tzinfo=ET), 300, SESSION_BARS)
    raw_1d = make_raw(90, datetime(2026, 8, 3, 9, 30, tzinfo=ET), 86_400)

    async def fake_fetch(self, symbol, range_period, interval):
        return raw_5m if interval == "5m" else raw_1d

    monkeypatch.setattr(TimingService, "_fetch_raw", fake_fetch)

    async def fake_pick(market="ANY", rng=None):
        return ("AAPL", "Apple Inc.", "US")

    monkeypatch.setattr("app.domains.timing.service.pick_symbol", fake_pick)
    return TimingService()


@pytest.mark.asyncio
async def test_create_round_only_exposes_past(service):
    created = await service.create_round(market="US", rng=random.Random(7))
    state = service._rounds[created.round_id]

    assert len(created.context_bars) == 241
    assert created.decision_price == state.bars[state.decision_idx].close
    assert not hasattr(created, "future_bars")
    assert not hasattr(created, "symbol")
    assert not hasattr(created, "name")
    assert not hasattr(created, "market")
    assert not hasattr(created, "decision_time")
    assert created.context_bars[-1].label == "지금"
    assert created.context_bars[-1].time == PLAY_TIME_BASE + state.decision_idx
    # 앞 120봉은 120일선 계산용, 뒤 120봉이 실제 판단 구간이다.
    assert created.context_bars[0].label == "T-240"
    assert created.context_bars[120].label == "T-120"
    assert created.daily_bars[-1].label == "D0"
    assert all(not bar.label.startswith("D+") for bar in created.daily_bars)
    assert state.end_idx - state.decision_idx > 150


@pytest.mark.asyncio
async def test_buy_then_sell_reveals_future(service):
    created = await service.create_round(market="US", rng=random.Random(7))
    state = service._rounds[created.round_id]
    rid = created.round_id
    base = state.created_at

    viewed = await service.view(rid, now=base + 2)
    assert len(viewed.new_bars) == 2
    assert viewed.new_bars[0].label == "T+1"
    assert viewed.new_bars[0].time == PLAY_TIME_BASE + state.decision_idx + 1
    assert viewed.current_time == "T+2"
    assert viewed.result is None
    assert viewed.status == "playing"

    with pytest.raises(RoundStateError):
        await service.decide(rid, "SELL", now=base + 3)

    bought = await service.decide(rid, "BUY", now=base + 3)
    assert bought.status == "long"
    assert state.entry_price == round(state.bars[state.decision_idx + 3].close, 2)

    sold = await service.decide(rid, "SELL", now=base + 10)
    assert sold.status == "revealed"
    assert sold.result is not None
    assert sold.result.action == "SELL"
    assert sold.result.entry_time == state.bars[state.decision_idx + 3].time
    assert sold.result.exit_time == state.bars[state.decision_idx + 10].time
    assert sold.result.future_bars
    assert len(sold.result.future_bars) == state.end_idx - (state.decision_idx + 10)
    # 시작 3봉 관망 + 7봉 보유 = 실제 플레이한 11일만 누적한다.
    assert sold.result.game_days == 11
    assert sold.remaining_bars == 0
    assert sold.result.identity is not None
    assert sold.result.identity.symbol == "AAPL"
    assert sold.result.identity.decision_time == state.bars[state.decision_idx].label
    assert len(sold.result.reveal_bars) == len(state.bars)
    assert sold.result.reveal_bars[0].time == state.bars[0].time

    after = await service.view(rid, now=base + 20)
    assert after.new_bars == []
    assert after.result is not None


@pytest.mark.asyncio
async def test_decide_rewinds_to_seen_bar_within_two_bars(service):
    """도착 시점 허용 봉보다 2봉 뒤처진, 클릭 시점에 본 봉으로 체결한다."""
    created = await service.create_round(market="US", rng=random.Random(7))
    state = service._rounds[created.round_id]
    rid = created.round_id
    base = state.created_at

    bought = await service.decide(rid, "BUY", now=base + 5, elapsed_bars=3)
    assert bought.status == "long"
    assert state.entry_idx == state.decision_idx + 3
    assert bought.entry_price == round(state.bars[state.decision_idx + 3].close, 2)
    assert bought.entry_time == PLAY_TIME_BASE + state.decision_idx + 3
    # 커서는 도착 시점 허용 봉까지 전진한 채로 유지된다.
    assert bought.elapsed_bars == 5

    sold = await service.decide(rid, "SELL", now=base + 9, elapsed_bars=7)
    assert sold.result is not None
    assert sold.result.entry_time == state.bars[state.decision_idx + 3].time
    assert sold.result.exit_time == state.bars[state.decision_idx + 7].time
    assert sold.result.holding_bars == 4
    assert sold.result.game_days == 8


@pytest.mark.asyncio
async def test_decide_ignores_stale_or_future_seen_bar(service):
    """너무 과거이거나 미래인 경과 봉은 무시하고 도착 시점 허용 봉으로 체결한다."""
    created = await service.create_round(market="US", rng=random.Random(11))
    state = service._rounds[created.round_id]
    rid = created.round_id
    base = state.created_at

    await service.decide(rid, "BUY", now=base + 6, elapsed_bars=1)
    assert state.entry_idx == state.decision_idx + 6

    sold = await service.decide(rid, "SELL", now=base + 10, elapsed_bars=99)
    assert sold.result is not None
    assert sold.result.exit_time == state.bars[state.decision_idx + 10].time


@pytest.mark.asyncio
async def test_manual_decide_ignores_seen_bar(service):
    """수동 모드는 시계가 멈춰 있어 본 봉 지정이 있어도 현재 커서 봉으로 체결한다."""
    created = await service.create_round(market="US", rng=random.Random(7), mode="manual")
    state = service._rounds[created.round_id]

    await service.advance(created.round_id)
    await service.advance(created.round_id)
    bought = await service.decide(created.round_id, "BUY", elapsed_bars=0)

    assert bought.status == "long"
    assert state.entry_idx == state.decision_idx + 2


@pytest.mark.asyncio
async def test_pass_reveals_future_without_entry(service):
    created = await service.create_round(market="US", rng=random.Random(11))
    state = service._rounds[created.round_id]
    base = state.created_at

    passed = await service.decide(created.round_id, "PASS", now=base + 5)
    assert passed.status == "revealed"
    assert passed.result is not None
    assert passed.result.action == "PASS"
    assert passed.result.entry_price is None
    assert passed.result.entry_time is None
    assert passed.result.pnl_pct == 0.0
    assert passed.result.game_days == 6
    assert passed.result.future_bars

    with pytest.raises(RoundAlreadyEndedError):
        await service.decide(created.round_id, "BUY", now=base + 6)


@pytest.mark.asyncio
async def test_auto_close_at_end_of_data(service):
    created = await service.create_round(market="US", rng=random.Random(3))
    state = service._rounds[created.round_id]
    base = state.created_at
    total = state.end_idx - state.decision_idx

    result = await service.view(created.round_id, now=base + total + 5)
    assert result.status == "revealed"
    assert result.result is not None
    assert result.result.action == "AUTO_PASS"
    assert result.result.auto_closed
    assert result.result.game_days == total + 1


@pytest.mark.asyncio
async def test_server_clock_does_not_duplicate_bars(service):
    created = await service.create_round(market="US", rng=random.Random(5))
    state = service._rounds[created.round_id]
    base = state.created_at

    first = await service.view(created.round_id, now=base + 4)
    second = await service.view(created.round_id, now=base + 4)
    third = await service.view(created.round_id, now=base + 6)

    assert len(first.new_bars) == 4
    assert second.new_bars == []
    assert len(third.new_bars) == 2


@pytest.mark.asyncio
async def test_round_uses_client_capital_and_slippage(service):
    created = await service.create_round(
        market="US", rng=random.Random(7), capital_krw=5_000_000
    )
    state = service._rounds[created.round_id]
    base = state.created_at

    assert created.capital_krw == 5_000_000
    assert created.slippage_pct == 0.5

    await service.decide(created.round_id, "BUY", now=base + 2)
    sold = await service.decide(created.round_id, "SELL", now=base + 5)
    result = sold.result
    assert result is not None
    assert result.entry_fill_price == round(state.entry_price * 1.005, 2)
    assert result.exit_fill_price == round(state.bars[state.decision_idx + 5].close * 0.995, 2)
    assert result.pnl_krw == round(5_000_000 * result.pnl_pct / 100)


@pytest.mark.asyncio
async def test_created_round_carries_interval(monkeypatch):
    async def fake_fetch(self, symbol, range_period, interval):
        return make_raw(600, datetime(2026, 11, 2, 9, 30, tzinfo=ET), 300, SESSION_BARS)

    monkeypatch.setattr(TimingService, "_fetch_raw", fake_fetch)

    async def fake_pick(market="ANY", rng=None):
        return ("AAPL", "Apple Inc.", "US")

    monkeypatch.setattr("app.domains.timing.service.pick_symbol", fake_pick)
    svc = TimingService()

    created = await svc.create_round(market="US", rng=random.Random(7))
    assert created.interval == "5m"
    assert created.interval_label == "5분봉"


@pytest.mark.asyncio
async def test_daily_interval_picks_date_from_long_history(monkeypatch):
    raw_daily = make_raw(2600, datetime(2016, 1, 4, 9, 30, tzinfo=ET), 86_400)

    async def fake_fetch(self, symbol, range_period, interval):
        return raw_daily

    monkeypatch.setattr(TimingService, "_fetch_raw", fake_fetch)

    async def fake_pick(market="ANY", rng=None):
        return ("AAPL", "Apple Inc.", "US")

    monkeypatch.setattr("app.domains.timing.service.pick_symbol", fake_pick)
    svc = TimingService()

    created = await svc.create_round(market="US", interval="1d", rng=random.Random(7))
    state = svc._rounds[created.round_id]
    decision_label = state.bars[state.decision_idx].label

    assert created.interval == "1d"
    assert created.interval_label == "일봉"
    assert created.daily_bars == []
    assert " " not in decision_label
    assert int(decision_label[:4]) <= 2023
    assert state.decision_idx < len(state.bars) - 200


@pytest.mark.asyncio
async def test_daily_round_gauge_rolls_with_cursor(monkeypatch):
    """일봉 라운드는 52주 데이터가 있는 시점만 고르고, 봉 진행에 맞춰 범위가 갱신된다."""
    raw_daily = make_raw(2600, datetime(2016, 1, 4, 9, 30, tzinfo=ET), 86_400)

    async def fake_fetch(self, symbol, range_period, interval):
        return raw_daily

    async def fake_pick(market="ANY", rng=None):
        return ("AAPL", "Apple Inc.", "US")

    monkeypatch.setattr(TimingService, "_fetch_raw", fake_fetch)
    monkeypatch.setattr("app.domains.timing.service.pick_symbol", fake_pick)
    svc = TimingService()

    created = await svc.create_round(market="US", interval="1d", rng=random.Random(7))
    state = svc._rounds[created.round_id]
    assert state.decision_idx >= first_52w_index(state.bars)
    start_range = week52_range(state.bars, state.decision_idx)
    assert start_range is not None
    assert (created.week52_low, created.week52_high) == start_range

    advanced = await svc.view(created.round_id, now=state.created_at + 2)
    moved_range = week52_range(state.bars, state.cursor)
    assert moved_range is not None
    assert (advanced.week52_low, advanced.week52_high) == moved_range
    # 상승하는 시계열이라 커서가 진행될수록 52주 최저·최고가 함께 올라간다.
    assert advanced.week52_low > created.week52_low
    assert advanced.week52_high > created.week52_high

    # 분봉 라운드는 52주 범위를 보내지 않는다.
    minute = await svc.create_round(market="US", rng=random.Random(7))
    assert minute.week52_low is None
    assert minute.week52_high is None


@pytest.mark.asyncio
async def test_daily_round_never_picks_recent_date_without_play(monkeypatch):
    """데이터 끝에 너무 가까운 시점은 뽑지 않아 플레이 없는 자동 청산이 없다."""
    raw_daily = make_raw(2600, datetime(2016, 1, 4, 9, 30, tzinfo=ET), 86_400)

    async def fake_fetch(self, symbol, range_period, interval):
        return raw_daily

    monkeypatch.setattr(TimingService, "_fetch_raw", fake_fetch)

    async def fake_pick(market="ANY", rng=None):
        return ("AAPL", "Apple Inc.", "US")

    monkeypatch.setattr("app.domains.timing.service.pick_symbol", fake_pick)
    captured = {}

    def fake_pick_start(total_bars, context_bars, replay_bars, rng=None, latest_start=None):
        captured["latest_start"] = latest_start
        # 선택 가능한 가장 최근 시점으로 경계값을 검증한다.
        return latest_start

    monkeypatch.setattr("app.domains.timing.service.pick_start_index", fake_pick_start)

    svc = TimingService()
    created = await svc.create_round(market="US", interval="1d", rng=random.Random(7))
    state = svc._rounds[created.round_id]

    assert created.result is None
    assert state.status == "playing"
    assert state.result is None
    assert state.end_idx - state.decision_idx >= 480
    assert captured["latest_start"] == 2600 - 481
    # 생성 응답의 과거 봉에는 미래가 섞이지 않는다.
    assert all(not bar.label.startswith("D+") for bar in created.daily_bars)


@pytest.mark.asyncio
async def test_old_daily_round_waits_for_play(monkeypatch):
    """충분히 과거 시점은 기존처럼 생성 단계에서 해답을 공개하지 않는다."""
    raw_daily = make_raw(2600, datetime(2016, 1, 4, 9, 30, tzinfo=ET), 86_400)

    async def fake_fetch(self, symbol, range_period, interval):
        return raw_daily

    monkeypatch.setattr(TimingService, "_fetch_raw", fake_fetch)

    async def fake_pick(market="ANY", rng=None):
        return ("AAPL", "Apple Inc.", "US")

    monkeypatch.setattr("app.domains.timing.service.pick_symbol", fake_pick)
    monkeypatch.setattr(
        "app.domains.timing.service.pick_start_index",
        lambda total_bars, context_bars, replay_bars, rng=None, latest_start=None: 700,
    )

    svc = TimingService()
    created = await svc.create_round(market="US", interval="1d", rng=random.Random(7))
    state = svc._rounds[created.round_id]

    assert created.result is None
    assert state.status == "playing"
    assert state.result is None


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("mode", "speed_ms", "expected_bars"),
    [("1s", 1000, 4), ("3s", 3000, 1), ("5s", 5000, 0)],
)
async def test_speed_modes_affect_server_clock(service, mode, speed_ms, expected_bars):
    created = await service.create_round(market="US", rng=random.Random(7), mode=mode)
    state = service._rounds[created.round_id]
    base = state.created_at

    assert created.mode == mode
    assert created.speed_ms == speed_ms
    assert state.speed_ms == speed_ms

    # 4초가 흘렀을 때 진행되는 봉 수가 속도별로 달라야 한다.
    viewed = await service.view(created.round_id, now=base + 4)
    assert len(viewed.new_bars) == expected_bars


@pytest.mark.asyncio
async def test_manual_mode_only_advances_on_demand(service):
    created = await service.create_round(market="US", rng=random.Random(7), mode="manual")
    state = service._rounds[created.round_id]
    base = state.created_at

    assert created.mode == "manual"
    assert created.speed_ms == 0
    assert state.is_manual

    # 시간이 아무리 흘러도 봉이 저절로 오지 않는다.
    idle = await service.view(created.round_id, now=base + 60)
    assert idle.new_bars == []
    assert idle.elapsed_bars == 0
    assert idle.remaining_bars == state.end_idx - state.decision_idx

    first = await service.advance(created.round_id)
    assert len(first.new_bars) == 1
    assert first.new_bars[0].label == "T+1"
    assert first.elapsed_bars == 1
    assert first.current_time == "T+1"

    second = await service.view(created.round_id, now=base + 120)
    assert second.new_bars == []
    assert second.elapsed_bars == 1


@pytest.mark.asyncio
async def test_manual_mode_auto_closes_at_last_bar(service):
    created = await service.create_round(market="US", rng=random.Random(7), mode="manual")
    state = service._rounds[created.round_id]

    steps = 0
    while True:
        result = await service.advance(created.round_id)
        steps += 1
        if result.status == "revealed":
            break
        assert steps < 1000

    assert steps == state.end_idx - state.decision_idx
    assert result.result is not None
    assert result.result.action == "AUTO_PASS"
    assert result.result.auto_closed


@pytest.mark.asyncio
async def test_manual_buy_then_last_bar_auto_sells(service):
    created = await service.create_round(market="US", rng=random.Random(7), mode="manual")
    bought = await service.decide(created.round_id, "BUY")
    assert bought.status == "long"

    while bought.status != "revealed":
        bought = await service.advance(created.round_id)

    assert bought.result is not None
    assert bought.result.action == "AUTO_SELL"
    assert bought.result.entry_price is not None


@pytest.mark.asyncio
async def test_benchmark_computes_sp500_10y_return_and_caches(monkeypatch):
    raw_daily = make_raw(2600, datetime(2016, 1, 4, 9, 30, tzinfo=ET), 86_400)
    calls = []

    async def fake_fetch(self, symbol, range_period, interval):
        calls.append((symbol, range_period, interval))
        return raw_daily

    monkeypatch.setattr(TimingService, "_fetch_raw", fake_fetch)
    svc = TimingService()

    first = await svc.benchmark()
    second = await svc.benchmark()

    assert first.symbol == "SPY"
    assert first.years == 10
    assert first.return_pct == 259.9
    assert first.start_date == "2016-01-04"
    assert second == first
    assert calls == [("SPY", "10y", "1d")]


@pytest.mark.asyncio
async def test_benchmarks_for_all_challenge_years(monkeypatch):
    raw_daily = make_raw(2600, datetime(2016, 1, 4, 9, 30, tzinfo=ET), 86_400)
    calls = []

    async def fake_fetch(self, symbol, range_period, interval):
        calls.append((symbol, range_period, interval))
        return raw_daily

    monkeypatch.setattr(TimingService, "_fetch_raw", fake_fetch)
    svc = TimingService()

    all_years = await svc.benchmarks()
    assert [item.years for item in all_years.items] == [1, 3, 5, 10]
    assert [item.symbol for item in all_years.items] == ["SPY"] * 4
    assert len({item.return_pct for item in all_years.items}) > 1
    # 기간이 길수록 기준이 커지고, 기간마다 함축된 연환산(CAGR)은 같다.
    returns = [item.return_pct for item in all_years.items]
    assert returns == sorted(returns)
    implied = [(1 + r / 100) ** (1 / y) - 1 for r, y in zip(returns, [1, 3, 5, 10], strict=True)]
    assert max(implied) - min(implied) < 0.001
    # 10년 기준은 기존 하위 호환(전체 구간)을 유지한다.
    single = await svc.benchmark()
    assert single.years == 10
    assert single.return_pct == all_years.items[-1].return_pct
    # 벤치마크는 SPY 일봉 한 번만 조회한다(캐시).
    assert calls.count(("SPY", "10y", "1d")) == 1


@pytest.mark.asyncio
async def test_global_market_round_keeps_market_and_fx_rate(monkeypatch):
    """해외 종목도 시장 코드·환율을 해답에 담아 공개한다."""
    raw_daily = make_raw(2600, datetime(2016, 1, 4, 9, 0, tzinfo=ZoneInfo("Asia/Tokyo")), 86_400)

    async def fake_fetch(self, symbol, range_period, interval):
        return raw_daily

    async def fake_pick(market="ANY", rng=None):
        return ("7203.T", "Toyota", "JP")

    monkeypatch.setattr(TimingService, "_fetch_raw", fake_fetch)
    monkeypatch.setattr("app.domains.timing.service.pick_symbol", fake_pick)
    monkeypatch.setattr(
        "app.domains.timing.service.pick_start_index",
        lambda total_bars, context_bars, replay_bars, rng=None, latest_start=None: 700,
    )
    svc = TimingService()

    created = await svc.create_round(market="ANY", interval="1d", rng=random.Random(7))
    state = svc._rounds[created.round_id]

    assert created.fx_rate == 9.2
    revealed = await svc.decide(created.round_id, "PASS", now=state.created_at + 3)
    assert revealed.result is not None
    assert revealed.result.identity is not None
    assert revealed.result.identity.symbol == "7203.T"
    assert revealed.result.identity.market == "JP"


@pytest.mark.asyncio
async def test_advance_rejected_in_auto_mode(service):
    created = await service.create_round(market="US", rng=random.Random(7), mode="3s")
    with pytest.raises(RoundStateError):
        await service.advance(created.round_id)


@pytest.mark.asyncio
async def test_pause_freezes_clock_and_blocks_trading(service):
    created = await service.create_round(market="US", rng=random.Random(7))
    rid = created.round_id
    base = service._rounds[rid].created_at

    paused = await service.set_paused(rid, True, now=base + 3)
    assert paused.paused is True
    assert [bar.label for bar in paused.new_bars] == ["T+1", "T+2", "T+3"]

    idle = await service.view(rid, now=base + 30)
    assert idle.paused is True
    assert idle.new_bars == []
    assert idle.current_time == "T+3"

    # 멈춘 차트에서는 매수·매도·패스가 모두 막힌다.
    for action in ("BUY", "SELL", "PASS"):
        with pytest.raises(RoundStateError):
            await service.decide(rid, action, now=base + 31)

    # 같은 값 연타는 멈춘 시각을 밀지 않는다.
    again = await service.set_paused(rid, True, now=base + 40)
    assert again.paused is True
    assert again.new_bars == []

    resumed = await service.set_paused(rid, False, now=base + 43)
    assert resumed.paused is False
    # 43초 중 40초가 정지였으므로 정지 직전 3초부터 2봉만 더 흐른다.
    moved = await service.view(rid, now=base + 45)
    assert [bar.label for bar in moved.new_bars] == ["T+4", "T+5"]

    bought = await service.decide(rid, "BUY", now=base + 46)
    assert bought.status == "long"
    assert bought.paused is False


@pytest.mark.asyncio
async def test_pause_rejected_in_manual_mode(service):
    created = await service.create_round(market="US", rng=random.Random(7), mode="manual")
    with pytest.raises(RoundStateError):
        await service.set_paused(created.round_id, True)


@pytest.mark.asyncio
async def test_zero_capital_round_is_allowed(service):
    created = await service.create_round(market="US", rng=random.Random(7), capital_krw=0)
    assert created.capital_krw == 0


def test_martingale_bet_caps_at_capital():
    from app.domains.timing.service import martingale_bet_krw

    assert martingale_bet_krw(10_000_000, 0) == 10_000
    assert martingale_bet_krw(10_000_000, 1) == 20_000
    assert martingale_bet_krw(10_000_000, 9) == 5_120_000
    # 1024만원이 필요한데 자본이 1000만원뿐이면 전액(올인)을 건다.
    assert martingale_bet_krw(10_000_000, 10) == 10_000_000
    assert martingale_bet_krw(10_000_000, 11) == 10_000_000
    assert martingale_bet_krw(0, 3) == 0
    assert martingale_bet_krw(5_000, 0) == 5_000


@pytest.mark.asyncio
async def test_martingale_bet_doubles_on_loss_and_resets_on_win(service):
    session = service.start_game(years=1, mode="manual")
    assert session.bet_krw == 10_000
    assert session.bet_streak == 0

    created = await service.create_round(
        market="US", rng=random.Random(7), mode="manual", game_token=session.game_token
    )
    assert created.bet_krw == 10_000
    assert created.game is not None
    assert created.game.bet_krw == 10_000

    # 같은 봉에서 매수·매도하면 슬리피지 때문에 확정적으로 패배한다.
    await service.decide(created.round_id, "BUY")
    lost = await service.decide(created.round_id, "SELL")
    result = lost.result
    assert result is not None
    assert result.pnl_pct < 0
    assert result.bet_krw == 10_000
    assert result.pnl_krw == round(10_000 * result.pnl_pct / 100)
    assert lost.game is not None
    assert lost.game.bet_streak == 1
    assert lost.game.bet_krw == 20_000
    assert lost.game.capital_krw == session.capital_krw + result.pnl_krw

    # 패스는 승패가 없으니 연패 횟수와 다음 배팅금을 유지한다.
    passed_round = await service.create_round(
        market="US", rng=random.Random(7), game_token=lost.game.game_token
    )
    assert passed_round.bet_krw == 20_000
    passed = await service.decide(passed_round.round_id, "PASS")
    assert passed.game is not None
    assert passed.game.bet_streak == 1
    assert passed.game.bet_krw == 20_000
    assert passed.game.capital_krw == lost.game.capital_krw

    # 가격이 오른 뒤 매도하면 승리 → 배팅이 기본값으로 리셋된다.
    won_round = await service.create_round(
        market="US", rng=random.Random(7), game_token=passed.game.game_token
    )
    assert won_round.bet_krw == 20_000
    await service.decide(won_round.round_id, "BUY")
    for _ in range(20):
        await service.advance(won_round.round_id)
    won = await service.decide(won_round.round_id, "SELL")
    win_result = won.result
    assert win_result is not None
    assert win_result.pnl_pct > 0
    assert win_result.bet_krw == 20_000
    assert win_result.pnl_krw == round(20_000 * win_result.pnl_pct / 100)
    assert won.game is not None
    assert won.game.bet_streak == 0
    assert won.game.bet_krw == 10_000
