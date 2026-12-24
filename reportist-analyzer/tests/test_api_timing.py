"""타이밍 드릴 신규 API(게임 세션·기록·리더보드) 스모크 테스트."""
import time
from datetime import datetime
from zoneinfo import ZoneInfo

import pytest
from httpx import ASGITransport, AsyncClient

from app.domains.timing.service import timing_service
from app.domains.timing.token import TOKEN_TTL_SECONDS, issue_game_token, verify_game_token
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
def patched(monkeypatch):
    async def fake_fetch(symbol, range_period, interval):
        return make_raw()

    async def fake_pick(market="ANY", rng=None):
        return ("AAPL", "Apple Inc.", "US")

    monkeypatch.setattr(timing_service, "_fetch_raw", fake_fetch)
    monkeypatch.setattr("app.domains.timing.service.pick_symbol", fake_pick)
    monkeypatch.setattr(supabase_repo, "is_connected", lambda: False)
    # is_connected만 끄면 로컬 .env의 실제 클라이언트가 기록을 써 버려 로컬 순위표가 비게 된다.
    monkeypatch.setattr(supabase_repo, "insert_timing_record", lambda row: None)
    monkeypatch.setattr(supabase_repo, "get_timing_record", lambda game_id: None)
    monkeypatch.setattr(supabase_repo, "list_timing_records", lambda years, since=None: [])
    monkeypatch.setattr(supabase_repo, "get_timing_player_by_client", lambda client_id: None)
    monkeypatch.setattr(supabase_repo, "get_timing_player_by_nickname", lambda nickname: None)
    monkeypatch.setattr(supabase_repo, "insert_timing_player", lambda row: None)
    monkeypatch.setattr(supabase_repo, "update_timing_player", lambda player_id, changes: None)
    monkeypatch.setattr(supabase_repo, "list_timing_players", lambda limit=100: [])
    timing_service._local_records.clear()
    timing_service._local_players.clear()
    timing_service._benchmark_cache = None
    timing_service._benchmarks_cache = None
    yield
    timing_service._local_records.clear()
    timing_service._local_players.clear()


@pytest.mark.asyncio
async def test_timing_api_full_flow(patched):
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as ac:
        benchmarks = await ac.get("/api/timing/benchmarks")
        assert benchmarks.status_code == 200, benchmarks.text
        assert [item["years"] for item in benchmarks.json()["items"]] == [1, 3, 5, 10]

        started = await ac.post("/api/timing/games", json={"challenge_years": 1, "mode": "1s"})
        assert started.status_code == 200
        session = started.json()
        assert session["target_days"] == 250
        assert session["game_token"]
        assert session["bet_krw"] == 10_000
        assert session["bet_streak"] == 0

        created = await ac.post(
            "/api/timing/rounds",
            json={"interval": "1d", "mode": "1s", "game_token": session["game_token"]},
        )
        assert created.status_code == 200
        round_data = created.json()
        assert round_data["game"]["rounds_played"] == 1
        assert round_data["game"]["game_id"] == session["game_id"]
        assert round_data["bet_krw"] == 10_000

        decided = await ac.post(
            f"/api/timing/rounds/{round_data['round_id']}/decision", json={"action": "PASS"}
        )
        assert decided.status_code == 200
        assert decided.json()["game"]["cumulative_days"] > 0

        board = await ac.get("/api/timing/leaderboard?years=1&period=all")
        assert board.status_code == 200, board.text
        assert board.json()["stats"]["count"] == 0

        # 서명된 완주 토큰으로 기록 등록 (서버가 수익률·티어를 다시 계산한다).
        game = verify_game_token(session["game_token"])
        game.update(
            {
                "days": game["target"],
                "capital": 12_000_000,
                "exp": int(time.time()) + TOKEN_TTL_SECONDS,
            }
        )
        token = issue_game_token(game)
        saved = await ac.post(
            "/api/timing/records", json={"game_token": token, "nickname": "테스터"}
        )
        assert saved.status_code == 200
        record = saved.json()["record"]
        assert record["tier"] in ("챌린저", "마스터", "다이아몬드", "플래티넘")
        assert record["nickname"] == "테스터"

        patched_nick = await ac.patch(
            f"/api/timing/records/{record['game_id']}",
            json={"game_token": token, "nickname": "새이름"},
        )
        assert patched_nick.status_code == 200
        assert patched_nick.json()["record"]["nickname"] == "새이름"

        board = await ac.get(
            f"/api/timing/leaderboard?years=1&period=all&game_id={record['game_id']}"
        )
        assert board.status_code == 200
        body = board.json()
        assert body["stats"]["count"] == 1
        assert body["entries"][0]["nickname"] == "새이름"
        assert body["me"]["rank"] == 1


