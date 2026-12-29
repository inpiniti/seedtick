"""Yahoo 차트 원본 → 타이밍 연습용 봉 변환 및 랜덤 시점 선택."""
from __future__ import annotations

import random
from datetime import datetime
from zoneinfo import ZoneInfo

from app.domains.timing.models import TimingBar

MARKET_TIMEZONE = {
    "US": "America/New_York", "KR": "Asia/Seoul", "JP": "Asia/Tokyo",
    "CN": "Asia/Shanghai", "HK": "Asia/Hong_Kong", "TW": "Asia/Taipei",
    "IN": "Asia/Kolkata", "SG": "Asia/Singapore", "AU": "Australia/Sydney",
    "DE": "Europe/Berlin", "GB": "Europe/London", "FR": "Europe/Paris",
    "CH": "Europe/Zurich", "NL": "Europe/Amsterdam", "IT": "Europe/Rome",
    "ES": "Europe/Madrid", "SE": "Europe/Stockholm", "CA": "America/Toronto",
    "BR": "America/Sao_Paulo", "MX": "America/Mexico_City", "ZA": "Africa/Johannesburg",
    "ID": "Asia/Jakarta", "TR": "Europe/Istanbul", "NZ": "Pacific/Auckland",
}
REGULAR_HOURS = {
    # (시작 시, 시작 분, 종료 시, 종료 분) — 분봉 정규장 필터용.
    "US": (9, 30, 16, 0), "KR": (9, 0, 15, 30), "JP": (9, 0, 15, 30),
    "CN": (9, 30, 15, 0), "HK": (9, 30, 16, 0), "TW": (9, 0, 13, 30),
    "IN": (9, 15, 15, 30), "SG": (9, 0, 17, 0), "AU": (10, 0, 16, 0),
    "DE": (9, 0, 17, 30), "GB": (8, 0, 16, 30), "FR": (9, 0, 17, 30),
    "CH": (9, 0, 17, 30), "NL": (9, 0, 17, 30), "IT": (9, 0, 17, 30),
    "ES": (9, 0, 17, 30), "SE": (9, 0, 17, 30), "CA": (9, 30, 16, 0),
    "BR": (10, 0, 17, 0), "MX": (8, 30, 15, 0), "ZA": (9, 0, 17, 0),
    "ID": (9, 0, 16, 0), "TR": (10, 0, 18, 0), "NZ": (10, 0, 17, 0),
}


def _timezone(raw: dict, market: str) -> ZoneInfo:
    result = ((raw.get("chart") or {}).get("result") or [{}])[0]
    meta = result.get("meta") or {}
    fallback = MARKET_TIMEZONE.get(market, "UTC")
    name = str(meta.get("exchangeTimezoneName") or fallback)
    try:
        return ZoneInfo(name)
    except Exception:
        return ZoneInfo(fallback)


def _raw_series(raw: dict) -> tuple[list[int], dict]:
    result = ((raw.get("chart") or {}).get("result") or [{}])[0]
    timestamps = [int(ts) for ts in (result.get("timestamp") or [])]
    indicators = result.get("indicators") or {}
    quote = (indicators.get("quote") or [{}])[0]
    return timestamps, quote


def _to_float(value: object) -> float | None:
    try:
        return float(value)  # type: ignore[arg-type]
    except (TypeError, ValueError):
        return None


def parse_bars(raw: dict, market: str) -> list[TimingBar]:
    """분봉 원본을 정규장 시간대 봉으로 정제한다 (시간대/서머타임 포함)."""
    timestamps, quote = _raw_series(raw)
    tz = _timezone(raw, market)
    start_h, start_m, end_h, end_m = REGULAR_HOURS.get(market, (0, 0, 24, 0))
    opens = quote.get("open") or []
    highs = quote.get("high") or []
    lows = quote.get("low") or []
    closes = quote.get("close") or []
    volumes = quote.get("volume") or []

    bars: list[TimingBar] = []
    for i, ts in enumerate(timestamps):
        values = (
            _to_float(opens[i]) if i < len(opens) else None,
            _to_float(highs[i]) if i < len(highs) else None,
            _to_float(lows[i]) if i < len(lows) else None,
            _to_float(closes[i]) if i < len(closes) else None,
        )
        if any(value is None for value in values):
            continue
        local = datetime.fromtimestamp(ts, tz)
        minutes = local.hour * 60 + local.minute
        if not (start_h * 60 + start_m) <= minutes < (end_h * 60 + end_m):
            continue
        open_v, high_v, low_v, close_v = values
        bars.append(
            TimingBar(
                time=ts,
                label=local.strftime("%Y-%m-%d %H:%M"),
                open=float(open_v),
                high=float(high_v),
                low=float(low_v),
                close=float(close_v),
                volume=int(_to_float(volumes[i]) or 0) if i < len(volumes) else 0,
            )
        )
    return bars


