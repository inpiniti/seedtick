"""타이밍 라운드 소실 방어: 유휴 TTL·LRU 축출·스냅샷 복원·구조화 오류."""
import asyncio
import random
import time
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

import pytest
from httpx import ASGITransport, AsyncClient

from app.domains.timing.errors import RoundCreationError
from app.domains.timing.service import RoundState, TimingService
from app.domains.timing.universe import FALLBACK_SYMBOLS
from app.infrastructure.supabase_repo import SupabaseRepo, supabase_repo
from app.main import app

ET = ZoneInfo("America/New_York")


def make_raw(count: int, step_seconds: int, session_break: int = 0) -> dict:
    timestamps = []
    current = datetime(2026, 11, 2, 9, 30, tzinfo=ET)
    for index in range(count):
        timestamps.append(int(current.timestamp()))
        current += timedelta(seconds=step_seconds)
        if session_break and (index + 1) % session_break == 0:
            current = datetime(current.year, current.month, current.day + 1, 9, 30, tzinfo=ET)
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


class FakeSnapshotRepo:
    """Supabase 스냅샷 테이블을 흉내 내는 인메모리 저장소."""

    def __init__(self) -> None:
        self.rows: dict[str, dict] = {}
        self.round_logs: dict[str, dict] = {}

    def is_connected(self) -> bool:
        return True

    def insert_timing_round_log(self, row: dict) -> dict | None:
        self.round_logs[row["round_id"]] = dict(row)
        return row

    def list_timing_round_logs(self, game_ids: list[str], limit: int = 3000) -> list[dict]:
        wanted = set(game_ids)
        return [dict(row) for row in self.round_logs.values() if row.get("game_id") in wanted]

    def upsert_timing_active_round(self, row: dict) -> bool:
        self.rows[row["round_id"]] = dict(row)
        return True

    def get_timing_active_round(self, round_id: str) -> dict | None:
        row = self.rows.get(round_id)
        return dict(row) if row else None

    def delete_timing_active_round(self, round_id: str) -> bool:
        return self.rows.pop(round_id, None) is not None


@pytest.fixture
def svc(monkeypatch):
    raw_5m = make_raw(600, 300, 78)
    raw_1d = make_raw(90, 86_400)

    async def fake_fetch(self, symbol, range_period, interval):
        return raw_1d if interval == "1d" else raw_5m

    async def fake_pick(market="ANY", rng=None):
        return ("AAPL", "Apple Inc.", "US")

    monkeypatch.setattr(TimingService, "_fetch_raw", fake_fetch)
    monkeypatch.setattr("app.domains.timing.service.pick_symbol", fake_pick)
    return TimingService()


@pytest.mark.asyncio
async def test_missing_round_returns_structured_404(monkeypatch):
    """KeyError repr의 작은따옴표 대신 code가 포함된 404를 돌려준다."""
    monkeypatch.setattr(supabase_repo, "is_connected", lambda: False)
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as ac:
        res = await ac.get("/api/timing/rounds/does-not-exist/view")
    assert res.status_code == 404
    body = res.json()
    assert body["code"] == "ROUND_NOT_FOUND"
    assert "'" not in body["detail"]


@pytest.mark.asyncio
async def test_active_round_survives_past_old_30min_ttl(svc):
    """30분이 지나도 마지막 접근 기준 2시간 이내면 라운드가 살아있다."""
    created = await svc.create_round(market="US", rng=random.Random(7))
    state = svc._rounds[created.round_id]
    state.last_accessed_at -= 3600

    viewed = await svc.view(created.round_id)

    assert created.round_id in svc._rounds
    assert viewed.status == "playing"


@pytest.mark.asyncio
async def test_revealed_round_purged_after_grace_period(svc):
    """종료 라운드는 짧은 유예 뒤 정리된다."""
    created = await svc.create_round(market="US", rng=random.Random(7))
    await svc.decide(created.round_id, "PASS")
    svc._rounds[created.round_id].last_accessed_at -= 121

    svc._purge(time.monotonic())

    assert created.round_id not in svc._rounds


@pytest.mark.asyncio
async def test_eviction_removes_revealed_before_active(svc):
    """용량 초과 시 종료 라운드를 먼저, 그다음 오래된 활성 라운드를 축출한다."""
    fake = FakeSnapshotRepo()
    monkeypatch = pytest.MonkeyPatch()
    monkeypatch.setattr("app.domains.timing.service.supabase_repo", fake)
    try:
        now = time.monotonic()
        for index in range(6):
            state = RoundState(
                round_id=f"rid-{index}",
                symbol="AAPL",
                name="Apple",
                market="US",
                interval="5m",
                bars=[],
                daily_bars=[],
                context_start=0,
                decision_idx=0,
                cursor=0,
                end_idx=0,
                created_at=now,
                last_accessed_at=now + index,
                status="revealed" if index < 3 else "playing",
            )
            svc._rounds[state.round_id] = state
            fake.upsert_timing_active_round({"round_id": state.round_id})

        svc._evict_rounds(3)

        assert all(f"rid-{index}" not in svc._rounds for index in range(3))
        assert all(f"rid-{index}" in svc._rounds for index in range(3, 6))
        assert all(f"rid-{index}" not in fake.rows for index in range(3))
    finally:
        monkeypatch.undo()


