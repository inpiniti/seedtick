"""타이밍 연습 라운드 서비스.

서버가 커서와 시계를 소유한다. 클라이언트는 과거 봉만 받고,
매도·패스가 확정된 뒤에만 미래 봉을 받는다. 영속 저장은 하지 않는다.
"""
from __future__ import annotations

import asyncio
import logging
import math
import random
import time
import uuid
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Literal
from zoneinfo import ZoneInfo

from app.domains.screener.chart_service import ChartService
from app.domains.timing.errors import (
    GameSessionExpiredError,
    RoundAlreadyEndedError,
    RoundNotFoundError,
    RoundStateError,
)
from app.domains.timing.grading import (
    CHALLENGE_YEARS,
    ChallengeYears,
    cagr_pct,
    excess_cagr_pct,
    grade_tier,
    normalize_nickname,
    target_days,
)
from app.domains.timing.models import (
    BenchmarkResponse,
    BenchmarksResponse,
    DecisionResult,
    GameSession,
    Interval,
    LeaderboardEntry,
    LeaderboardPeriod,
    LeaderboardResponse,
    LeaderboardStats,
    Market,
    MyRank,
    RecordResponse,
    RoundCreated,
    RoundIdentity,
    TimingBar,
    TimingMode,
    TimingRecord,
    ViewResponse,
)
from app.domains.timing.session import (
    first_52w_index,
    mask_bars,
    parse_bars,
    parse_daily_bars,
    pick_start_index,
    relative_label,
    week52_range,
)
from app.domains.timing.token import (
    TOKEN_TTL_SECONDS,
    TOKEN_VERSION,
    issue_game_token,
    verify_game_token,
)
from app.domains.timing.universe import pick_symbol
from app.domains.timing.verdict import build_result
from app.infrastructure.supabase_repo import supabase_repo

logger = logging.getLogger("timing")

DECISION_CONTEXT_BARS = 120  # 라운드 시작 시 매수·매도 판단에 쓰는 최근 과거 봉 수
# 프론트의 최대 이평선(120봉)을 결정 구간 첫 봉부터 그릴 수 있도록 앞에 더 보여줄 봉 수.
MA_WARMUP_BARS = 120
CONTEXT_BARS = DECISION_CONTEXT_BARS + MA_WARMUP_BARS  # 240
REPLAY_BARS = 150           # 라이브 재생 봉 수 (1봉 = 1초 → 2분 30초)
# 봉 진행 속도. 0은 수동 모드로, 서버 시계가 봉을 밀어주지 않는다.
MODE_SPEED_MS: dict[TimingMode, int] = {
    "1s": 1000,
    "3s": 3000,
    "5s": 5000,
    "manual": 0,
}
CAPITAL_KRW = 10_000_000
SLIPPAGE_PCT = 0.5  # 매수 +0.5%, 매도 -0.5% 체결
# 일봉에서 결정 시점 뒤에 남길 최소 미래 봉 수. 이보다 적으면 플레이할
# 구간이 없으므로 그런 시점은 뽑지 않는다(플레이 없이 손익이 생기는 라운드 방지).
MIN_DAILY_FUTURE_BARS = 480
# 시장별 통화의 원화 환율(참고용). 손익률은 현지 통화 기준 비율이라 자산에는
# 환율을 곱하지 않는다. fx_rate는 응답에 표시할 정보로만 쓴다.
FX_RATE_KRW: dict[Market, float] = {
    "US": 1_350.0, "KR": 1.0, "JP": 9.2, "CN": 190.0, "HK": 173.0,
    "TW": 44.0, "IN": 16.0, "SG": 1_050.0, "AU": 900.0, "DE": 1_450.0,
    "GB": 1_750.0, "FR": 1_450.0, "CH": 1_600.0, "NL": 1_450.0,
    "IT": 1_450.0, "ES": 1_450.0, "SE": 130.0, "CA": 980.0,
    "BR": 250.0, "MX": 70.0, "ZA": 75.0, "ID": 0.083, "TR": 38.0,
    "NZ": 820.0,
}
# 활성 라운드는 마지막 접근 시점부터 2시간 동안 유지한다. 생성 시점 기준 30분 TTL은
# 일봉 라운드(480봉 이상)를 3s·수동 모드에서 정상 플레이 중에도 삭제했다.
ACTIVE_ROUND_IDLE_TTL_SECONDS = 2 * 60 * 60
# 종료된 라운드는 해답을 받은 뒤 인플라이트 폴링을 정리할 정도만 남긴다.
REVEALED_ROUND_TTL_SECONDS = 120
# 구버전 호환용 별칭.
ROUND_TTL_SECONDS = ACTIVE_ROUND_IDLE_TTL_SECONDS
# Supabase 스냅샷 유효 기간(게임 토큰 TTL과 동일).
ROUND_SNAPSHOT_TTL_SECONDS = TOKEN_TTL_SECONDS
# 전 세계 유니버스에서는 상장 역사가 짧은 종목도 섞이므로 후보를 더 많이 본다.
MAX_ROUND_CANDIDATES = 12
MAX_ROUNDS = 500
# 초과 시 한 번에 정리하는 여유분.
ROUND_EVICTION_MARGIN = 20
RAW_CACHE_TTL_SECONDS = 3600
RAW_CACHE_MAX = 120