def parse_daily_bars(raw: dict, market: str) -> list[TimingBar]:
    """120일 일봉 컨텍스트. label을 'YYYY-MM-DD'로 두어 프론트가 영업일 축으로 쓴다."""
    timestamps, quote = _raw_series(raw)
    tz = _timezone(raw, market)
    opens = quote.get("open") or []
    highs = quote.get("high") or []
    lows = quote.get("low") or []
    closes = quote.get("close") or []
    volumes = quote.get("volume") or []

    bars: list[TimingBar] = []
    for i, ts in enumerate(timestamps):
        values = (
            _to_float(opens[i]) if i < len(opens) else None,
            _to_float(highs[i]) if i < len(highs) else None,
            _to_float(lows[i]) if i < len(lows) else None,
            _to_float(closes[i]) if i < len(closes) else None,
        )
        if any(value is None for value in values):
            continue
        local = datetime.fromtimestamp(ts, tz)
        open_v, high_v, low_v, close_v = values
        bars.append(
            TimingBar(
                time=ts,
                label=local.strftime("%Y-%m-%d"),
                open=float(open_v),
                high=float(high_v),
                low=float(low_v),
                close=float(close_v),
                volume=int(_to_float(volumes[i]) or 0) if i < len(volumes) else 0,
            )
        )
    return bars


def relative_label(index: int, anchor: int, prefix: str = "T") -> str:
    """결정 시점을 0으로 두고 상대 라벨을 만든다 (T-120, T+3, 지금)."""
    delta = index - anchor
    if delta == 0:
        return "지금" if prefix == "T" else f"{prefix}0"
    return f"{prefix}{delta:+d}"


PLAY_TIME_BASE = 1_000_000
# 52주(달력 365일) 가격 범위. 일중 고가·저가 기준으로 계산한다.
WEEK52_SECONDS = 365 * 24 * 60 * 60


def mask_bars(
    bars: list[TimingBar],
    start_index: int,
    anchor: int,
    prefix: str = "T",
) -> list[TimingBar]:
    """실제 날짜·시각과 epoch를 모두 가린 복사본을 반환한다.

    결정 전 응답에는 상대 라벨과 인덱스 기반 가짜 시간만 실린다.
    """
    return [
        bar.model_copy(
            update={
                "label": relative_label(start_index + i, anchor, prefix),
                "time": PLAY_TIME_BASE + start_index + i,
            }
        )
        for i, bar in enumerate(bars)
    ]


def pick_start_index(
    total_bars: int,
    context_bars: int,
    replay_bars: int,
    rng: random.Random | None = None,
    latest_start: int | None = None,
) -> int:
    """과거 context_bars 확보 + 미래 replay_bars 이상 남는 지점을 랜덤 선택.

    latest_start를 주면 해답에 보여줄 미래 구간이 너무 짧아지지 않게 상단을 제한한다.
    """
    if total_bars < context_bars + replay_bars + 1:
        raise ValueError("봉이 부족해 랜덤 시점을 고를 수 없어요.")
    upper = total_bars - replay_bars - 1
    if latest_start is not None:
        upper = min(upper, latest_start)
    if upper < context_bars:
        raise ValueError("랜덤 시점을 고할 구간이 부족해요.")
    chooser = rng or random
    return chooser.randint(context_bars, upper)


def first_52w_index(bars: list[TimingBar]) -> int | None:
    """첫 봉부터 365일 이상 경과해 52주 구간을 온전히 만들 수 있는 첫 인덱스."""
    if not bars:
        return None
    threshold = bars[0].time + WEEK52_SECONDS
    for index, bar in enumerate(bars):
        if bar.time >= threshold:
            return index
    return None


def week52_range(bars: list[TimingBar], idx: int) -> tuple[float, float] | None:
    """idx 시점 기준 최근 365일의 (최저가, 최고가).

    봉이 진행되면 52주 전 고점·저점이 기간 만료로 빠지는 것까지 반영된다.
    """
    if idx < 0 or idx >= len(bars):
        return None
    cutoff = bars[idx].time - WEEK52_SECONDS
    low: float | None = None
    high: float | None = None
    for i in range(idx, -1, -1):
        bar = bars[i]
        if bar.time < cutoff:
            break
        low = bar.low if low is None else min(low, bar.low)
        high = bar.high if high is None else max(high, bar.high)
    if low is None or high is None:
        return None
    return round(low, 2), round(high, 2)
