"""닉네임별 공개 통계·Level A/B 데이터 수집 테스트."""
import random
import time
from datetime import datetime
from zoneinfo import ZoneInfo

import pytest
from httpx import ASGITransport, AsyncClient

from app.domains.timing.service import TimingService
from app.domains.timing.token import (
    TOKEN_TTL_SECONDS,
    TOKEN_VERSION,
    issue_game_token,
    verify_game_token,
)
from app.infrastructure.supabase_repo import supabase_repo
from app.main import app

ET = ZoneInfo("America/New_York")


def make_raw(count: int = 2600) -> dict:
    start = datetime(2016, 1, 4, 9, 30, tzinfo=ET)
    timestamps = [int(start.timestamp() + i * 86_400) for i in range(count)]
    closes = [100.0 + i * 0.1 for i in range(count)]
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
                                "high": [c + 0.5 for c in closes],
                                "low": [c - 0.5 for c in closes],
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
    async def fake_fetch(self, symbol, range_period, interval):
        return make_raw()

    async def fake_pick(market="ANY", rng=None):
        return ("AAPL", "Apple Inc.", "US")

    monkeypatch.setattr(TimingService, "_fetch_raw", fake_fetch)
    monkeypatch.setattr("app.domains.timing.service.pick_symbol", fake_pick)
    monkeypatch.setattr("app.domains.timing.service.supabase_repo.is_connected", lambda: False)
    monkeypatch.setattr(supabase_repo, "insert_timing_record", lambda row: None)
    monkeypatch.setattr(supabase_repo, "get_timing_record", lambda game_id: None)
    monkeypatch.setattr(supabase_repo, "list_timing_records", lambda years, since=None: [])
    monkeypatch.setattr(supabase_repo, "list_timing_records_by_nickname", lambda name, limit=200: [])
    monkeypatch.setattr(supabase_repo, "insert_timing_round_log", lambda row: None)
    monkeypatch.setattr(supabase_repo, "list_timing_round_logs", lambda ids, limit=3000: [])
    svc = TimingService()
    svc._local_records.clear()
    svc._local_round_logs.clear()
    return svc


def test_token_v2_is_backward_compatible(monkeypatch):
    base = {
        "v": 1,
        "gid": "g1",
        "years": 1,
        "mode": "1s",
        "initial": 10_000_000,
        "capital": 10_000_000,
        "target": 250,
        "days": 250,
        "rounds": 1,
        "trades": 1,
        "win_trades": 1,
        "iat": int(time.time()),
        "exp": int(time.time()) + TOKEN_TTL_SECONDS,
    }
    assert verify_game_token(issue_game_token(base)) is not None  # 배포 전 v1 토큰
    v2 = {
        **base,
        "v": TOKEN_VERSION,
        "sum_win_pct": 3.2,
        "sum_loss_pct": -1.1,
        "max_win_pct": 3.2,
        "max_loss_pct": None,
        "pass_count": 2,
        "pass_good_count": 1,
        "pass_miss_count": 1,
        "client_id": "a" * 64,
    }
    assert verify_game_token(issue_game_token(v2))["sum_win_pct"] == 3.2
    # 서명된 집계값은 조작할 수 없다.
    _tok = issue_game_token(v2)
    tampered = _tok[:-1] + ("0" if _tok[-1] != "0" else "1")
    assert verify_game_token(tampered) is None


@pytest.mark.asyncio
async def test_level_a_b_accumulate_on_decision(service):
    session = service.start_game(years=1, mode="1s", client_id="b" * 64)
    assert verify_game_token(session.game_token)["client_id"] == "b" * 64
    created = await service.create_round(
        market="US", interval="1d", rng=random.Random(7), game_token=session.game_token
    )
    state = service._rounds[created.round_id]
    bought = await service.decide(created.round_id, "BUY", now=state.created_at + 5)
    assert bought.status == "long"

    sold = await service.decide(created.round_id, "SELL", now=state.created_at + 12)
    token = verify_game_token(sold.game.game_token)
    assert token["trades"] == 1
    assert token["sum_win_pct"] + token["sum_loss_pct"] != 0
    assert token["sum_win_hold_days"] + token["sum_loss_hold_days"] == 7
    assert token["max_win_streak"] + token["max_loss_streak"] == 1
    assert token["peak_capital"] >= token["capital"]

    assert len(service._local_round_logs) == 1
    log = service._local_round_logs[0]
    assert log["round_id"] == created.round_id
    assert log["game_id"] == session.game_id
    assert log["action"] == "SELL"
    assert log["mfe_pct"] is not None and log["mae_pct"] is not None
    assert log["entry_week52_pos"] is not None
    assert log["context_trend_60d_pct"] is not None