@pytest.mark.asyncio
async def test_snapshot_hydrates_long_round_after_restart(svc, monkeypatch):
    """메모리가 사라져도 스냅샷 + 차트 1회로 보유 중 라운드를 복원한다."""
    fake = FakeSnapshotRepo()
    monkeypatch.setattr("app.domains.timing.service.supabase_repo", fake)

    session = svc.start_game(years=1, mode="1s")
    created = await svc.create_round(
        market="US", rng=random.Random(7), game_token=session.game_token
    )
    rid = created.round_id
    original = svc._rounds[rid]
    bought = await svc.decide(rid, "BUY")
    assert bought.status == "long"
    assert rid in fake.rows

    # 재배포를 흉내 내 메모리 상태만 비운다.
    svc._rounds.clear()
    svc._game_tokens.clear()

    viewed = await svc.view(rid)
    restored = svc._rounds[rid]
    assert viewed.status == "long"
    assert restored.symbol == original.symbol
    assert restored.decision_idx == original.decision_idx
    assert restored.cursor == original.cursor
    assert restored.entry_idx == original.entry_idx
    assert restored.entry_price == original.entry_price
    assert restored.game is not None
    assert restored.game["gid"] == session.game_id
    assert len(restored.bars) == len(original.bars)

    # 종료하면 스냅샷도 사라져 죽은 라운드가 부활하지 않는다.
    await svc.decide(rid, "SELL")
    assert rid not in fake.rows
    assert rid in fake.round_logs  # 해답 공개 시 라운드 로그(Level B)도 남는다.


@pytest.mark.asyncio
async def test_create_round_skips_failed_candidates_in_batch(svc, monkeypatch):
    """앞선 후보들의 차트 조회가 실패해도 같은 배치의 정상 후보로 라운드를 만든다."""
    raw_5m = make_raw(600, 300, 78)
    raw_1d = make_raw(90, 86_400)
    picks = iter(["BAD1", "BAD2", "BAD3", "GOOD"])

    async def fake_pick(market="ANY", rng=None):
        try:
            symbol = next(picks)
        except StopIteration:
            symbol = "GOOD"
        return (symbol, symbol, "US")

    async def fake_fetch(self, symbol, range_period, interval):
        if symbol.startswith("BAD"):
            raise RuntimeError("yahoo timeout")
        return raw_1d if interval == "1d" else raw_5m

    monkeypatch.setattr("app.domains.timing.service.pick_symbol", fake_pick)
    monkeypatch.setattr(TimingService, "_fetch_raw", fake_fetch)

    created = await svc.create_round(market="US", rng=random.Random(7))
    assert svc._rounds[created.round_id].symbol == "GOOD"


@pytest.mark.asyncio
async def test_create_round_falls_back_to_fixed_pool(svc, monkeypatch):
    """스크리너 후보가 모두 실패하면 고정 폴백 풀에서 라운드를 만든다."""
    raw_5m = make_raw(600, 300, 78)
    raw_1d = make_raw(90, 86_400)

    async def fake_pick(market="ANY", rng=None):
        return ("BADXXX", "Bad", "US")

    async def fake_fetch(self, symbol, range_period, interval):
        if symbol.startswith("BAD"):
            raise RuntimeError("yahoo timeout")
        return raw_1d if interval == "1d" else raw_5m

    monkeypatch.setattr("app.domains.timing.service.pick_symbol", fake_pick)
    monkeypatch.setattr(TimingService, "_fetch_raw", fake_fetch)

    created = await svc.create_round(market="US", rng=random.Random(7))
    fallback_symbols = {symbol for symbol, _ in FALLBACK_SYMBOLS["US"]}
    assert svc._rounds[created.round_id].symbol in fallback_symbols


@pytest.mark.asyncio
async def test_create_round_deadline_instead_of_hanging(svc, monkeypatch):
    """모든 후보가 멈춰 있어도 데드라인 안에 구조화 오류로 끝난다(프론트 타임아웃 방지)."""
    async def slow_fetch(self, symbol, range_period, interval):
        await asyncio.sleep(60)
        raise AssertionError("데드라인 전에 끝나야 한다")

    monkeypatch.setattr(TimingService, "_fetch_raw", slow_fetch)
    monkeypatch.setattr("app.domains.timing.service.ROUND_CREATE_TIMEOUT_SECONDS", 0.5)

    started = time.monotonic()
    with pytest.raises(RoundCreationError):
        await svc.create_round(market="US", rng=random.Random(7))
    assert time.monotonic() - started < 5


def test_timing_active_rounds_missing_table_trips_breaker():
    """PGRST205가 한 번 확인되면 이후 스냅샷 쿼리를 다시 보내지 않는다."""
    class FakeTable:
        def select(self, *args, **kwargs):
            return self

        def eq(self, *args, **kwargs):
            return self

        def limit(self, *args, **kwargs):
            return self

        def upsert(self, *args, **kwargs):
            return self

        def delete(self, *args, **kwargs):
            return self

        def execute(self):
            raise RuntimeError(
                "{'message': \"Could not find the table "
                "'public.timing_active_rounds' in the schema cache\", 'code': 'PGRST205'}"
            )

    class FakeClient:
        def __init__(self) -> None:
            self.calls = 0

        def table(self, name):
            self.calls += 1
            return FakeTable()

    repo = SupabaseRepo.__new__(SupabaseRepo)
    repo._timing_active_rounds_missing = False
    repo._client = FakeClient()

    assert repo.get_timing_active_round("rid-1") is None
    assert repo._timing_active_rounds_missing is True

    calls_after_first = repo._client.calls
    assert repo.upsert_timing_active_round({"round_id": "rid-1"}) is False
    assert repo.delete_timing_active_round("rid-1") is False
    assert repo._client.calls == calls_after_first
