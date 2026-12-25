"""타이밍 연습 라운드 서비스.

서버가 커서와 시계를 소유한다. 클라이언트는 과거 봉만 받고,
매도·패스가 확정된 뒤에만 미래 봉을 받는다. 영속 저장은 하지 않는다.
"""
from __future__ import annotations

import asyncio
import logging
import math
import random
import statistics
import time
import uuid
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Literal
from zoneinfo import ZoneInfo

from app.domains.screener.chart_service import ChartService
from app.domains.timing import ai_player
from app.domains.timing import llm_gate as game_llm_gate
from app.domains.timing.errors import (
    GameSessionExpiredError,
    RoundAlreadyEndedError,
    RoundCreationError,
    RoundNotFoundError,
    RoundStateError,
)
from app.domains.timing.grading import (
    CHALLENGE_YEARS,
    TIERS,
    ChallengeYears,
    cagr_pct,
    excess_cagr_pct,
    grade_tier,
    normalize_nickname,
    target_days,
)
from app.domains.timing.insights import archetype_of, payoff_ratio, percentile_of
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
    MatchGrade,
    MyProfileResponse,
    MyRank,
    NicknameCheckResponse,
    NicknameRecoveryResponse,
    PlayerGroupStat,
    PlayerLevelB,
    PlayerModeStat,
    PlayerRecordPoint,
    PlayerStatsResponse,
    PlayerSummary,
    PlayerTrendPoint,
    PlayerYearStat,
    RankProfile,
    RecordResponse,
    RoundCreated,
    RoundIdentity,
    TierLeaderboardEntry,
    TierLeaderboardResponse,
    TierPreview,
    TierUpdate,
    TimingBar,
    TimingMode,
    TimingRecord,
    ViewResponse,
)
from app.domains.timing.ranking import (
    PlayerRating,
    apply_abandon,
    apply_match,
    band_ceiling,
    band_floor,
    generate_recovery_code,
    is_default_nickname,
    preview_match,
    recovery_hash,
    tier_of_rating,
    verify_recovery_code,
)
from app.domains.timing.ranking import (
    match_grade as grade_of_match,
)
from app.domains.timing.session import (
    PLAY_TIME_BASE,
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
from app.domains.timing.universe import FALLBACK_SYMBOLS, MARKETS, pick_symbol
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
# 결정 요청이 서버에 도착할 때 허용 봉이 클릭 시점보다 최대 이만큼 앞선 체결을
# 클릭 시점에 그려져 있던 봉으로 되감는다(요청 비행 시간 + 차트 스태거 흡수).
# 이보다 과거를 지정하면 허용 봉으로 체결해 소급 매매로 쓰지 못하게 한다.
DECISION_REWIND_BARS = 2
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
# 후보를 직렬로 확인하면 Yahoo 타임아웃만으로 프론트 요청 타임아웃(15초)을 넘겨
# 시작 화면에 갇힌다. 후보를 병렬 배치로 펴고 전체 데드라인 안에서만 시도한다.
ROUND_CANDIDATE_BATCH_SIZE = 4
ROUND_CREATE_TIMEOUT_SECONDS = 12.0
# 스크리너 후보가 모두 실패하면 유동성 좋은 고정 풀에서 몇 개까지 더 시도한다.
MAX_FALLBACK_CANDIDATES = 3
# 전체 차트 조회 호스트당 타임아웃. 호스트 2개를 순차로 보므로 후보당 최대 2배.
CHART_TIMEOUT_SECONDS = 3.0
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
# 라운드 로그도 Supabase 미설정 환경에서 시험할 수 있게 인메모리 폴백을 둔다.
MAX_LOCAL_ROUND_LOGS = 5000
MARKET_LABEL_KO: dict[str, str] = {
    "US": "미국", "KR": "한국", "JP": "일본", "CN": "중국", "HK": "홍콩", "TW": "대만",
    "IN": "인도", "SG": "싱가포르", "AU": "호주", "DE": "독일", "GB": "영국", "FR": "프랑스",
    "CH": "스위스", "NL": "네덜란드", "IT": "이탈리아", "ES": "스페인", "SE": "스웨덴",
    "CA": "캐나다", "BR": "브라질", "MX": "멕시코", "ZA": "남아프리카", "ID": "인도네시아",
    "TR": "튀르키예", "NZ": "뉴질랜드",
}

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
    # AI 플레이어가 판단을 시작한 기준 봉. 재개/중간 토글 시 판단 창을 새로 센다.
    ai_start_idx: int | None = None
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
    # 이번 라운드에서 일시정지를 누른 횟수 (완주 기록의 Level A 지표)
    pause_count: int = 0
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
        self._local_round_logs: list[dict] = []
        # Supabase 미설정 환경에서도 누적 티어 흐름을 시험할 수 있는 인메모리 폴백.
        self._local_players: list[dict] = []
        self._chart = ChartService(timeout=CHART_TIMEOUT_SECONDS)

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
            # httpx 타임아웃류는 str(exc)가 비어 로그가 빈 줄로 남는다. repr로 타입을 남긴다.
            logger.warning(f"[timing] 차트 조회 실패({symbol}, {interval}): {exc!r}")
            raise
        self._raw_cache[key] = (now, raw)
        if len(self._raw_cache) > RAW_CACHE_MAX:
            for old_key in sorted(self._raw_cache, key=lambda k: self._raw_cache[k][0])[:40]:
                self._raw_cache.pop(old_key, None)
        return raw

    async def _prepare_candidate(
        self,
        symbol: str,
        name: str,
        selected_market: Market,
        interval: Interval,
        cfg: dict,
        rng: random.Random | None,
    ) -> tuple[str, str, Market, list[TimingBar], list[TimingBar], int, str]:
        """후보 종목 하나의 차트를 받아 라운드 재료(봉·시작 위치)를 만든다."""
        context_bars = cfg["context"]
        replay_bars = cfg["replay"]
        bars: list[TimingBar] = []
        range_period = cfg["ranges"][0]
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
        return symbol, name, selected_market, bars, daily_bars, start_idx, range_period

    async def _attempt_pick(
        self,
        market: Market | Literal["ANY"],
        interval: Interval,
        cfg: dict,
        rng: random.Random | None,
    ) -> tuple[str, str, Market, list[TimingBar], list[TimingBar], int, str]:
        symbol, name, selected_market = await pick_symbol(market=market, rng=rng)
        try:
            return await self._prepare_candidate(
                symbol, name, selected_market, interval, cfg, rng
            )
        except Exception as exc:
            logger.warning(f"[timing] 라운드 후보 실패({symbol}): {exc!r}")
            raise

    async def _attempt_spec(
        self,
        spec: tuple[str, str, Market],
        interval: Interval,
        cfg: dict,
        rng: random.Random | None,
    ) -> tuple[str, str, Market, list[TimingBar], list[TimingBar], int, str]:
        symbol, name, selected_market = spec
        try:
            return await self._prepare_candidate(
                symbol, name, selected_market, interval, cfg, rng
            )
        except Exception as exc:
            logger.warning(f"[timing] 라운드 후보 실패({symbol}): {exc!r}")
            raise

    async def _first_successful_candidate(
        self, attempts: list, deadline: float
    ):
        """후보 코루틴들을 병렬로 돌려 첫 성공을 반환한다.

        전부 실패하면 마지막 예외를 다시 던지고, 데드라인을 넘기면 TimeoutError를
        던진다. 성공·타임아웃 어느 쪽이든 남은 작업은 취소해 뒤에 남기지 않는다.
        """
        loop = asyncio.get_running_loop()
        tasks = [asyncio.ensure_future(attempt()) for attempt in attempts]
        pending: set[asyncio.Task] = set(tasks)
        last_error: Exception | None = None
        try:
            while pending:
                remaining = deadline - loop.time()
                if remaining <= 0:
                    raise TimeoutError("라운드 생성 시간 초과")
                done, pending = await asyncio.wait(
                    pending,
                    return_when=asyncio.FIRST_COMPLETED,
                    timeout=remaining,
                )
                if not done:
                    raise TimeoutError("라운드 생성 시간 초과")
                for task in done:
                    if task.cancelled():
                        continue
                    exc = task.exception()
                    if exc is None:
                        return task.result()
                    last_error = exc
            if last_error is not None:
                raise last_error
            raise ValueError("후보가 없어요.")
        finally:
            for task in pending:
                task.cancel()
            if pending:
                await asyncio.gather(*pending, return_exceptions=True)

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
        # 후보를 병렬 배치로 확인한다. 직렬로 12개까지 기다리면 후보 실패가
        # 쌓여 프론트 타임아웃을 넘기므로, 전체 데드라인 안에서만 시도한다.
        loop = asyncio.get_running_loop()
        deadline = loop.time() + ROUND_CREATE_TIMEOUT_SECONDS
        last_error: Exception | None = None
        prepared = None

        attempted = 0
        while prepared is None and attempted < MAX_ROUND_CANDIDATES:
            if loop.time() >= deadline:
                break
            batch_size = min(ROUND_CANDIDATE_BATCH_SIZE, MAX_ROUND_CANDIDATES - attempted)
            attempts = [
                (lambda: self._attempt_pick(market, interval, cfg, rng))
                for _ in range(batch_size)
            ]
            try:
                prepared = await self._first_successful_candidate(attempts, deadline)
            except TimeoutError as exc:
                last_error = exc
                break
            except Exception as exc:
                last_error = exc
            attempted += batch_size

        if prepared is None and loop.time() < deadline:
            # 스크리너 후보가 모두 실패하면 유동성 좋은 고정 풀에서 마저 시도한다.
            chooser = rng or random
            for _ in range(MAX_FALLBACK_CANDIDATES):
                if loop.time() >= deadline:
                    break
                fallback_market: Market = (
                    chooser.choice(MARKETS) if market == "ANY" else market  # type: ignore[assignment]
                )
                fb_symbol, fb_name = chooser.choice(FALLBACK_SYMBOLS[fallback_market])
                spec = (fb_symbol, fb_name, fallback_market)
                try:
                    prepared = await self._first_successful_candidate(
                        [(lambda spec=spec: self._attempt_spec(spec, interval, cfg, rng))],
                        deadline,
                    )
                    break
                except TimeoutError as exc:
                    last_error = exc
                    break
                except Exception as exc:
                    last_error = exc

        if prepared is None:
            raise RoundCreationError(
                f"라운드를 만들 종목을 찾지 못했어요: {last_error!r}"
            )
        symbol, name, selected_market, bars, daily_bars, start_idx, range_period = prepared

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

    # ── 누적 티어 헬퍼 ────────────────────────────────────────────────
    @staticmethod
    def _player_rating(row: dict) -> PlayerRating:
        return PlayerRating(
            rating=int(row.get("rating") or 0),
            tier=str(row.get("tier") or tier_of_rating(int(row.get("rating") or 0))),  # type: ignore[arg-type]
            win_streak=int(row.get("win_streak") or 0),
            max_win_streak=int(row.get("max_win_streak") or 0),
            games_played=int(row.get("games_played") or 0),
            wins=int(row.get("wins") or 0),
            demotion_shield=int(row.get("demotion_shield") or 0),
        )

    @staticmethod
    def _rating_changes(state: PlayerRating, row: dict | None = None) -> dict:
        previous_peak = int((row or {}).get("peak_rating") or 0)
        peak_rating = max(previous_peak, state.rating)
        return {
            "rating": state.rating,
            "tier": state.tier,
            "win_streak": state.win_streak,
            "max_win_streak": state.max_win_streak,
            "games_played": state.games_played,
            "wins": state.wins,
            "demotion_shield": state.demotion_shield,
            "peak_rating": peak_rating,
            "peak_tier": tier_of_rating(peak_rating),
        }

    def _find_player_by_client(self, client_id: str | None) -> dict | None:
        if not client_id:
            return None
        row = supabase_repo.get_timing_player_by_client(client_id)
        if row is None:
            row = next((item for item in self._local_players if item.get("client_id") == client_id), None)
        return row

    def _find_player_by_nickname(self, nickname: str) -> dict | None:
        row = supabase_repo.get_timing_player_by_nickname(nickname)
        if row is None:
            target = nickname.casefold()
            row = next(
                (item for item in self._local_players if str(item.get("nickname") or "").casefold() == target),
                None,
            )
        return row

    def _save_player(self, row: dict, changes: dict) -> dict:
        """플레이어 상태를 갱신한다. 연결된 저장소가 없으면 로컬 사본만 갱신한다."""
        is_local = any(item is row for item in self._local_players)
        if is_local:
            row.update(changes)
            return row
        updated = supabase_repo.update_timing_player(str(row["player_id"]), changes)
        if updated:
            row.update(changes)
            return row
        if not supabase_repo.is_connected():
            # DB 연결은 없는데 객체만 넘어온 경우(테스트 더블) 로컬로 편입한다.
            self._local_players.append({**row, **changes})
            return self._local_players[-1]
        row.update(changes)
        return row

    def _create_player(self, nickname: str, client_id: str) -> tuple[dict, str]:
        code = generate_recovery_code()
        row = {
            "player_id": uuid.uuid4().hex,
            "client_id": client_id,
            "nickname": nickname,
            "rating": 0,
            "tier": "브론즈",
            "peak_rating": 0,
            "peak_tier": "브론즈",
            "win_streak": 0,
            "max_win_streak": 0,
            "games_played": 0,
            "wins": 0,
            "demotion_shield": 0,
            "active_game_id": None,
            "active_game_trades": 0,
            "recovery_hash": recovery_hash(code),
        }
        created = supabase_repo.insert_timing_player(row)
        if created is None:
            self._local_players.append(row)
            created = row
        return created, code

    def _all_players(self) -> list[dict]:
        rows = supabase_repo.list_timing_players(100)
        if not rows:
            rows = list(self._local_players)
        return rows

    def _tier_rank(self, player_id: str, rows: list[dict] | None = None) -> int | None:
        ordered = rows if rows is not None else self._all_players()
        ordered = sorted(
            ordered,
            key=lambda row: (-int(row.get("rating") or 0), -int(row.get("wins") or 0)),
        )
        for index, row in enumerate(ordered):
            if str(row.get("player_id")) == player_id:
                return index + 1
        return None

    def _profile_of(self, row: dict | None, recovery_code: str | None = None) -> RankProfile:
        players = self._all_players()
        if row is None:
            bronze_ceiling = band_ceiling("브론즈") or 99
            return RankProfile(
                registered=False,
                tier="브론즈",
                rating=0,
                lp_in_tier=0,
                lp_to_next=bronze_ceiling + 1,
                tier_floor=0,
                tier_rank=None,
                total_players=len(players),
            )
        rating = int(row.get("rating") or 0)
        tier = str(row.get("tier") or tier_of_rating(rating))  # type: ignore[arg-type]
        floor = band_floor(tier)  # type: ignore[arg-type]
        ceiling = band_ceiling(tier)  # type: ignore[arg-type]
        at_risk = floor > 0 and rating == floor and int(row.get("demotion_shield") or 0) == 0
        return RankProfile(
            registered=True,
            nickname=str(row.get("nickname") or ""),
            tier=tier,  # type: ignore[arg-type]
            rating=rating,
            lp_in_tier=max(0, rating - floor),
            lp_to_next=None if ceiling is None else ceiling + 1 - rating,
            tier_floor=floor,
            peak_tier=str(row.get("peak_tier") or tier),  # type: ignore[arg-type]
            win_streak=int(row.get("win_streak") or 0),
            max_win_streak=int(row.get("max_win_streak") or 0),
            games_played=int(row.get("games_played") or 0),
            wins=int(row.get("wins") or 0),
            at_risk=at_risk,
            tier_rank=self._tier_rank(str(row.get("player_id")), players),
            total_players=len(players),
            recovery_code=recovery_code,
        )

    def _tier_update_of(
        self,
        before: PlayerRating,
        outcome,
        row: dict,
        rank: int | None,
    ) -> TierUpdate:
        after = outcome.after
        floor = band_floor(after.tier)
        ceiling = band_ceiling(after.tier)
        return TierUpdate(
            grade=outcome.grade,
            tier_before=before.tier,
            tier_after=after.tier,
            rating_before=before.rating,
            rating_after=after.rating,
            lp_delta=outcome.lp_delta,
            lp_chips=outcome.breakdown.chips(),
            lp_in_tier=max(0, after.rating - floor),
            lp_to_next=None if ceiling is None else ceiling + 1 - after.rating,
            tier_floor=floor,
            total_players=len(self._all_players()),
            win_streak=after.win_streak,
            max_win_streak=after.max_win_streak,
            promoted=outcome.promoted,
            demoted=outcome.demoted,
            at_risk=bool(
                outcome.at_risk
                or (floor > 0 and after.rating == floor and after.demotion_shield == 0)
            ),
            peak_tier=str(row.get("peak_tier") or after.tier),  # type: ignore[arg-type]
            games_played=after.games_played,
            wins=after.wins,
            tier_rank=rank,
        )

    # ── 누적 티어 공개 API ────────────────────────────────────────────
    def nickname_check(self, nickname: str, client_id: str | None = None) -> NicknameCheckResponse:
        """닉네임 사용 가능 여부. 같은 기기의 내 닉네임은 사용 가능으로 본다."""
        name = normalize_nickname(nickname)
        if is_default_nickname(name):
            return NicknameCheckResponse(
                available=False,
                reason="디폴트 닉네임으로는 티어가 쌓이지 않아요. 다른 이름을 입력해 주세요.",
                is_default=True,
            )
        if len(name) < 2:
            return NicknameCheckResponse(
                available=False,
                reason="닉네임은 2자 이상 입력해 주세요.",
            )
        row = self._find_player_by_nickname(name)
        if row is None or str(row.get("client_id") or "") == str(client_id or ""):
            return NicknameCheckResponse(available=True)
        return NicknameCheckResponse(
            available=False,
            reason="이미 사용 중인 닉네임이에요. 다른 이름을 입력해 주세요.",
        )

    def my_profile(self, client_id: str | None) -> MyProfileResponse:
        """이 기기에 연결된 누적 랭크. 미등록 기기는 registered=False."""
        return MyProfileResponse(profile=self._profile_of(self._find_player_by_client(client_id)))

    def tier_leaderboard(
        self, client_id: str | None = None, limit: int = 100
    ) -> TierLeaderboardResponse:
        """누적 LP 기준 티어 순위표."""
        players = sorted(
            self._all_players(),
            key=lambda row: (-int(row.get("rating") or 0), -int(row.get("wins") or 0)),
        )
        entries: list[TierLeaderboardEntry] = []
        for index, row in enumerate(players[: max(1, min(limit, 200))]):
            rating = int(row.get("rating") or 0)
            tier = tier_of_rating(rating)
            floor = band_floor(tier)
            entries.append(
                TierLeaderboardEntry(
                    rank=index + 1,
                    nickname=str(row.get("nickname") or "아무개"),
                    tier=tier,
                    rating=rating,
                    lp_in_tier=max(0, rating - floor),
                    win_streak=int(row.get("win_streak") or 0),
                    games_played=int(row.get("games_played") or 0),
                    wins=int(row.get("wins") or 0),
                    peak_tier=str(row.get("peak_tier") or tier_of_rating(int(row.get("peak_rating") or 0))),  # type: ignore[arg-type]
                    is_mine=bool(client_id) and str(row.get("client_id") or "") == str(client_id),
                )
            )
        return TierLeaderboardResponse(entries=entries, total=len(players))

    def recover_nickname(
        self, nickname: str, recovery_code: str, client_id: str | None = None
    ) -> NicknameRecoveryResponse:
        """복구 코드로 닉네임의 누적 티어를 새 기기에 다시 연결한다."""
        name = normalize_nickname(nickname)
        row = self._find_player_by_nickname(name)
        if row is None or not verify_recovery_code(recovery_code, row.get("recovery_hash")):
            return NicknameRecoveryResponse(
                ok=False,
                message="닉네임 또는 복구 코드가 맞지 않아요.",
            )
        if client_id:
            current = self._find_player_by_client(client_id)
            if current is not None and str(current.get("player_id")) != str(row.get("player_id")):
                return NicknameRecoveryResponse(
                    ok=False,
                    message="이 기기에는 이미 다른 닉네임이 연결돼 있어요. 먼저 그 닉네임을 정리해 주세요.",
                )
            if str(row.get("client_id") or "") != client_id:
                self._save_player(row, {"client_id": client_id})
        return NicknameRecoveryResponse(
            ok=True,
            message="누적 티어를 이 기기에 다시 연결했어요.",
            profile=self._profile_of(row),
        )

    def _pending_preview(
        self,
        before: PlayerRating,
        grade: MatchGrade,
        years: ChallengeYears,
        conflict: bool = False,
    ) -> TierPreview:
        outcome = preview_match(before, grade, years)
        if conflict:
            message = "이미 사용 중인 닉네임이에요. 다른 이름을 정하면 티어를 반영할 수 있어요."
        elif outcome.lp_delta >= 0:
            message = (
                "아무개 상태에서는 티어가 쌓이지 않아요. 닉네임을 정하면 "
                f"이번 판 승리(+{outcome.lp_delta} LP)부터 티어가 이어져요."
            )
        else:
            message = (
                "아무개 상태에서는 티어가 쌓이지 않아요. "
                "닉네임을 정하면 지금부터 티어와 전적이 계속 따라다녀요."
            )
        return TierPreview(
            message=message,
            tier_before=before.tier,
            rating_before=before.rating,
            lp_delta=outcome.lp_delta,
            tier_after=outcome.after.tier,
            grade=grade,
        )

    def _register_active_game(self, client_id: str, game_id: str) -> None:
        """새 챌린지 시작 시 중도 포기 페널티를 적용하고 활성 게임을 갱신한다."""
        row = self._find_player_by_client(client_id)
        if row is None:
            return
        active = row.get("active_game_id")
        if active and active != game_id and int(row.get("active_game_trades") or 0) >= 1:
            after = apply_abandon(self._player_rating(row))
            changes = self._rating_changes(after, row)
            changes.update({"active_game_id": game_id, "active_game_trades": 0})
            self._save_player(row, changes)
        elif active != game_id:
            self._save_player(row, {"active_game_id": game_id, "active_game_trades": 0})

    def _note_game_trade(self, game: dict | None, is_sell: bool) -> None:
        """매도 확정 1건을 활성 게임의 거래 수에 더한다(중도 포기 판정용)."""
        if not game or not is_sell:
            return
        client_id = game.get("client_id")
        gid = game.get("gid")
        if not client_id or not gid:
            return
        row = self._find_player_by_client(client_id)
        if row is None or row.get("active_game_id") != gid:
            return
        self._save_player(row, {"active_game_trades": int(row.get("active_game_trades") or 0) + 1})

    def start_game(
        self, years: ChallengeYears, mode: TimingMode, client_id: str | None = None
    ) -> GameSession:
        """무로그인 챌린지 세션을 만들고 서명된 토큰을 발급한다.

        Level A 집계값도 토큰에 같이 담아, 서버가 계산한 값만 완주 기록으로 저장된다.
        """
        capital = CAPITAL_KRW
        now = int(time.time())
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
            "mdd_pct": 0.0,
            "min_capital": capital,
            "peak_capital": capital,
            "sum_win_pct": 0.0,
            "sum_loss_pct": 0.0,
            "max_win_pct": None,
            "max_loss_pct": None,
            "sum_win_hold_days": 0,
            "sum_loss_hold_days": 0,
            "pass_count": 0,
            "pass_good_count": 0,
            "pass_miss_count": 0,
            "auto_close_count": 0,
            "cur_win_streak": 0,
            "cur_loss_streak": 0,
            "max_win_streak": 0,
            "max_loss_streak": 0,
            "sum_wait_days": 0,
            "pause_count": 0,
            "client_id": client_id,
            "iat": now,
            "exp": now + TOKEN_TTL_SECONDS,
        }
        token = issue_game_token(payload)
        self._game_tokens[payload["gid"]] = token
        if client_id:
            self._register_active_game(client_id, payload["gid"])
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
        items = self._build_benchmarks(bars)
        self._benchmarks_cache = (now, BenchmarksResponse(items=items))
        result = items[CHALLENGE_YEARS.index(years)]
        if years == 10:
            self._benchmark_cache = (now, result)
        return result

    @staticmethod
    def _build_benchmarks(bars: list[TimingBar]) -> list[BenchmarkResponse]:
        """10년 SPY 상승률을 기간마다 같은 연환산(CAGR)으로 나눠 기준을 만든다.

        구간별 실제 수익률을 그대로 쓰면 시작 시점에 따라 5년이 3년보다
        낮게 나오는 등 기간이 길수록 기준이 커진다는 직관과 어긋난다.
        그래서 10년 전체 상승률을 앵커로 삼고, 각 기간의 기준은
        (10년 배수)^(연수/10) - 1 로 통일한다. 10년 기준 자체는
        기존 전체 구간 계산과 동일하다.
        """
        if len(bars) < 2:
            raise ValueError("S&P 500 기준을 만들 일봉이 부족해요.")
        first, last = bars[0], bars[-1]
        if first.close <= 0 or last.close <= 0:
            raise ValueError("S&P 500 기준 시작 가격이 올바르지 않아요.")
        total_multiple = last.close / first.close
        items: list[BenchmarkResponse] = []
        for years in CHALLENGE_YEARS:
            if years == 10:
                start = first
            else:
                cutoff = last.time - years * 365 * 24 * 60 * 60
                index = next((i for i, bar in enumerate(bars) if bar.time >= cutoff), 0)
                start = bars[min(index, len(bars) - 2)]
            items.append(
                BenchmarkResponse(
                    symbol=BENCHMARK_SYMBOL,
                    name="S&P 500",
                    years=years,
                    return_pct=round((total_multiple ** (years / 10) - 1) * 100, 2),
                    start_date=start.label,
                    end_date=last.label,
                )
            )
        return items

    async def benchmarks(self) -> BenchmarksResponse:
        """1/3/5/10년 벤치마크를 한 번의 조회로 모두 만든다."""
        now = time.monotonic()
        cached = self._benchmarks_cache
        if cached and now - cached[0] < BENCHMARKS_CACHE_TTL_SECONDS:
            return cached[1]
        raw = await self._fetch_raw(BENCHMARK_SYMBOL, BENCHMARK_RANGE, "1d")
        bars = parse_daily_bars(raw, "US")
        result = BenchmarksResponse(items=self._build_benchmarks(bars))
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
        # 배포 전에 시작한 v1 판도 갱신되는 순간 v2로 올린다(기존 필드는 그대로).
        game["v"] = TOKEN_VERSION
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
        """라운드 확정 결과를 서명된 게임 상태에 반영한다 (Level A 누적)."""
        if not state.game:
            return
        game = state.game
        is_sell = result.action in ("SELL", "AUTO_SELL")
        is_win = is_sell and result.pnl_krw > 0
        before = int(game.get("capital", CAPITAL_KRW))
        capital = max(0, before + result.pnl_krw)
        peak_before = game.get("peak_capital")
        min_before = game.get("min_capital")
        peak = max(before, capital, int(peak_before) if peak_before is not None else before)
        trough = min(before, capital, int(min_before) if min_before is not None else before)
        mdd = float(game.get("mdd_pct") or 0.0)
        if peak > 0:
            mdd = max(mdd, round((peak - trough) / peak * 100, 2))

        changes: dict = {
            "capital": capital,
            "days": int(game.get("days") or 0) + (result.game_days or 1),
            "trades": int(game.get("trades") or 0) + (1 if is_sell else 0),
            "win_trades": int(game.get("win_trades") or 0) + (1 if is_win else 0),
            "peak_capital": peak,
            "min_capital": trough,
            "mdd_pct": mdd,
            "pause_count": int(game.get("pause_count") or 0) + int(state.pause_count or 0),
            "auto_close_count": int(game.get("auto_close_count") or 0) + (1 if result.auto_closed else 0),
            # 매수 전 관망일: 라운드 시작~확정 사이에서 실제 보유하지 않은 기간.
            "sum_wait_days": int(game.get("sum_wait_days") or 0)
            + max(0, (result.game_days or 0) - (result.holding_bars or 0)),
        }
        state.pause_count = 0  # 라운드당 한 번만 합산한다.

        if is_sell:
            pnl_pct = round(result.pnl_pct, 2)
            hold = int(result.holding_bars or 0)
            if is_win:
                changes["sum_win_pct"] = round(float(game.get("sum_win_pct") or 0.0) + pnl_pct, 2)
                changes["max_win_pct"] = max(float(game.get("max_win_pct") or 0.0), pnl_pct)
                changes["sum_win_hold_days"] = int(game.get("sum_win_hold_days") or 0) + hold
                streak = int(game.get("cur_win_streak") or 0) + 1
                changes["cur_win_streak"] = streak
                changes["cur_loss_streak"] = 0
                changes["max_win_streak"] = max(int(game.get("max_win_streak") or 0), streak)
            else:
                changes["sum_loss_pct"] = round(float(game.get("sum_loss_pct") or 0.0) + pnl_pct, 2)
                prev_loss = game.get("max_loss_pct")
                changes["max_loss_pct"] = (
                    min(float(prev_loss), pnl_pct) if prev_loss is not None else pnl_pct
                )
                changes["sum_loss_hold_days"] = int(game.get("sum_loss_hold_days") or 0) + hold
                streak = int(game.get("cur_loss_streak") or 0) + 1
                changes["cur_loss_streak"] = streak
                changes["cur_win_streak"] = 0
                changes["max_loss_streak"] = max(int(game.get("max_loss_streak") or 0), streak)
        else:
            changes["pass_count"] = int(game.get("pass_count") or 0) + 1
            if result.tone == "good":
                changes["pass_good_count"] = int(game.get("pass_good_count") or 0) + 1
            elif result.tone == "miss":
                changes["pass_miss_count"] = int(game.get("pass_miss_count") or 0) + 1
        self._save_game(state, changes)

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
            logger.warning(f"[timing] 스냅샷 복원용 차트 조회 실패({round_id}, {symbol}): {exc!r}")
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
            entry_time=(
                PLAY_TIME_BASE + state.entry_idx if state.entry_idx is not None else None
            ),
            paused=state.paused,
            week52_low=week52[0] if week52 else None,
            week52_high=week52[1] if week52 else None,
            result=state.result,
            game=self._session_of(state),
        )

    @staticmethod
    def _ma_gap(bars: list[TimingBar], idx: int, period: int, price: float) -> float | None:
        """진입가가 N이평선 대비 몇 % 위/아래인지 (양수=돌파 매수)."""
        if idx + 1 < period:
            return None
        window = bars[idx - period + 1 : idx + 1]
        if not window:
            return None
        ma = sum(bar.close for bar in window) / len(window)
        return round((price / ma - 1) * 100, 2) if ma > 0 else None

    def _round_log_row(self, state: RoundState, result: DecisionResult, exit_idx: int) -> dict:
        """해답 공개 시점에 서버가 이미 들고 있는 값만으로 Level B 로그를 만든다."""
        bars = state.bars
        decision_idx = state.decision_idx
        entry_idx = state.entry_idx
        is_sell = result.action in ("SELL", "AUTO_SELL") and entry_idx is not None
        entry_price = state.entry_price if is_sell else None

        week52_pos: float | None = None
        ma20_gap: float | None = None
        ma120_gap: float | None = None
        mfe_pct: float | None = None
        mae_pct: float | None = None
        if entry_price and entry_idx is not None:
            ma20_gap = self._ma_gap(bars, entry_idx, 20, entry_price)
            ma120_gap = self._ma_gap(bars, entry_idx, 120, entry_price)
            week52 = week52_range(bars, entry_idx) if state.interval == "1d" else None
            if week52 and week52[1] > week52[0]:
                week52_pos = round(
                    min(100.0, max(0.0, (entry_price - week52[0]) / (week52[1] - week52[0]) * 100)),
                    2,
                )
            held = bars[entry_idx : exit_idx + 1]
            if held and entry_price > 0:
                mfe_pct = round((max(bar.high for bar in held) / entry_price - 1) * 100, 2)
                mae_pct = round((min(bar.low for bar in held) / entry_price - 1) * 100, 2)

        trend_pct: float | None = None
        vol_pct: float | None = None
        ref_idx = max(0, decision_idx - 60)
        if decision_idx > ref_idx and bars[ref_idx].close > 0:
            trend_pct = round((bars[decision_idx].close / bars[ref_idx].close - 1) * 100, 2)
        vol_start = max(1, decision_idx - 19)
        returns = [
            (bars[i].close / bars[i - 1].close - 1) * 100
            for i in range(vol_start, decision_idx + 1)
            if bars[i - 1].close > 0
        ]
        if len(returns) >= 2:
            vol_pct = round(statistics.pstdev(returns), 2)

        game = state.game
        capital_after = (
            int(game.get("capital") or 0) if game else max(0, state.capital_krw + result.pnl_krw)
        )
        return {
            "round_id": state.round_id,
            "game_id": str(game.get("gid")) if game else "free-play",
            "round_seq": int(game.get("rounds") or 0) if game else 0,
            "symbol": state.symbol,
            "market": state.market,
            "decision_date": bars[decision_idx].label,
            "action": result.action,
            "pnl_pct": round(result.pnl_pct, 2),
            "pnl_krw": result.pnl_krw,
            "capital_after": capital_after,
            "entry_week52_pos": week52_pos,
            "entry_ma20_gap_pct": ma20_gap,
            "entry_ma120_gap_pct": ma120_gap,
            "context_trend_60d_pct": trend_pct,
            "context_vol_20d_pct": vol_pct,
            "mfe_pct": mfe_pct,
            "mae_pct": mae_pct,
            "post_best_pct": result.best_return_pct,
            "post_worst_pct": result.worst_return_pct,
            "wait_bars": max(0, entry_idx - decision_idx) if is_sell and entry_idx is not None else 0,
            "holding_bars": int(result.holding_bars or 0),
            "game_days": int(result.game_days or 0),
            "tone": result.tone,
            "auto_closed": bool(result.auto_closed),
        }

    def _save_round_log(self, state: RoundState, result: DecisionResult, exit_idx: int) -> None:
        """한 라운드 로그를 저장한다. 실패해도 게임 진행에는 영향을 주지 않는다."""
        try:
            row = self._round_log_row(state, result, exit_idx)
        except Exception as exc:  # 로그 계산이 망가져도 해답 공개는 막지 않는다.
            logger.warning(f"[timing] 라운드 로그 생성 실패 ({state.round_id}): {exc}")
            return
        if supabase_repo.insert_timing_round_log(row) is None and not supabase_repo.is_connected():
            if len(self._local_round_logs) >= MAX_LOCAL_ROUND_LOGS:
                self._local_round_logs.pop(0)
            self._local_round_logs.append(row)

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
        self._note_game_trade(state.game, is_sell)
        self._save_round_log(state, result, idx)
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
            state.pause_count += 1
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
        elapsed_bars: int | None = None,
    ) -> ViewResponse:
        """매수·매도·패스를 처리한다. 매도·패스에서만 미래를 공개한다.

        체결 봉은 요청 도착 시점의 허용 봉이 기본이지만, 클라이언트가 클릭 시점에
        실제로 본 봉(elapsed_bars)이 허용 봉보다 최대 DECISION_REWIND_BARS 뒤처지면
        그 봉으로 체결한다. 비행 시간과 차트 스태거가 겹쳐도 체감이 1~2턴 밀리지 않게 한다.
        수동 모드는 시계가 멈춰 있어 항상 현재 커서 봉으로 체결한다.
        """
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

        exec_idx = allowed
        if elapsed_bars is not None and not state.is_manual:
            intended = state.decision_idx + elapsed_bars
            if allowed - DECISION_REWIND_BARS <= intended <= allowed:
                exec_idx = intended

        if action == "BUY":
            if state.status != "playing":
                raise RoundStateError("이미 매수했어요. 매도 또는 패스해 주세요.")
            state.status = "long"
            state.entry_idx = exec_idx
            state.entry_price = round(state.bars[exec_idx].close, 2)
            # 보유 중 라운드는 재배포 후에도 복원할 수 있도록 스냅샷을 갱신한다.
            self._save_snapshot(state)
            return self._response(state, catchup)

        if action == "SELL":
            if state.status != "long":
                raise RoundStateError("매수한 뒤에 매도할 수 있어요.")
            if state.entry_idx is not None:
                exec_idx = max(exec_idx, state.entry_idx)
            self._finalize(state, "SELL", exec_idx)
        else:
            if state.status != "playing":
                raise RoundStateError("보유 중에는 패스할 수 없어요.")
            self._finalize(state, "PASS", exec_idx)

        return self._response(state, catchup)

    @staticmethod
    def _attach_ai(
        resp: ViewResponse,
        action: str,
        prob: float | None,
        exp_ret: float | None,
        llm_info: dict | None = None,
        *,
        model_id: str | None = None,
        expected_ret_5d_pct: float | None = None,
        prob_up_5d: float | None = None,
        prob_win_compound: float | None = None,
        expected_log_ret_pct: float | None = None,
    ) -> ViewResponse:
        resp.ai_action = action
        resp.ai_model = model_id
        resp.ai_prob_profit_20d = round(prob, 4) if prob is not None else None
        resp.ai_expected_ret_20d_net = round(exp_ret, 4) if exp_ret is not None else None
        resp.ai_prob_up_5d = round(prob_up_5d, 4) if prob_up_5d is not None else None
        resp.ai_expected_ret_5d_pct = (
            round(expected_ret_5d_pct, 4) if expected_ret_5d_pct is not None else None
        )
        resp.ai_prob_win_compound = (
            round(prob_win_compound, 4) if prob_win_compound is not None else None
        )
        resp.ai_expected_log_ret_pct = (
            round(expected_log_ret_pct, 4) if expected_log_ret_pct is not None else None
        )
        if llm_info is not None:
            resp.ai_llm_verdict = str(llm_info.get("verdict") or "") or None
            resp.ai_llm_trace = [str(x) for x in (llm_info.get("trace") or [])][:4]
        return resp

    async def ai_step(self, round_id: str, now: float | None = None) -> ViewResponse:
        """AI 플레이어 한 번의 판단. 보이는 봉만으로 모델이 매수/매도/대기를 정한다.

        자동 모드에서는 서버 시계 기준으로 커서를 전진시킨 뒤 판단하고,
        수동 모드에서는 봉 한 개를 넘긴 뒤 판단한다. 실제 체결은 기존 decide 경로를
        그대로 타므로 슬리피지와 정산 규칙이 사람 플레이와 동일하다.
        """
        state = await self._get_round(round_id)
        if state.status == "revealed":
            return self._attach_ai(self._response(state, []), "REVEALED", None, None)
        if state.paused:
            raise RoundStateError("일시정지 중에는 AI도 매매할 수 없어요. 이어서 보기를 눌러 주세요.")
        if state.interval != "1d":
            raise RoundStateError("AI 플레이어는 일봉 라운드에서만 사용할 수 있어요.")
        selected_model = ai_player.selected_ai_model()
        if selected_model == "compound":
            bundle = ai_player.load_compound_bundle()
        elif selected_model == "ratio5":
            bundle = ai_player.load_ratio_bundle()
        else:
            bundle = ai_player.ensure_available()

        current_now = now if now is not None else time.monotonic()
        first_ai_step = state.ai_start_idx is None
        if first_ai_step:
            # AI를 켜기 전 사람이 이미 여러 봉을 넘겼어도 판단 창은 AI 시작 시점부터 센다.
            state.ai_start_idx = state.cursor
        catchup: list[TimingBar] = []
        if state.is_manual:
            start = state.cursor + 1
            if start > state.end_idx:
                self._close_if_finished(state, state.cursor)
                resp = self._response(state, [])
                action = state.result.action if state.result else "WAIT"
                return self._attach_ai(resp, action, None, None, model_id=bundle.model_id)
            catchup = mask_bars(state.bars[start : start + 1], start, state.decision_idx)
            state.cursor = start
            self._close_if_finished(state, start)
        else:
            allowed = self._allowed_idx(state, current_now)
            if first_ai_step and allowed - 1 > state.ai_start_idx:
                # 자동 모드에서 AI 토글 전 흘러간 시계가 판단 창을 소진하지 않게 현재 봉부터 센다.
                state.ai_start_idx = allowed - 1
            start = state.cursor + 1
            catchup = mask_bars(state.bars[start : allowed + 1], start, state.decision_idx)
            state.cursor = allowed
            self._close_if_finished(state, allowed)

        if state.status == "revealed":
            resp = self._response(state, catchup)
            action = state.result.action if state.result else "REVEALED"
            return self._attach_ai(resp, action, None, None, model_id=bundle.model_id)

        holding = state.status == "long"
        current_close = state.bars[state.cursor].close
        pnl_pct: float | None = None
        held_bars = 0
        if holding and state.entry_price and state.entry_idx is not None:
            pnl_pct = (current_close / state.entry_price - 1.0) * 100.0
            held_bars = state.cursor - state.entry_idx

        visible = state.bars[: state.cursor + 1]
        cache_key = f"{round_id}:{state.cursor}:{state.entry_idx}"
        elapsed_bars = max(0, state.cursor - (state.ai_start_idx if state.ai_start_idx is not None else state.decision_idx))
        if selected_model == "compound":
            # compound_lgbm은 진입 시 48피처 복리·승률로 판단하고, 보유 중에는 익절 상한 없이 손절/트레일링으로 청산한다.
            drawdown_from_peak_pct: float | None = None
            if holding and state.entry_price and state.entry_idx is not None:
                peak_close = max(
                    [float(state.entry_price)]
                    + [float(bar.close) for bar in state.bars[state.entry_idx : state.cursor + 1]]
                )
                if peak_close > 0:
                    drawdown_from_peak_pct = (current_close / peak_close - 1.0) * 100.0
            comp_detail = await asyncio.to_thread(
                ai_player.compound_detail_for_bars, bundle, visible, f"compound:{cache_key}"
            )
            pred_log_ret_pct = float(comp_detail["pred_log_ret_pct"])
            prob_win = float(comp_detail["prob_win"])
            action = ai_player.compound_policy_action(
                pred_log_ret_pct,
                prob_win,
                holding=holding,
                pnl_pct=pnl_pct,
                drawdown_from_peak_pct=drawdown_from_peak_pct,
                buy_log_ret_threshold=bundle.buy_log_ret_threshold,
                buy_prob_threshold=bundle.buy_prob_threshold,
                stop_loss_pct=bundle.stop_loss_pct,
                trail_stop_pct=bundle.trail_stop_pct,
            )
            if action in ("BUY", "SELL", "PASS"):
                resp = await self.decide(round_id, action, now=current_now)  # type: ignore[arg-type]
                return self._attach_ai(
                    resp,
                    action,
                    None,
                    None,
                    model_id=bundle.model_id,
                    prob_win_compound=prob_win,
                    expected_log_ret_pct=pred_log_ret_pct,
                )
            return self._attach_ai(
                self._response(state, catchup),
                "WAIT",
                None,
                None,
                model_id=bundle.model_id,
                prob_win_compound=prob_win,
                expected_log_ret_pct=pred_log_ret_pct,
            )
        if selected_model == "ratio5":
            # ratio5_lgbm은 5일 기대수익률(%)과 상승 확률(승률)만 쓰는 별도 정책이라 기존 LLM 감사/RL 게이트를 거치지 않는다.
            ratio_detail = await asyncio.to_thread(
                ai_player.ratio_detail_for_bars, bundle, visible, f"ratio:{cache_key}"
            )
            pred_5d_pct = float(ratio_detail["pred_5d_pct"])
            prob_up_5d = float(ratio_detail["prob_up_5d"])
            action = ai_player.ratio_policy_action(pred_5d_pct, prob_up_5d, holding=holding)
            if action in ("BUY", "SELL", "PASS"):
                resp = await self.decide(round_id, action, now=current_now)  # type: ignore[arg-type]
                return self._attach_ai(
                    resp,
                    action,
                    None,
                    None,
                    model_id=bundle.model_id,
                    expected_ret_5d_pct=pred_5d_pct,
                    prob_up_5d=prob_up_5d,
                )
            return self._attach_ai(
                self._response(state, catchup),
                "WAIT",
                None,
                None,
                model_id=bundle.model_id,
                expected_ret_5d_pct=pred_5d_pct,
                prob_up_5d=prob_up_5d,
            )
        detail = await asyncio.to_thread(ai_player.scores_detail_for_bars, bundle, visible, cache_key)
        prob, exp_ret = float(detail["prob"]), float(detail["exp_ret"])
        profit_protect_due = ai_player.profit_protect_due(
            prob, exp_ret, pnl_pct=pnl_pct, held_bars=held_bars
        )
        action = ai_player.policy_action(
            prob,
            exp_ret,
            holding=holding,
            pnl_pct=pnl_pct,
            held_bars=held_bars,
            elapsed_bars=elapsed_bars,
            buy_prob_threshold=bundle.buy_prob_threshold,
            seg_days=detail.get("seg_days"),
            weak_streak=int(detail.get("weak_streak", 0)),
            min_hold_bars=ai_player.MIN_HOLD_BARS,
            sell_streak_need=ai_player.SELL_STREAK_NEED,
            buy_exp_gate=True,
            buy_min_seg_days=ai_player.TIMING_BUY_MIN_SEG_DAYS,
            profit_protect=True,
            profit_protect_min_pct=ai_player.PROFIT_PROTECT_MIN_PROFIT_PCT,
            profit_protect_min_hold=ai_player.PROFIT_PROTECT_MIN_HOLD_BARS,
        )
        # RL 정책이 활성화(TIMING_AI_POLICY=rl)되어 있으면 규칙 대신 RL 행동을 쓴다.
        rl_bundle = ai_player.load_rl_policy()
        if rl_bundle is not None:
            action, _rl_buy_prob = await asyncio.to_thread(
                ai_player.rl_action_for_bars,
                rl_bundle,
                visible,
                holding=holding,
                entry_price=float(state.entry_price or 0.0),
                held_bars=held_bars,
                elapsed_bars=elapsed_bars,
                cache_key=cache_key,
            )
        profit_protect_sell = rl_bundle is None and holding and action == "SELL" and profit_protect_due
        # LLM 감사 게이트(TIMING_LLM_GATE=1): BUY/SELL 후보에서 감사+IR을 거쳐 실행을 정한다.
        # 하드 매도(손절·익절·만료·흐름 꺾임 이익 보호)는 게이트를 거치지 않고, 감사 실패·타임아웃은 퀀트 단독 유지.
        # 보유 중이고 퀀트가 아직 WAIT이지만 약신호가 연속이면 선제 점검해 SELL_OK일 때만 매도.
        # 차단된 BUY를 WAIT로 내리면 다음 봉에 신호가 잔존하는 한 재평가되며 (buy_ok 우선),
        # 신호가 사라지면 기존 결정 창 규칙대로 PASS된다.
        llm_info: dict | None = None
        weak_streak = int(detail.get("weak_streak", 0))
        if game_llm_gate.enabled():
            hard_sell = action == "SELL" and game_llm_gate.is_hard_sell(
                pnl_pct, held_bars, profit_protect=profit_protect_sell
            )
            proactive = action == "WAIT" and game_llm_gate.proactive_sell_due(
                holding=holding,
                weak_streak=weak_streak,
                held_bars=held_bars,
                pnl_pct=pnl_pct,
            )
            if (action in ("BUY", "SELL") and not hard_sell) or proactive:
                rs_20d = detail.get("rs_20d")
                quant = {
                    "prob": prob,
                    "exp_ret": exp_ret,
                    "seg_days": detail.get("seg_days"),
                    "seg_cum_pct": detail.get("seg_cum_pct"),
                    "ret_20d": detail.get("ret_20d"),
                    "rs_20d": rs_20d,
                    "rs_20d_pct": (float(rs_20d) * 100.0) if rs_20d is not None else None,
                    "vol_60d": detail.get("vol_60d"),
                    "weak_streak": weak_streak,
                    "held_bars": held_bars,
                    "segments": ai_player.segment_sequence_for_bars(visible),
                }
                llm_info = await game_llm_gate.audit_decision(
                    quant=quant,
                    held=holding,
                    pnl_pct=pnl_pct,
                    buy_threshold=bundle.buy_prob_threshold,
                    cache_key=cache_key,
                )
                verdict = str(llm_info.get("verdict", "ABSTAIN"))
                if proactive:
                    action = game_llm_gate.apply_proactive_verdict(action, verdict)
                else:
                    action = game_llm_gate.apply_verdict(action, verdict, hard_sell=hard_sell)
        if action in ("BUY", "SELL", "PASS"):
            resp = await self.decide(round_id, action, now=current_now)  # type: ignore[arg-type]
            return self._attach_ai(resp, action, prob, exp_ret, llm_info, model_id=bundle.model_id)
        return self._attach_ai(
            self._response(state, catchup), "WAIT", prob, exp_ret, llm_info, model_id=bundle.model_id
        )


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
            mdd_pct=float(row.get("mdd_pct") or 0.0),
            min_capital_krw=(
                int(row["min_capital_krw"]) if row.get("min_capital_krw") is not None else None
            ),
            peak_capital_krw=(
                int(row["peak_capital_krw"]) if row.get("peak_capital_krw") is not None else None
            ),
            sum_win_pct=float(row.get("sum_win_pct") or 0.0),
            sum_loss_pct=float(row.get("sum_loss_pct") or 0.0),
            max_win_pct=float(row["max_win_pct"]) if row.get("max_win_pct") is not None else None,
            max_loss_pct=float(row["max_loss_pct"]) if row.get("max_loss_pct") is not None else None,
            sum_win_hold_days=int(row.get("sum_win_hold_days") or 0),
            sum_loss_hold_days=int(row.get("sum_loss_hold_days") or 0),
            archetype=row.get("archetype"),
            pass_count=int(row.get("pass_count") or 0),
            pass_good_count=int(row.get("pass_good_count") or 0),
            pass_miss_count=int(row.get("pass_miss_count") or 0),
            auto_close_count=int(row.get("auto_close_count") or 0),
            max_win_streak=int(row.get("max_win_streak") or 0),
            max_loss_streak=int(row.get("max_loss_streak") or 0),
            sum_wait_days=int(row.get("sum_wait_days") or 0),
            pause_count=int(row.get("pause_count") or 0),
            play_duration_sec=(
                int(row["play_duration_sec"]) if row.get("play_duration_sec") is not None else None
            ),
            client_id=row.get("client_id"),
        )

    def _record_response(
        self, row: dict, years: ChallengeYears, game_id: str
    ) -> RecordResponse:
        """기존 기록을 응답으로 변환한다. 티어 반영 내역이 있으면 함께 돌려준다."""
        tier_update: TierUpdate | None = None
        if bool(row.get("tier_applied")) and row.get("rating_after") is not None:
            before = PlayerRating(
                rating=int(row.get("rating_before") or 0),
                tier=str(row.get("tier_before") or row.get("tier") or "브론즈"),  # type: ignore[arg-type]
            )
            after = PlayerRating(
                rating=int(row.get("rating_after") or 0),
                tier=str(row.get("tier") or "브론즈"),  # type: ignore[arg-type]
            )
            grade = str(row.get("match_grade") or "승리")
            tier_update = TierUpdate(
                grade=grade,  # type: ignore[arg-type]
                tier_before=before.tier,
                tier_after=after.tier,
                rating_before=before.rating,
                rating_after=after.rating,
                lp_delta=int(row.get("lp_delta") or 0),
                win_streak=int(row.get("win_streak") or 0),
                max_win_streak=int(row.get("max_win_streak") or 0),
                promoted=bool(row.get("promoted")),
                demoted=bool(row.get("demoted")),
                at_risk=bool(row.get("at_risk")),
            )
        return RecordResponse(
            record=self._to_record(row),
            my_rank=self.leaderboard(years, "all", game_id).me,
            tier_update=tier_update,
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
            return self._record_response(existing, years, gid)

        benchmark = await self.benchmark(years)
        initial = int(game["initial"])
        capital = int(game["capital"])
        total_return = round((capital / initial - 1) * 100, 2) if initial > 0 else 0.0
        excess = excess_cagr_pct(total_return, benchmark.return_pct, years)
        is_win = total_return > benchmark.return_pct
        grade = grade_of_match(is_win, excess, total_return)

        # 닉네임을 등록한 기기면 기존 랭크가 이어진다. 디폴트면 티어 반영을 보류한다.
        player_row = self._find_player_by_client(game.get("client_id"))
        name = normalize_nickname(nickname)
        effective_name = str(player_row.get("nickname")) if player_row else name
        is_default = is_default_nickname(effective_name)
        tier_update: TierUpdate | None = None
        pending_preview: TierPreview | None = None
        recovery_code: str | None = None
        ranking_fields: dict = {
            "player_id": None,
            "match_grade": grade,
            "rating_before": 0,
            "rating_after": 0,
            "lp_delta": 0,
            "tier_applied": False,
        }
        if not is_default:
            conflict = False
            if player_row is None:
                conflict = self._find_player_by_nickname(effective_name) is not None
                if not conflict and game.get("client_id"):
                    player_row, recovery_code = self._create_player(effective_name, str(game["client_id"]))
            if player_row is not None:
                before = self._player_rating(player_row)
                outcome = apply_match(before, grade, years)
                changes = self._rating_changes(outcome.after, player_row)
                changes.update({"active_game_id": None, "active_game_trades": 0})
                updated = self._save_player(player_row, changes)
                player_id = str(updated.get("player_id") or "")
                ranking_fields.update(
                    player_id=updated.get("player_id"),
                    rating_before=before.rating,
                    rating_after=outcome.after.rating,
                    lp_delta=outcome.lp_delta,
                    tier_applied=True,
                    promoted=outcome.promoted,
                    demoted=outcome.demoted,
                    at_risk=outcome.at_risk,
                    win_streak=outcome.after.win_streak,
                    max_win_streak=outcome.after.max_win_streak,
                    tier_before=before.tier,
                )
                tier_update = self._tier_update_of(
                    before, outcome, updated, self._tier_rank(player_id)
                )
            else:
                pending_preview = self._pending_preview(PlayerRating(), grade, years, conflict=True)
        else:
            pending_preview = self._pending_preview(PlayerRating(), grade, years)

        row = {
            "game_id": gid,
            "nickname": effective_name,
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
            # ── Level A: 서명된 게임 상태에서 그대로 옮긴다 ──
            "mdd_pct": float(game.get("mdd_pct") or 0.0),
            "min_capital_krw": int(game.get("min_capital") if game.get("min_capital") is not None else initial),
            "peak_capital_krw": int(game.get("peak_capital") if game.get("peak_capital") is not None else initial),
            "sum_win_pct": float(game.get("sum_win_pct") or 0.0),
            "sum_loss_pct": float(game.get("sum_loss_pct") or 0.0),
            "max_win_pct": game.get("max_win_pct"),
            "max_loss_pct": game.get("max_loss_pct"),
            "sum_win_hold_days": int(game.get("sum_win_hold_days") or 0),
            "sum_loss_hold_days": int(game.get("sum_loss_hold_days") or 0),
            "archetype": archetype_of(
                int(game.get("win_trades") or 0),
                max(0, int(game.get("trades") or 0) - int(game.get("win_trades") or 0)),
                float(game.get("sum_win_hold_days") or 0),
                float(game.get("sum_loss_hold_days") or 0),
            ),
            "pass_count": int(game.get("pass_count") or 0),
            "pass_good_count": int(game.get("pass_good_count") or 0),
            "pass_miss_count": int(game.get("pass_miss_count") or 0),
            "auto_close_count": int(game.get("auto_close_count") or 0),
            "max_win_streak": int(game.get("max_win_streak") or 0),
            "max_loss_streak": int(game.get("max_loss_streak") or 0),
            "sum_wait_days": int(game.get("sum_wait_days") or 0),
            "pause_count": int(game.get("pause_count") or 0),
            "play_duration_sec": max(0, int(time.time()) - int(game.get("iat") or time.time())),
            "client_id": game.get("client_id"),
            **ranking_fields,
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
            tier_update=tier_update,
            pending_tier_preview=pending_preview,
            recovery_code=recovery_code,
        )

    async def update_nickname(
        self, game_id: str, game_token: str, nickname: str
    ) -> RecordResponse:
        """닉네임을 등록·변경하고, 보류된 티어를 1회만 소급 반영한다."""
        game = verify_game_token(game_token)
        if game is None or game["gid"] != game_id:
            raise GameSessionExpiredError("게임 세션이 일치하지 않아요. 새로고침 뒤 다시 시도해 주세요.")
        name = normalize_nickname(nickname)
        if is_default_nickname(name):
            raise ValueError("디폴트 닉네임은 사용할 수 없어요. 다른 이름을 입력해 주세요.")
        if len(name) < 2:
            raise ValueError("닉네임은 2자 이상 입력해 주세요.")

        row = supabase_repo.get_timing_record(game_id) if supabase_repo.is_connected() else None
        local = next((item for item in self._local_records if item["game_id"] == game_id), None)
        base = row or local
        if base is None:
            raise ValueError("기록을 찾지 못했어요. 먼저 완주 기록을 남겨 주세요.")
        source: dict = row or local or {}  # type: ignore[assignment]

        client_id = str(game.get("client_id") or source.get("client_id") or f"rec-{game_id}")
        player = self._find_player_by_client(client_id)
        recovery_code: str | None = None
        if player is None:
            taken = self._find_player_by_nickname(name)
            if taken is not None and str(taken.get("client_id")) != client_id:
                raise ValueError("이미 사용 중인 닉네임이에요. 다른 이름을 입력해 주세요.")
            player, recovery_code = self._create_player(name, client_id)
        elif str(player.get("nickname") or "").casefold() != name.casefold():
            taken = self._find_player_by_nickname(name)
            if taken is not None and str(taken.get("player_id")) != str(player.get("player_id")):
                raise ValueError("이미 사용 중인 닉네임이에요. 다른 이름을 입력해 주세요.")
            player = self._save_player(player, {"nickname": name})

        changes: dict = {"nickname": name}
        tier_update: TierUpdate | None = None
        if not bool(source.get("tier_applied")):
            years = int(source.get("challenge_years") or 3)  # type: ignore[arg-type]
            grade = str(source.get("match_grade") or "")
            if grade not in ("압승", "대승", "우수", "승리", "석패", "패배", "완패"):
                grade = grade_of_match(
                    bool(source.get("is_win")),
                    float(source.get("excess_cagr_pct") or 0),
                    float(source.get("total_return_pct") or 0),
                )
            before = self._player_rating(player)
            outcome = apply_match(before, grade, years)  # type: ignore[arg-type]
            updated = self._save_player(player, self._rating_changes(outcome.after, player))
            player_id = str(updated.get("player_id") or "")
            changes.update(
                player_id=updated.get("player_id"),
                match_grade=grade,
                rating_before=before.rating,
                rating_after=outcome.after.rating,
                lp_delta=outcome.lp_delta,
                tier_applied=True,
                promoted=outcome.promoted,
                demoted=outcome.demoted,
                at_risk=outcome.at_risk,
                win_streak=outcome.after.win_streak,
                max_win_streak=outcome.after.max_win_streak,
                tier_before=before.tier,
            )
            tier_update = self._tier_update_of(
                before, outcome, updated, self._tier_rank(player_id)
            )
        else:
            tier_update = self._record_response(source, int(source.get("challenge_years") or 3), game_id).tier_update  # type: ignore[arg-type]

        for target in (row, local):
            if target is not None:
                target.update(changes)
        if row is not None:
            saved = supabase_repo.update_timing_record_ranking(game_id, changes) or row
        else:
            saved = local or {}
        return RecordResponse(
            record=self._to_record(saved),
            my_rank=self.leaderboard(int(source.get("challenge_years") or 3), "all", game_id).me,  # type: ignore[arg-type]
            tier_update=tier_update,
            recovery_code=recovery_code,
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

    # ── 닉네임별 공개 통계 ──────────────────────────────────────────
    @staticmethod
    def _point_of(row: dict) -> PlayerRecordPoint:
        played = int(row.get("rounds_played") or 0)
        trades = int(row.get("trades_count") or 0)
        return PlayerRecordPoint(
            game_id=str(row["game_id"]),
            created_at=str(row.get("created_at") or ""),
            years=int(row["challenge_years"]),  # type: ignore[arg-type]
            total_return_pct=float(row.get("total_return_pct") or 0),
            excess_cagr_pct=float(row.get("excess_cagr_pct") or 0),
            trades_count=trades,
            rounds_played=played,
            participation_pct=round(trades / played * 100, 1) if played > 0 else 0.0,
            tier=str(row.get("tier") or "브론즈"),  # type: ignore[arg-type]
            is_win=bool(row.get("is_win")),
        )

    @staticmethod
    def _group_stats(logs: list[dict], key_of) -> list[PlayerGroupStat]:
        groups: dict[str, list[dict]] = {}
        for log in logs:
            key = key_of(log)
            if key is None:
                continue
            groups.setdefault(str(key), []).append(log)
        result: list[PlayerGroupStat] = []
        for label, items in groups.items():
            wins = sum(1 for item in items if float(item.get("pnl_pct") or 0) > 0)
            avg_pnl = sum(float(item.get("pnl_pct") or 0) for item in items) / len(items)
            result.append(
                PlayerGroupStat(
                    label=label,
                    rounds=len(items),
                    wins=wins,
                    win_rate_pct=round(wins / len(items) * 100, 1),
                    avg_pnl_pct=round(avg_pnl, 2),
                )
            )
        return sorted(result, key=lambda item: (-item.rounds, item.label))

    def player_stats(self, nickname: str, years: int | None = None) -> PlayerStatsResponse:
        """닉네임으로 완주 기록을 모아 공개 프로필 통계를 만든다 (로그인 없음)."""
        name = normalize_nickname(nickname)
        rows: list[dict] = []
        if supabase_repo.is_connected():
            rows = supabase_repo.list_timing_records_by_nickname(name, 200)
        if not rows:
            rows = [
                dict(row)
                for row in self._local_records
                if str(row.get("nickname") or normalize_nickname(None)) == name
            ]
        if years is not None:
            rows = [row for row in rows if int(row.get("challenge_years") or 0) == years]
        rows.sort(key=lambda row: str(row.get("created_at") or ""))
        count = len(rows)

        def total(key: str) -> float:
            return sum(float(row.get(key) or 0) for row in rows)

        wins = sum(1 for row in rows if bool(row.get("is_win")))
        avg_excess = round(total("excess_cagr_pct") / count, 2) if count else 0.0
        best_tier = next(
            (tier for tier in TIERS if any(str(row.get("tier")) == tier for row in rows)), None
        )
        win_trades = int(total("win_trades_count"))
        loss_trades = max(0, int(total("trades_count")) - win_trades)
        payoff = payoff_ratio(win_trades, loss_trades, total("sum_win_pct"), total("sum_loss_pct"))
        dodge = total("pass_good_count") + total("pass_miss_count")
        mdd_values = [float(row["mdd_pct"]) for row in rows if row.get("mdd_pct")]
        level_a_count = sum(
            1
            for row in rows
            if row.get("archetype")
            or row.get("sum_win_pct") is not None
            or int(row.get("pass_count") or 0) > 0
        )

        # 전체 유저의 연환산 초과수익률과 비교한 상위 위치.
        all_excess = [
            float(row.get("excess_cagr_pct") or 0)
            for year in CHALLENGE_YEARS
            for row in self._rows_for(year, "all")
        ] or [float(row.get("excess_cagr_pct") or 0) for row in rows]
        percentile = max(1, 100 - percentile_of(all_excess, avg_excess)) if count else None

        summary = PlayerSummary(
            records=count,
            wins=wins,
            win_rate_pct=round(wins / count * 100, 1) if count else 0.0,
            best_tier=best_tier,  # type: ignore[arg-type]
            recent_tier=str(rows[-1].get("tier")) if rows else None,  # type: ignore[arg-type]
            best_return_pct=round(max((float(row.get("total_return_pct") or 0) for row in rows), default=0), 2),
            avg_excess_cagr_pct=avg_excess,
            percentile=percentile,
            total_trades=int(total("trades_count")),
            payoff_ratio=payoff,
            archetype=archetype_of(
                win_trades,
                loss_trades,
                total("sum_win_hold_days"),
                total("sum_loss_hold_days"),
            )
            if level_a_count
            else None,
            mdd_pct=round(max(mdd_values), 2) if mdd_values else None,
            pass_dodge_rate_pct=round(total("pass_good_count") / dodge * 100, 1) if dodge else None,
            level_a_count=level_a_count,
        )

        trend: list[PlayerTrendPoint] = []
        for index, row in enumerate(rows):
            recent = rows[max(0, index - 4) : index + 1]
            trend.append(
                PlayerTrendPoint(
                    created_at=str(row.get("created_at") or ""),
                    years=int(row["challenge_years"]),  # type: ignore[arg-type]
                    total_return_pct=float(row.get("total_return_pct") or 0),
                    excess_cagr_pct=float(row.get("excess_cagr_pct") or 0),
                    rolling_avg_pct=round(
                        sum(float(item.get("excess_cagr_pct") or 0) for item in recent) / len(recent),
                        2,
                    ),
                )
            )

        modes: list[PlayerModeStat] = []
        for mode in ("1s", "3s", "5s", "manual"):
            items = [row for row in rows if str(row.get("speed_mode")) == mode]
            if not items:
                continue
            mode_wins = sum(1 for item in items if bool(item.get("is_win")))
            modes.append(
                PlayerModeStat(
                    mode=mode,  # type: ignore[arg-type]
                    records=len(items),
                    wins=mode_wins,
                    win_rate_pct=round(mode_wins / len(items) * 100, 1),
                    avg_excess_cagr_pct=round(
                        sum(float(item.get("excess_cagr_pct") or 0) for item in items) / len(items), 2
                    ),
                )
            )

        year_stats: list[PlayerYearStat] = []
        for year in CHALLENGE_YEARS:
            items = [row for row in rows if int(row.get("challenge_years") or 0) == year]
            if not items:
                continue
            year_wins = sum(1 for item in items if bool(item.get("is_win")))
            tiers: dict[str, int] = {}
            for item in items:
                tier = str(item.get("tier") or "브론즈")
                tiers[tier] = tiers.get(tier, 0) + 1
            year_stats.append(
                PlayerYearStat(
                    years=year,
                    records=len(items),
                    wins=year_wins,
                    win_rate_pct=round(year_wins / len(items) * 100, 1),
                    avg_return_pct=round(
                        sum(float(item.get("total_return_pct") or 0) for item in items) / len(items), 2
                    ),
                    tiers=tiers,
                )
            )

        points = [self._point_of(row) for row in rows]
        game_ids = [str(row["game_id"]) for row in rows[-100:]]
        logs: list[dict] = []
        if supabase_repo.is_connected() and game_ids:
            logs = supabase_repo.list_timing_round_logs(game_ids)
        if not logs:
            wanted = set(game_ids)
            logs = [dict(log) for log in self._local_round_logs if log.get("game_id") in wanted]

        trades = [log for log in logs if str(log.get("action")) in ("SELL", "AUTO_SELL")]
        mfe_values = [float(log["mfe_pct"]) for log in trades if log.get("mfe_pct") is not None]
        mae_values = [float(log["mae_pct"]) for log in trades if log.get("mae_pct") is not None]
        avg_mfe = sum(mfe_values) / len(mfe_values) if mfe_values else None
        avg_mae = sum(mae_values) / len(mae_values) if mae_values else None
        avg_realized = (
            sum(float(log.get("pnl_pct") or 0) for log in trades) / len(trades) if trades else None
        )
        capture = (
            round(avg_realized / avg_mfe * 100, 1)
            if avg_mfe is not None and avg_mfe > 0 and avg_realized is not None
            else None
        )
        level_b = PlayerLevelB(
            rounds=len(logs),
            avg_mfe_pct=round(avg_mfe, 2) if avg_mfe is not None else None,
            avg_mae_pct=round(avg_mae, 2) if avg_mae is not None else None,
            capture_ratio_pct=capture,
            markets=self._group_stats(
                logs, lambda log: MARKET_LABEL_KO.get(str(log.get("market")), str(log.get("market") or ""))
            ),
            contexts=self._group_stats(
                logs,
                lambda log: (
                    "상승장"
                    if float(log.get("context_trend_60d_pct") or 0) >= 1
                    else "하락장"
                    if float(log.get("context_trend_60d_pct") or 0) <= -1
                    else "횡보장"
                )
                if log.get("context_trend_60d_pct") is not None
                else None,
            ),
        )
        note: str | None = None
        if count and level_a_count == 0:
            note = "예전에 남긴 기록이라 세부 매매 지표가 없어요. 다음 완주부터 쌓여요."
        rank_profile = self._profile_of(self._find_player_by_nickname(name)) if count else None
        return PlayerStatsResponse(
            nickname=name,
            summary=summary,
            trend=trend,
            modes=modes,
            years=year_stats,
            scatter=points,
            recent=list(reversed(points[-8:])),
            level_b=level_b,
            rank_profile=rank_profile,
            note=note,
        )


timing_service = TimingService()