def record_row(game_id: str, nickname: str, years: int, excess: float, **extra) -> dict:
    return {
        "game_id": game_id,
        "nickname": nickname,
        "challenge_years": years,
        "target_days": years * 250,
        "cumulative_days": years * 250,
        "speed_mode": "1s" if years == 1 else "manual",
        "initial_capital_krw": 10_000_000,
        "final_capital_krw": 11_000_000,
        "total_return_pct": 10.0,
        "benchmark_return_pct": 8.0,
        "alpha_pct": 2.0,
        "cagr_pct": 10.0,
        "excess_cagr_pct": excess,
        "is_win": True,
        "tier": "다이아몬드",
        "rounds_played": 10,
        "trades_count": 4,
        "win_trades_count": 2,
        "created_at": f"2026-11-{game_id[-2:]}T00:00:00+00:00",
        **extra,
    }


def test_player_stats_aggregates_by_nickname(service):
    service._local_records.extend(
        [
            record_row(
                "g01", "홍길동", 1, 2.0,
                sum_win_pct=4.0, sum_loss_pct=-1.0, sum_win_hold_days=6, sum_loss_hold_days=2,
                pass_count=3, pass_good_count=2, pass_miss_count=1, mdd_pct=5.0, archetype="#칼손절_추세추종",
            ),
            record_row(
                "g02", "홍길동", 3, 4.0,
                sum_win_pct=6.0, sum_loss_pct=-2.0, sum_win_hold_days=9, sum_loss_hold_days=3,
                pass_count=2, pass_good_count=1, pass_miss_count=1, mdd_pct=8.0, archetype="#칼손절_추세추종",
            ),
            record_row("g03", "다른사람", 1, 9.0),
        ]
    )
    service._local_round_logs.extend(
        [
            {
                "game_id": "g01", "round_id": "r1", "round_seq": 1, "symbol": "AAPL", "market": "US",
                "action": "SELL", "pnl_pct": 2.0, "mfe_pct": 4.0, "mae_pct": -1.0,
                "context_trend_60d_pct": 3.0, "tone": "good",
            },
            {
                "game_id": "g01", "round_id": "r2", "round_seq": 2, "symbol": "XYZ", "market": "KR",
                "action": "PASS", "pnl_pct": 0.0, "mfe_pct": None, "mae_pct": None,
                "context_trend_60d_pct": -3.0, "tone": "good",
            },
        ]
    )

    stats = service.player_stats("  홍길동 ")
    assert stats.nickname == "홍길동"
    assert stats.summary.records == 2
    assert stats.summary.wins == 2
    assert stats.summary.win_rate_pct == 100.0
    assert stats.summary.avg_excess_cagr_pct == 3.0
    assert stats.summary.payoff_ratio == 3.33  # (10/4) / (3/4)
    assert stats.summary.archetype == "#칼손절_추세추종"
    assert stats.summary.pass_dodge_rate_pct == 60.0
    assert stats.summary.mdd_pct == 8.0
    assert stats.summary.percentile is not None and 1 <= stats.summary.percentile <= 100
    assert [point.excess_cagr_pct for point in stats.trend] == [2.0, 4.0]
    assert stats.trend[-1].rolling_avg_pct == 3.0
    assert len(stats.modes) == 2
    assert [item.years for item in stats.years] == [1, 3]
    assert stats.scatter[0].participation_pct == 40.0
    assert len(stats.recent) == 2
    assert stats.level_b.rounds == 2
    assert stats.level_b.avg_mfe_pct == 4.0
    assert stats.level_b.capture_ratio_pct == 50.0
    assert {group.label for group in stats.level_b.markets} == {"미국", "한국"}
    assert {group.label for group in stats.level_b.contexts} == {"상승장", "하락장"}

    only_one = service.player_stats("홍길동", years=1)
    assert only_one.summary.records == 1
    assert only_one.trend[0].years == 1


@pytest.mark.asyncio
async def test_player_stats_api_is_public(service, monkeypatch):
    service._local_records.append(record_row("g09", "아무개", 1, 1.0))
    monkeypatch.setattr("app.api.routes.timing.timing_service", service)
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as ac:
        res = await ac.get("/api/timing/players/%EC%95%84%EB%AC%B4%EA%B0%9C?years=1")
        assert res.status_code == 200, res.text
        body = res.json()
        assert body["nickname"] == "아무개"
        assert body["summary"]["records"] == 1
        bad = await ac.get("/api/timing/players/%EC%95%84%EB%AC%B4%EA%B0%9C?years=2")
        assert bad.status_code == 400