@pytest.mark.asyncio
async def test_pause_endpoint_blocks_decision_and_resumes(patched):
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as ac:
        created = await ac.post("/api/timing/rounds", json={"interval": "1d", "mode": "1s"})
        assert created.status_code == 200
        rid = created.json()["round_id"]

        paused = await ac.post(f"/api/timing/rounds/{rid}/pause", json={"paused": True})
        assert paused.status_code == 200, paused.text
        assert paused.json()["paused"] is True

        blocked = await ac.post(
            f"/api/timing/rounds/{rid}/decision", json={"action": "BUY"}
        )
        assert blocked.status_code == 400
        assert blocked.json()["code"] == "ROUND_STATE_ERROR"

        viewed = await ac.get(f"/api/timing/rounds/{rid}/view")
        assert viewed.json()["paused"] is True

        resumed = await ac.post(f"/api/timing/rounds/{rid}/pause", json={"paused": False})
        assert resumed.status_code == 200
        assert resumed.json()["paused"] is False


@pytest.mark.asyncio
async def test_zero_capital_round_is_created(patched):
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as ac:
        created = await ac.post(
            "/api/timing/rounds", json={"interval": "1d", "mode": "1s", "capital_krw": 0}
        )
        assert created.status_code == 200, created.text
        assert created.json()["capital_krw"] == 0


@pytest.mark.asyncio
async def test_rank_routes_register_and_recover(patched):
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as ac:
        started = await ac.post(
            "/api/timing/games",
            json={"challenge_years": 1, "mode": "1s", "client_id": "api-device"},
        )
        session = started.json()
        game = verify_game_token(session["game_token"])
        game.update(
            {
                "days": game["target"],
                "capital": 13_000_000,
                "exp": int(time.time()) + TOKEN_TTL_SECONDS,
            }
        )
        token = issue_game_token(game)

        check = await ac.get(
            "/api/timing/nickname/check",
            params={"nickname": "API장인", "client_id": "api-device"},
        )
        assert check.status_code == 200, check.text
        assert check.json()["available"] is True

        saved = await ac.post(
            "/api/timing/records", json={"game_token": token, "nickname": "아무개"}
        )
        assert saved.status_code == 200, saved.text
        body = saved.json()
        assert body["pending_tier_preview"] is not None
        assert body["tier_update"] is None

        registered = await ac.patch(
            f"/api/timing/records/{session['game_id']}",
            json={"game_token": token, "nickname": "API장인"},
        )
        assert registered.status_code == 200, registered.text
        registered_body = registered.json()
        assert registered_body["tier_update"] is not None
        assert registered_body["recovery_code"]

        me = await ac.get("/api/timing/rank/me", params={"client_id": "api-device"})
        assert me.status_code == 200, me.text
        assert me.json()["profile"]["registered"] is True
        assert me.json()["profile"]["nickname"] == "API장인"

        board = await ac.get(
            "/api/timing/rank/leaderboard", params={"client_id": "api-device"}
        )
        assert board.status_code == 200, board.text
        assert board.json()["total"] == 1
        assert board.json()["entries"][0]["is_mine"] is True

        recovered = await ac.post(
            "/api/timing/nickname/recover",
            json={
                "nickname": "API장인",
                "recovery_code": registered_body["recovery_code"],
                "client_id": "api-device-2",
            },
        )
        assert recovered.status_code == 200, recovered.text
        assert recovered.json()["ok"] is True
        assert recovered.json()["profile"]["rating"] == me.json()["profile"]["rating"]