# S&P 500 10년 상승률 벤치마크 (SPY 가격). 하루 한 번만 재조회한다.
BENCHMARK_SYMBOL = "SPY"
BENCHMARK_RANGE = "10y"
BENCHMARK_TTL_SECONDS = 24 * 60 * 60
# SPY 10년 일봉 한 번으로 1/3/5/10년 벤치마크를 모두 만든다.
BENCHMARKS_CACHE_TTL_SECONDS = 24 * 60 * 60
KST = ZoneInfo("Asia/Seoul")
# Supabase 미설정 환경(로컬)에서도 기록·순위 흐름을 시험할 수 있는 인메모리 폴백.
MAX_LOCAL_RECORDS = 2000

# Yahoo가 제공하는 기간 제한에 맞춰 간격별 데이터 범위를 둔다.
# 일봉은 10년치를 받아 전체 구간에서 시점을 뽑는다.
INTERVALS: dict[Interval, dict] = {
    "1m": {"label": "1분봉", "ranges": ("7d",), "daily_range": "60d", "context": CONTEXT_BARS, "replay": 150},
    "5m": {"label": "5분봉", "ranges": ("60d",), "daily_range": "120d", "context": CONTEXT_BARS, "replay": 150},
    "1d": {
        "label": "일봉",
        "ranges": ("10y", "5y", "max"),
        "daily_range": None,
        "context": CONTEXT_BARS,
        "replay": 120,
    },
}

RawCacheKey = tuple[str, str, str]


@dataclass
class RoundState:
    round_id: str
    symbol: str
    name: str
    market: Market
    interval: Interval
    bars: list[TimingBar]
    daily_bars: list[TimingBar]
    context_start: int
    decision_idx: int
    cursor: int
    end_idx: int
    created_at: float
    capital_krw: int = CAPITAL_KRW
    status: Literal["playing", "long", "revealed"] = "playing"
    entry_idx: int | None = None
    entry_price: float | None = None
    result: DecisionResult | None = None
    mode: TimingMode = "1s"
    speed_ms: int = 1000
    is_manual: bool = False
    # 자동 진행 시계 일시정지. 정지 직전의 소수초까지 보존하기 위해 누적 시간을 둔다.
    paused: bool = False
    paused_at: float | None = None
    paused_duration: float = 0.0
    # 무로그인 챌린지 세션(서명된 상태). 없으면 기존 자유 연습 모드다.
    game: dict | None = None
    # 유휴 TTL 기준 시각. view·advance·decide가 호출될 때마다 갱신한다.
    last_accessed_at: float = 0.0
    # 스냅샷 복원 시 Yahoo 재조회에 필요한 기간 문자열.
    range_period: str = "10y"

    def __post_init__(self) -> None:
        if self.last_accessed_at <= 0:
            self.last_accessed_at = self.created_at


