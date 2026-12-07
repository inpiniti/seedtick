"""무로그인 완주 기록·닉네임 수정·기간별 리더보드 테스트."""
import random
import time
from datetime import datetime
from zoneinfo import ZoneInfo

import pytest

from app.domains.timing.service import TimingService
from app.domains.timing.token import TOKEN_TTL_SECONDS, issue_game_token, verify_game_token
from app.infrastructure.supabase_repo import supabase_repo

ET = ZoneInfo("America/New_York")


def make_raw(count: int, step_seconds: int = 86_400) -> dict:
    start = datetime(2016, 1, 4, 9, 30, tzinfo=ET)
    timestamps = [int(start.timestamp() + i * step_seconds) for i in range(count)]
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
        return make_raw(2600)

    async def fake_pick(market="ANY", rng=None):
        return ("AAPL", "Apple Inc.", "US")

    monkeypatch.setattr(TimingService, "_fetch_raw", fake_fetch)
    monkeypatch.setattr("app.domains.timing.service.pick_symbol", fake_pick)
    svc = TimingService()
    svc._local_records.clear()
    monkeypatch.setattr("app.domains.timing.service.supabase_repo.is_connected", lambda: False)
    # 로컬 .env 클라이언트가 기록을 쓰지 않게 해 순위표 테스트를 격리한다.
    monkeypatch.setattr(supabase_repo, "insert_timing_record", lambda row: None)
    monkeypatch.setattr(supabase_repo, "get_timing_record", lambda game_id: None)
    monkeypatch.setattr(supabase_repo, "list_timing_records", lambda years, since=None: [])
    return svc


def completed_token(session, *, capital: int | None = None) -> str:
    game = verify_game_token(session.game_token)
    game.update(
        {
            "days": game["target"],
            "capital": capital if capital is not None else game["capital"],
            "exp": int(time.time()) + TOKEN_TTL_SECONDS,
        }
    )
    return issue_game_token(game)


@pytest.mark.asyncio
async def test_game_session_signed_and_round_updates_it(service):
    session = service.start_game(years=1, mode="1s")
    assert session.target_days == 250
    assert session.rounds_played == 0
    assert verify_game_token(session.game_token)["gid"] == session.game_id

    created = await service.create_round(
        market="US", interval="1d", rng=random.Random(7), game_token=session.game_token
    )
    assert created.game is not None
    assert created.game.game_id == session.game_id
    assert created.game.rounds_played == 1
    assert created.game.capital_krw == session.initial_capital_krw

    viewed = await service.decide(created.round_id, "PASS", now=service._rounds[created.round_id].created_at + 3)
    assert viewed.game is not None
    assert viewed.game.cumulative_days >= 3
    assert verify_game_token(viewed.game.game_token)["days"] == viewed.game.cumulative_days


@pytest.mark.asyncio
async def test_save_record_uses_tier_names_and_leaderboard(service):
    session = service.start_game(years=1, mode="1s")
    token = completed_token(session, capital=13_000_000)

    saved = await service.save_record(token, "  홍길동  ")
    assert saved.record.nickname == "홍길동"
    # 티어명(한글)으로 저장되고, S&P 500을 이겼으므로 상위 티어다.
    assert saved.record.tier in ("챌린저", "마스터", "다이아몬드", "플래티넘")
    assert saved.record.is_win is True
    assert saved.my_rank is not None and saved.my_rank.rank == 1  # 순위도 함께 반환

    board = service.leaderboard(1, "all", session.game_id)
    assert board.stats.count == 1
    assert board.entries[0].nickname == "홍길동"
    assert board.entries[0].tier == saved.record.tier
    assert board.entries[0].is_mine is True
    assert board.me.rank == 1 and board.me.total == 1


@pytest.mark.asyncio
async def test_default_nickname_아무개_and_idempotent_save(service):
    session = service.start_game(years=3, mode="manual")
    token = completed_token(session, capital=9_000_000)

    first = await service.save_record(token, "   ")
    assert first.record.nickname == "아무개"
    assert first.record.is_win is False
    assert first.record.tier in ("골드", "실버", "브론즈")

    again = await service.save_record(token, "다른이름")
    assert again.record.game_id == first.record.game_id
    assert again.record.nickname == "아무개"  # 중복 등록은 기존 기록을 그대로 반환
    assert service.leaderboard(3, "all").stats.count == 1


@pytest.mark.asyncio
async def test_patch_nickname(service):
    session = service.start_game(years=5, mode="3s")
    token = completed_token(session)
    saved = await service.save_record(token, "아무개")

    changed = await service.update_nickname(session.game_id, token, "나의별명")
    assert changed.record.nickname == "나의별명"
    assert service.leaderboard(5, "all").entries[0].nickname == "나의별명"
    assert saved.record.game_id == changed.record.game_id


@pytest.mark.asyncio
async def test_incomplete_game_cannot_be_recorded(service):
    session = service.start_game(years=10, mode="1s")
    with pytest.raises(ValueError, match="완주"):
        await service.save_record(session.game_token, "아무개")
    with pytest.raises(ValueError):
        await service.save_record(issue_game_token({**verify_game_token(session.game_token), "gid": "hack"}), "아무개")