class TimingService:
    """라운드 생성·서버 시계·결정·자동 청산을 담당하는 인메모리 서비스."""

    def __init__(self) -> None:
        self._rounds: dict[str, RoundState] = {}
        # 같은 라운드에 대한 동시 복원 요청을 하나로 합친다(single-flight).
        self._hydration_locks: dict[str, asyncio.Lock] = {}
        self._raw_cache: dict[RawCacheKey, tuple[float, dict]] = {}
        self._benchmark_cache: tuple[float, BenchmarkResponse] | None = None
        self._benchmarks_cache: tuple[float, BenchmarksResponse] | None = None
        self._game_tokens: dict[str, str] = {}
        self._local_records: list[dict] = []
        self._chart = ChartService()

    # ── 데이터 수집 ──────────────────────────────────────────────────
    async def _fetch_raw(self, symbol: str, range_period: str, interval: str) -> dict:
        key: RawCacheKey = (symbol, range_period, interval)
        now = time.time()
        cached = self._raw_cache.get(key)
        if cached and now - cached[0] < RAW_CACHE_TTL_SECONDS:
            return cached[1]
        try:
            raw = await self._chart.fetch_raw_yahoo_chart(symbol, range_period, interval)
        except Exception as exc:
            logger.warning(f"[timing] 차트 조회 실패({symbol}, {interval}): {exc}")
            raise
        self._raw_cache[key] = (now, raw)
        if len(self._raw_cache) > RAW_CACHE_MAX:
            for old_key in sorted(self._raw_cache, key=lambda k: self._raw_cache[k][0])[:40]:
                self._raw_cache.pop(old_key, None)
        return raw

    async def create_round(
        self,
        market: Market | Literal["ANY"] = "ANY",
        interval: Interval = "5m",
        rng: random.Random | None = None,
        capital_krw: int | None = None,
        mode: TimingMode = "1s",
        game_token: str | None = None,
    ) -> RoundCreated:
        """랜덤 종목·시점 라운드를 만들고 과거 봉만 반환한다.

        유효한 게임 토큰이 있으면 자산·모드는 토큰 값을 우선해 클라이언트 조작을 막는다.
        """
        game = verify_game_token(game_token)
        if game_token and game is None:
            raise GameSessionExpiredError()
        if game:
            # 서명된 상태가 우선이다. 클라이언트가 모드·자산을 바꿔 보내도 무시한다.
            mode = game["mode"]
        self._purge(time.monotonic())
        speed_ms = MODE_SPEED_MS[mode]
        cfg = INTERVALS[interval]
        context_bars = cfg["context"]
        replay_bars = cfg["replay"]
        last_error: Exception | None = None

        for _ in range(MAX_ROUND_CANDIDATES):
            symbol, name, selected_market = await pick_symbol(market=market, rng=rng)
            try:
                bars: list[TimingBar] = []
                for range_period in cfg["ranges"]:
                    raw = await self._fetch_raw(symbol, range_period, interval)
                    bars = (
                        parse_daily_bars(raw, selected_market)
                        if interval == "1d"
                        else parse_bars(raw, selected_market)
                    )
                    if len(bars) >= context_bars + replay_bars + 10:
                        break
                if len(bars) < context_bars + replay_bars + 10:
                    raise ValueError(f"유효한 {cfg['label']} 봉이 부족해요.")

                if cfg["daily_range"]:
                    raw_daily = await self._fetch_raw(symbol, cfg["daily_range"], "1d")
                    daily_bars = parse_daily_bars(raw_daily, selected_market)
                else:
                    daily_bars = []

                # 전체 구간에서 골고루 뽑되, 플레이할 미래 봉은 충분히 남긴다.
                # 특히 일봉은 데이터 끝에 너무 가까운 시점을 제외해, 사용자가
                # 매수·매도할 틈 없이 자동 청산되는 라운드가 생기지 않게 한다.
                min_future_bars = (
                    MIN_DAILY_FUTURE_BARS if interval == "1d" else replay_bars * 3
                )
                # 일봉은 결정 시점 앞에 52주 데이터가 온전히 있어야 게이지를 만들 수 있다.
                # 과거가 부족한 종목은 아래 랜덤 선택에서 걸러져 다음 후보로 넘어간다.
                min_start = context_bars
                if interval == "1d":
                    first_52w = first_52w_index(bars)
                    if first_52w is not None:
                        min_start = max(context_bars, first_52w)
                latest_start = max(min_start, len(bars) - min_future_bars - 1)
                start_idx = pick_start_index(
                    len(bars), min_start, replay_bars, rng=rng, latest_start=latest_start
                )
                break
            except Exception as exc:
                last_error = exc
                logger.warning(f"[timing] 라운드 후보 실패({symbol}): {exc}")
        else:
            raise ValueError(f"라운드를 만들 종목을 찾지 못했어요: {last_error}")

        round_id = uuid.uuid4().hex[:12]
        now = time.monotonic()
        state = RoundState(
            round_id=round_id,
            symbol=symbol,
            name=name,
            market=selected_market,
            interval=interval,
            bars=bars,
            daily_bars=daily_bars,
            context_start=start_idx - context_bars,
            decision_idx=start_idx,
            cursor=start_idx,
            end_idx=len(bars) - 1,
            created_at=now,
            last_accessed_at=now,
            capital_krw=int(game["capital"]) if game else (
                capital_krw if capital_krw is not None else CAPITAL_KRW
            ),
            mode=mode,
            speed_ms=speed_ms,
            is_manual=(mode == "manual"),
            game=dict(game) if game else None,
            range_period=range_period,
        )
        self._rounds[round_id] = state
        if game:
            self._touch_game(state)
        self._save_snapshot(state)
        if len(self._rounds) > MAX_ROUNDS:
            self._evict_rounds(len(self._rounds) - MAX_ROUNDS + ROUND_EVICTION_MARGIN)

        decision_bar = bars[start_idx]
        week52 = week52_range(bars, start_idx) if interval == "1d" else None

        # 결정 시점 이후 일봉은 가격이 그대로 노출되므로 아예 보내지 않는다.
        daily_anchor = max(
            (i for i, bar in enumerate(daily_bars) if bar.time <= decision_bar.time),
            default=0,
        )
        return RoundCreated(
            round_id=round_id,
            interval=interval,
            interval_label=cfg["label"],
            decision_price=round(decision_bar.close, 2),
            context_bars=mask_bars(
                bars[state.context_start : start_idx + 1], state.context_start, start_idx
            ),
            daily_bars=mask_bars(daily_bars[: daily_anchor + 1], 0, daily_anchor, prefix="D"),
            speed_ms=speed_ms,
            mode=mode,
            capital_krw=state.capital_krw,
            fx_rate=FX_RATE_KRW.get(selected_market, 1.0),
            replay_bars=replay_bars,
            total_bars=len(bars),
            slippage_pct=SLIPPAGE_PCT,
            week52_low=week52[0] if week52 else None,
            week52_high=week52[1] if week52 else None,
            result=state.result,
            game=self._session_of(state),
        )

    def start_game(self, years: ChallengeYears, mode: TimingMode) -> GameSession:
        """무로그인 챌린지 세션을 만들고 서명된 토큰을 발급한다."""
        capital = CAPITAL_KRW
        payload = {
            "v": TOKEN_VERSION,
            "gid": uuid.uuid4().hex,
            "years": years,
            "mode": mode,
            "initial": capital,
            "capital": capital,
            "target": target_days(years),
            "days": 0,
            "rounds": 0,
            "trades": 0,
            "win_trades": 0,
            "iat": int(time.time()),
            "exp": int(time.time()) + TOKEN_TTL_SECONDS,
        }
        token = issue_game_token(payload)
        self._game_tokens[payload["gid"]] = token
        return self._session_from(payload, token)

    async def benchmark(self, years: ChallengeYears = 10) -> BenchmarkResponse:
        """S&P 500(SPY) 기간별 가격 상승률을 계산해 캐시한다.

        years=None 없이 호출하면 기존과 동일하게 10년 기준을 돌려준다.
        """
        now = time.monotonic()
        multi = self._benchmarks_cache
        if multi and now - multi[0] < BENCHMARKS_CACHE_TTL_SECONDS:
            return multi[1].items[CHALLENGE_YEARS.index(years)]
        if years == 10:
            cached = self._benchmark_cache
            if cached and now - cached[0] < BENCHMARK_TTL_SECONDS:
                return cached[1]

        raw = await self._fetch_raw(BENCHMARK_SYMBOL, BENCHMARK_RANGE, "1d")
        bars = parse_daily_bars(raw, "US")
        items = [self._build_benchmark(bars, year) for year in CHALLENGE_YEARS]
        self._benchmarks_cache = (now, BenchmarksResponse(items=items))
        result = items[CHALLENGE_YEARS.index(years)]
        if years == 10:
            self._benchmark_cache = (now, result)
        return result

    @staticmethod
    def _build_benchmark(bars: list[TimingBar], years: ChallengeYears) -> BenchmarkResponse:
        """10년 일봉을 잘라 1/3/5/10년 benchmark을 만든다."""
        if len(bars) < 2:
            raise ValueError("S&P 500 기준을 만들 일봉이 부족해요.")
        if years == 10:
            # 전체 구간 사용 (기존 10년 기준과 하위 호환).
            first = bars[0]
        else:
            cutoff = bars[-1].time - years * 365 * 24 * 60 * 60
            index = next((i for i, bar in enumerate(bars) if bar.time >= cutoff), 0)
            first = bars[min(index, len(bars) - 2)]
        last = bars[-1]
        if first.close <= 0:
            raise ValueError("S&P 500 기준 시작 가격이 올바르지 않아요.")
        return BenchmarkResponse(
            symbol=BENCHMARK_SYMBOL,
            name="S&P 500",
            years=years,
            return_pct=round((last.close / first.close - 1) * 100, 2),
            start_date=first.label,
            end_date=last.label,
        )

    async def benchmarks(self) -> BenchmarksResponse:
        """1/3/5/10년 벤치마크를 한 번의 조회로 모두 만든다."""
        now = time.monotonic()
        cached = self._benchmarks_cache
        if cached and now - cached[0] < BENCHMARKS_CACHE_TTL_SECONDS:
            return cached[1]
        raw = await self._fetch_raw(BENCHMARK_SYMBOL, BENCHMARK_RANGE, "1d")
        bars = parse_daily_bars(raw, "US")
        result = BenchmarksResponse(
            items=[self._build_benchmark(bars, years) for years in CHALLENGE_YEARS]
        )
        self._benchmarks_cache = (now, result)
        return result

    # ── 내부 헬퍼 ────────────────────────────────────────────────────
    @staticmethod
    def _session_from(payload: dict, token: str) -> GameSession:
        return GameSession(
            game_id=payload["gid"],
            challenge_years=payload["years"],
            mode=payload["mode"],
            initial_capital_krw=payload["initial"],
            capital_krw=payload["capital"],
            target_days=payload["target"],
            cumulative_days=payload["days"],
            rounds_played=payload["rounds"],
            trades_count=payload["trades"],
            win_trades_count=payload["win_trades"],
            game_token=token,
        )

    def _session_of(self, state: RoundState) -> GameSession | None:
        if not state.game:
            return None
        token = self._game_tokens.get(state.game["gid"])
        if not token:
            token = issue_game_token(state.game)
            self._game_tokens[state.game["gid"]] = token
        return self._session_from(state.game, token)

    def _save_game(self, state: RoundState, changes: dict) -> None:
        if not state.game:
            return
        game = dict(state.game)
        game.update(changes)
        game["exp"] = int(time.time()) + TOKEN_TTL_SECONDS
        token = issue_game_token(game)
        state.game = game
        self._game_tokens[game["gid"]] = token

    def _touch_game(self, state: RoundState) -> None:
        """라운드 생성 시 라운드 수만 갱신한다."""
        if not state.game:
            return
        self._save_game(state, {"rounds": int(state.game["rounds"]) + 1})

    def _apply_result_to_game(self, state: RoundState, result: DecisionResult) -> None:
        """라운드 확정 결과를 서명된 게임 상태에 반영한다."""
        if not state.game:
            return
        is_sell = result.action in ("SELL", "AUTO_SELL")
        self._save_game(
            state,
            {
                "capital": max(0, int(state.game["capital"]) + result.pnl_krw),
                "days": int(state.game["days"]) + (result.game_days or 1),
                "trades": int(state.game["trades"]) + (1 if is_sell else 0),
                "win_trades": int(state.game["win_trades"]) + (1 if is_sell and result.pnl_krw > 0 else 0),
            },
        )

    async def _get_round(self, round_id: str) -> RoundState:
        """메모리에서 찾고, 없으면 Supabase 스냅샷을 지연 복원한다."""
        now = time.monotonic()
        self._purge(now)
        state = self._rounds.get(round_id)
        if state is not None:
            state.last_accessed_at = now
            return state
        return await self._restore_round(round_id)

    def _purge(self, now: float) -> None:
        expired: list[str] = []
        for rid, state in self._rounds.items():
            ttl = (
                REVEALED_ROUND_TTL_SECONDS
                if state.status == "revealed"
                else ACTIVE_ROUND_IDLE_TTL_SECONDS
            )
            if now - state.last_accessed_at > ttl:
                expired.append(rid)
        for rid in expired:
            self._rounds.pop(rid, None)
            supabase_repo.delete_timing_active_round(rid)

    def _evict_rounds(self, count: int) -> None:
        """종료 라운드를 먼저, 그 다음 오래 접근하지 않은 활성 라운드를 축출한다."""
        if count <= 0:
            return
        ordered = sorted(
            self._rounds,
            key=lambda rid: (
                0 if self._rounds[rid].status == "revealed" else 1,
                self._rounds[rid].last_accessed_at,
            ),
        )
        for rid in ordered[:count]:
            self._rounds.pop(rid, None)
            supabase_repo.delete_timing_active_round(rid)

    def _save_snapshot(self, state: RoundState) -> None:
        """재생성에 필요한 메타데이터만 저장한다(폴링마다 쓰지 않는다)."""
        if not supabase_repo.is_connected() or state.status == "revealed":
            return
        cursor = min(state.cursor, state.end_idx)
        game_token: str | None = None
        if state.game:
            game_token = self._game_tokens.get(state.game["gid"])
            if not game_token:
                game_token = issue_game_token(state.game)
                self._game_tokens[state.game["gid"]] = game_token
        epoch_now = int(time.time())
        supabase_repo.upsert_timing_active_round(
            {
                "round_id": state.round_id,
                "symbol": state.symbol,
                "name": state.name,
                "market": state.market,
                "interval": state.interval,
                "range_period": state.range_period,
                "decision_ts": state.bars[state.decision_idx].time,
                "cursor_ts": state.bars[cursor].time,
                "entry_ts": (
                    state.bars[state.entry_idx].time
                    if state.entry_idx is not None
                    else None
                ),
                "entry_price": state.entry_price,
                "status": state.status,
                "mode": state.mode,
                "speed_ms": state.speed_ms,
                "created_epoch": epoch_now,
                "capital_krw": state.capital_krw,
                "game_token": game_token,
                "expires_at": epoch_now + ROUND_SNAPSHOT_TTL_SECONDS,
            }
        )

    async def _restore_round(self, round_id: str) -> RoundState:
        if not supabase_repo.is_connected():
            raise RoundNotFoundError()
        lock = self._hydration_locks.setdefault(round_id, asyncio.Lock())
        async with lock:
            state = self._rounds.get(round_id)
            if state is not None:
                state.last_accessed_at = time.monotonic()
                return state
            row = supabase_repo.get_timing_active_round(round_id)
            if not row:
                raise RoundNotFoundError()
            if int(row.get("expires_at") or 0) < int(time.time()):
                supabase_repo.delete_timing_active_round(round_id)
                raise RoundNotFoundError()
            restored = await self._state_from_snapshot(round_id, row)
            if restored is None:
                supabase_repo.delete_timing_active_round(round_id)
                raise RoundNotFoundError()
            self._rounds[round_id] = restored
            return restored

    async def _state_from_snapshot(self, round_id: str, row: dict) -> RoundState | None:
        """스냅샷 + Yahoo 차트 1회로 RoundState를 다시 만든다."""
        try:
            status = str(row["status"])
            if status not in ("playing", "long"):
                return None
            symbol = str(row["symbol"])
            market: Market = row["market"]
            interval: Interval = row["interval"]
            cfg = INTERVALS[interval]
            decision_ts = int(row["decision_ts"])
            cursor_ts = int(row["cursor_ts"])
            entry_ts = row.get("entry_ts")
            if status == "long" and entry_ts is None:
                return None
        except (KeyError, TypeError, ValueError):
            return None

        try:
            raw = await self._fetch_raw(symbol, str(row["range_period"]), interval)
            bars = (
                parse_daily_bars(raw, market)
                if interval == "1d"
                else parse_bars(raw, market)
            )
        except Exception as exc:
            logger.warning(f"[timing] 스냅샷 복원용 차트 조회 실패({round_id}, {symbol}): {exc}")
            return None

        index_of = {bar.time: i for i, bar in enumerate(bars)}
        decision_idx = index_of.get(decision_ts)
        cursor = index_of.get(cursor_ts)
        entry_idx = index_of.get(int(entry_ts)) if entry_ts is not None else None
        if (
            decision_idx is None
            or cursor is None
            or decision_idx < 0
            or cursor < decision_idx
            or cursor >= len(bars)
            or (status == "long" and entry_idx is None)
        ):
            return None

        game_token = row.get("game_token")
        game = verify_game_token(game_token)
        if game:
            self._game_tokens[game["gid"]] = game_token  # type: ignore[assignment]
        mode: TimingMode = game["mode"] if game else row["mode"]
        speed_ms = MODE_SPEED_MS[mode] if mode in MODE_SPEED_MS else int(row["speed_ms"])

        daily_bars: list[TimingBar] = []
        if cfg.get("daily_range"):
            try:
                raw_daily = await self._fetch_raw(symbol, cfg["daily_range"], "1d")
                daily_bars = parse_daily_bars(raw_daily, market)
            except Exception as exc:
                logger.warning(f"[timing] 스냅샷 일봉 조회 실패({round_id}): {exc}")

        # 자동 진행 시계를 이어간다. 복원 시점에 cursor까지 흘러간 것처럼 맞춘다.
        now = time.monotonic()
        created_at = now - max(0, cursor - decision_idx) * speed_ms / 1000
        return RoundState(
            round_id=round_id,
            symbol=symbol,
            name=str(row["name"]),
            market=market,
            interval=interval,
            bars=bars,
            daily_bars=daily_bars,
            context_start=max(0, decision_idx - cfg["context"]),
            decision_idx=decision_idx,
            cursor=cursor,
            end_idx=len(bars) - 1,
            created_at=created_at,
            last_accessed_at=now,
            capital_krw=int(row["capital_krw"]),
            status=status,  # type: ignore[arg-type]
            entry_idx=entry_idx,
            entry_price=(
                float(row["entry_price"]) if row.get("entry_price") is not None else None
            ),
            mode=mode,
            speed_ms=speed_ms,
            is_manual=(mode == "manual"),
            game=dict(game) if game else None,
            range_period=str(row["range_period"]),
        )

    def _allowed_idx(self, state: RoundState, now: float) -> int:
        if state.is_manual or state.paused:
            # 수동 모드와 일시정지 중에는 시간이 흐르지 않는다.
            return state.cursor
        # 정지 직전의 소수초 진행도를 유지하기 위해 누적 정지 시간만 뺀다.
        elapsed = max(0.0, now - state.created_at - state.paused_duration)
        steps = int(elapsed * 1000 / state.speed_ms)
        return min(state.decision_idx + steps, state.end_idx)

    def _close_if_finished(self, state: RoundState, idx: int) -> None:
        """마지막 봉까지 왔으면 자동 청산한다 (수동 모드도 데이터 끝에서는 동일)."""
        if idx < state.end_idx or state.status == "revealed":
            return
        action: Literal["AUTO_SELL", "AUTO_PASS"] = (
            "AUTO_SELL" if state.status == "long" else "AUTO_PASS"
        )
        self._finalize(state, action, idx, auto_closed=True)

    def _response(self, state: RoundState, new_bars: list[TimingBar]) -> ViewResponse:
        cursor = min(state.cursor, state.end_idx)
        current = state.bars[cursor]
        week52 = week52_range(state.bars, cursor) if state.interval == "1d" else None
        return ViewResponse(
            status=state.status,
            new_bars=new_bars,
            current_price=round(current.close, 2),
            current_time=relative_label(state.cursor, state.decision_idx),
            elapsed_bars=state.cursor - state.decision_idx,
            remaining_bars=max(0, state.end_idx - state.cursor),
            entry_price=state.entry_price,
            paused=state.paused,
            week52_low=week52[0] if week52 else None,
            week52_high=week52[1] if week52 else None,
            result=state.result,
            game=self._session_of(state),
        )

    def _finalize(
        self,
        state: RoundState,
        action: Literal["SELL", "PASS", "AUTO_SELL", "AUTO_PASS"],
        idx: int,
        auto_closed: bool = False,
        instant: bool = False,
    ) -> DecisionResult:
        price = state.bars[idx].close
        is_sell = action in ("SELL", "AUTO_SELL")
        entry_time = (
            state.bars[state.entry_idx].time
            if is_sell and state.entry_idx is not None
            else None
        )
        result = build_result(
            action=action,
            entry_price=state.entry_price if is_sell else None,
            entry_time=entry_time,
            exit_price=price,
            exit_time=state.bars[idx].time,
            future_bars=state.bars[idx + 1 :],
            capital_krw=state.capital_krw,
            holding_bars=idx - state.entry_idx if is_sell and state.entry_idx is not None else 0,
            auto_closed=auto_closed,
            instant=instant,
            slippage_pct=SLIPPAGE_PCT,
            # 실제로 플레이한 구간만 센다: 라운드 시작(결정 시점)부터 최종 매도·패스·자동청산까지.
            game_days=idx - state.decision_idx + 1,
        )
        result.identity = RoundIdentity(
            symbol=state.symbol,
            name=state.name,
            market=state.market,
            decision_time=state.bars[state.decision_idx].label,
        )
        result.reveal_bars = list(state.bars)
        state.status = "revealed"
        state.result = result
        state.cursor = state.end_idx
        state.last_accessed_at = time.monotonic()
        self._apply_result_to_game(state, result)
        # 종료된 라운드는 복원 대상이 아니다. 남아 있으면 재시작 후 죽은 라운드가 부활한다.
        supabase_repo.delete_timing_active_round(state.round_id)
        return result

    # ── 공개 API ─────────────────────────────────────────────────────
    async def view(self, round_id: str, now: float | None = None) -> ViewResponse:
        """서버 시계 기준 새 봉을 준다. 시간이 다하면 자동 청산하고 해답을 돌려준다."""
        state = await self._get_round(round_id)
        current_now = now if now is not None else time.monotonic()
        if state.status == "revealed":
            return self._response(state, [])

        allowed = self._allowed_idx(state, current_now)
        start = state.cursor + 1
        new_bars = mask_bars(state.bars[start : allowed + 1], start, state.decision_idx)
        state.cursor = allowed

        self._close_if_finished(state, allowed)
        return self._response(state, new_bars)

    async def advance(self, round_id: str) -> ViewResponse:
        """수동 모드에서 다음 봉을 한 개 직접 진행한다."""
        state = await self._get_round(round_id)
        if not state.is_manual:
            raise RoundStateError("자동 진행 라운드에서는 봉을 직접 넘길 수 없어요.")
        if state.status == "revealed":
            return self._response(state, [])

        start = state.cursor + 1
        if start > state.end_idx:
            self._close_if_finished(state, state.cursor)
            return self._response(state, [])

        new_bars = mask_bars(state.bars[start : start + 1], start, state.decision_idx)
        state.cursor = start
        self._close_if_finished(state, start)
        return self._response(state, new_bars)

    async def set_paused(
        self, round_id: str, paused: bool, now: float | None = None
    ) -> ViewResponse:
        """자동 진행 시계를 정지/재개한다. 정지 시 현재 봉까지 먼저 반영한다."""
        state = await self._get_round(round_id)
        if state.is_manual:
            raise RoundStateError("수동 모드에서는 시간이 자동으로 흐르지 않아요.")
        if state.status == "revealed":
            raise RoundAlreadyEndedError()

        current_now = now if now is not None else time.monotonic()
        if paused:
            if state.paused:
                return self._response(state, [])  # 연타해도 정지 시각이 밀리지 않는다.
            # 정지 직전까지 흘러간 봉을 반영해 재개 시 봉이 한꺼번에 점프하지 않게 한다.
            allowed = self._allowed_idx(state, current_now)
            start = state.cursor + 1
            new_bars = mask_bars(state.bars[start : allowed + 1], start, state.decision_idx)
            state.cursor = allowed
            self._close_if_finished(state, allowed)
            if state.status == "revealed":
                return self._response(state, new_bars)
            state.paused = True
            state.paused_at = current_now
            state.paused_duration = 0.0
            # 멈춘 봉을 스냅샷에 남겨 재배포 후 복원에서도 같은 시점에 머문다.
            self._save_snapshot(state)
            return self._response(state, new_bars)

        if not state.paused:
            return self._response(state, [])
        if state.paused_at is not None:
            state.paused_duration += max(0.0, current_now - state.paused_at)
        state.paused = False
        state.paused_at = None
        self._save_snapshot(state)
        return self._response(state, [])

    async def decide(
        self,
        round_id: str,
        action: Literal["BUY", "SELL", "PASS"],
        now: float | None = None,
    ) -> ViewResponse:
        """매수·매도·패스를 처리한다. 매도·패스에서만 미래를 공개한다."""
        state = await self._get_round(round_id)
        if state.status == "revealed":
            raise RoundAlreadyEndedError()
        # 일시정지 중에는 멈춘 차트를 보고 매매하지 않도록 서버에서도 막는다.
        if state.paused:
            raise RoundStateError("일시정지 중에는 매매할 수 없어요. 이어서 보기를 눌러 주세요.")

        current_now = now if now is not None else time.monotonic()
        allowed = self._allowed_idx(state, current_now)
        start = state.cursor + 1
        catchup = mask_bars(state.bars[start : allowed + 1], start, state.decision_idx)
        state.cursor = allowed

        if action == "BUY":
            if state.status != "playing":
                raise RoundStateError("이미 매수했어요. 매도 또는 패스해 주세요.")
            state.status = "long"
            state.entry_idx = allowed
            state.entry_price = round(state.bars[allowed].close, 2)
            # 보유 중 라운드는 재배포 후에도 복원할 수 있도록 스냅샷을 갱신한다.
            self._save_snapshot(state)
            return self._response(state, catchup)

        if action == "SELL":
            if state.status != "long":
                raise RoundStateError("매수한 뒤에 매도할 수 있어요.")
            self._finalize(state, "SELL", allowed)
        else:
            if state.status != "playing":
                raise RoundStateError("보유 중에는 패스할 수 없어요.")
            self._finalize(state, "PASS", allowed)

        return self._response(state, catchup)


    # ── 무로그인 기록 / 리더보드 ────────────────────────────────────
    @staticmethod
    def _period_since(period: LeaderboardPeriod) -> datetime | None:
        """KST 기준 오늘/이번주/이번달 시작 시각. 전체는 None."""
        now = datetime.now(KST)
        midnight = datetime(now.year, now.month, now.day, tzinfo=KST)
        if period == "today":
            return midnight
        if period == "week":
            return midnight - timedelta(days=now.weekday())
        if period == "month":
            return datetime(now.year, now.month, 1, tzinfo=KST)
        return None

    def _rows_for(self, years: ChallengeYears, period: LeaderboardPeriod) -> list[dict]:
        since = self._period_since(period)
        if supabase_repo.is_connected():
            rows = supabase_repo.list_timing_records(years, since.isoformat() if since else None)
            if rows:
                return rows
        cutoff = since.timestamp() if since else None
        local: list[dict] = []
        for row in self._local_records:
            if int(row.get("challenge_years", 0)) != years:
                continue
            if cutoff is not None:
                try:
                    if datetime.fromisoformat(str(row["created_at"])).timestamp() < cutoff:
                        continue
                except ValueError:
                    continue
            local.append(row)
        return local

    @staticmethod
    def _sorted_rows(rows: list[dict]) -> list[dict]:
        """수익률 DESC → 거래 수 DESC → 선착순(created_at ASC)."""
        return sorted(
            rows,
            key=lambda row: (
                -float(row.get("total_return_pct") or 0),
                -int(row.get("trades_count") or 0),
                str(row.get("created_at") or ""),
            ),
        )

    @staticmethod
    def _to_record(row: dict) -> TimingRecord:
        return TimingRecord(
            game_id=str(row["game_id"]),
            nickname=str(row.get("nickname") or normalize_nickname(None)),
            challenge_years=int(row["challenge_years"]),  # type: ignore[arg-type]
            target_days=int(row["target_days"]),
            cumulative_days=int(row["cumulative_days"]),
            speed_mode=str(row["speed_mode"]),  # type: ignore[arg-type]
            initial_capital_krw=int(row["initial_capital_krw"]),
            final_capital_krw=int(row["final_capital_krw"]),
            total_return_pct=float(row["total_return_pct"]),
            benchmark_return_pct=float(row["benchmark_return_pct"]),
            alpha_pct=float(row["alpha_pct"]),
            cagr_pct=float(row["cagr_pct"]),
            excess_cagr_pct=float(row["excess_cagr_pct"]),
            is_win=bool(row["is_win"]),
            tier=str(row["tier"]),  # type: ignore[arg-type]
            rounds_played=int(row.get("rounds_played") or 0),
            trades_count=int(row.get("trades_count") or 0),
            win_trades_count=int(row.get("win_trades_count") or 0),
            created_at=str(row.get("created_at") or ""),
        )

    async def save_record(self, game_token: str, nickname: str) -> RecordResponse:
        """완주한 게임을 기록한다. 서명된 상태만 믿고 수익률은 서버가 다시 계산한다."""
        game = verify_game_token(game_token)
        if game is None:
            raise GameSessionExpiredError()
        years: ChallengeYears = game["years"]
        if int(game["days"]) < int(game["target"]):
            raise ValueError("아직 챌린지를 완주하지 않았어요.")

        gid = game["gid"]
        existing = supabase_repo.get_timing_record(gid)
        if existing is None:
            existing = next((row for row in self._local_records if row["game_id"] == gid), None)
        if existing is not None:
            return RecordResponse(
                record=self._to_record(existing),
                my_rank=self.leaderboard(years, "all", gid).me,
            )

        benchmark = await self.benchmark(years)
        initial = int(game["initial"])
        capital = int(game["capital"])
        total_return = round((capital / initial - 1) * 100, 2) if initial > 0 else 0.0
        is_win = total_return > benchmark.return_pct
        row = {
            "game_id": gid,
            "nickname": normalize_nickname(nickname),
            "challenge_years": years,
            "target_days": int(game["target"]),
            "cumulative_days": int(game["days"]),
            "speed_mode": game["mode"],
            "initial_capital_krw": initial,
            "final_capital_krw": capital,
            "total_return_pct": total_return,
            "benchmark_return_pct": benchmark.return_pct,
            "alpha_pct": round(total_return - benchmark.return_pct, 2),
            "cagr_pct": cagr_pct(total_return, years),
            "excess_cagr_pct": excess_cagr_pct(total_return, benchmark.return_pct, years),
            "is_win": is_win,
            "tier": grade_tier(total_return, benchmark.return_pct, years),
            "rounds_played": int(game["rounds"]),
            "trades_count": int(game["trades"]),
            "win_trades_count": int(game["win_trades"]),
            "created_at": datetime.now(UTC).isoformat(),
        }
        saved = supabase_repo.insert_timing_record(row)
        if saved is None:
            if supabase_repo.is_connected():
                raise RuntimeError("기록을 저장하지 못했어요. 잠시 뒤 다시 시도해 주세요.")
            if len(self._local_records) >= MAX_LOCAL_RECORDS:
                self._local_records.pop(0)
            self._local_records.append(row)
            saved = row
        return RecordResponse(
            record=self._to_record(saved),
            my_rank=self.leaderboard(years, "all", gid).me,
        )

    async def update_nickname(
        self, game_id: str, game_token: str, nickname: str
    ) -> RecordResponse:
        """완주 기록의 닉네임만 수정한다 (토큰의 game_id와 경로가 같아야 한다)."""
        game = verify_game_token(game_token)
        if game is None or game["gid"] != game_id:
            raise GameSessionExpiredError("게임 세션이 일치하지 않아요. 새로고침 뒤 다시 시도해 주세요.")
        name = normalize_nickname(nickname)
        row = supabase_repo.get_timing_record(game_id) if supabase_repo.is_connected() else None
        local = next((item for item in self._local_records if item["game_id"] == game_id), None)
        if row is None and local is None:
            raise ValueError("기록을 찾지 못했어요. 먼저 완주 기록을 남겨 주세요.")
        if local is not None:
            local["nickname"] = name
        if row is not None:
            updated = supabase_repo.update_timing_nickname(game_id, name)
            if updated:
                row = updated
            else:
                row["nickname"] = name
        record = self._to_record(row or local or {})
        return RecordResponse(
            record=record,
            my_rank=self.leaderboard(record.challenge_years, "all", game_id).me,
        )

    def leaderboard(
        self,
        years: ChallengeYears,
        period: LeaderboardPeriod,
        game_id: str | None = None,
    ) -> LeaderboardResponse:
        """기간(1/3/5/10년) × 집계(오늘/주/월/전체) 순위표."""
        rows = self._sorted_rows(self._rows_for(years, period))
        total = len(rows)
        entries = [
            LeaderboardEntry(
                rank=index + 1,
                game_id=str(row["game_id"]),
                nickname=str(row.get("nickname") or normalize_nickname(None)),
                tier=str(row["tier"]),  # type: ignore[arg-type]
                is_win=bool(row["is_win"]),
                total_return_pct=float(row["total_return_pct"]),
                challenge_years=years,
                speed_mode=str(row["speed_mode"]),  # type: ignore[arg-type]
                trades_count=int(row.get("trades_count") or 0),
                cumulative_days=int(row.get("cumulative_days") or 0),
                target_days=int(row.get("target_days") or target_days(years)),
                created_at=str(row.get("created_at") or ""),
                is_mine=game_id is not None and str(row["game_id"]) == game_id,
            )
            for index, row in enumerate(rows[:50])
        ]
        stats = LeaderboardStats(
            count=total,
            avg_return_pct=(
                round(sum(float(row.get("total_return_pct") or 0) for row in rows) / total, 2)
                if total else 0.0
            ),
            win_rate_pct=(
                round(sum(1 for row in rows if bool(row["is_win"])) / total * 100, 1)
                if total else 0.0
            ),
        )
        me: MyRank | None = None
        if game_id:
            for index, row in enumerate(rows):
                if str(row["game_id"]) == game_id:
                    me = MyRank(
                        rank=index + 1,
                        total=total,
                        percentile=math.ceil((index + 1) / total * 100) if total else 0,
                    )
                    break
        return LeaderboardResponse(
            years=years,
            period=period,
            entries=entries,
            stats=stats,
            me=me,
        )


timing_service = TimingService()
