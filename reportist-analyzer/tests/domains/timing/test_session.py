"""Yahoo 원본 파싱·정규장 필터·랜덤 시점 선택 테스트."""
import random
from datetime import datetime
from zoneinfo import ZoneInfo

from app.domains.timing.session import parse_bars, parse_daily_bars, pick_start_index

ET = ZoneInfo("America/New_York")


def make_raw(timestamps: list[int]) -> dict:
    closes = [100.0 + index for index in range(len(timestamps))]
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
                                "high": [close + 1 for close in closes],
                                "low": [close - 1 for close in closes],
                                "close": closes,
                                "volume": [100] * len(closes),
                            }
                        ]
                    },
                }
            ]
        }
    }


def test_parse_bars_filters_extended_hours():
    base = datetime(2026, 12, 2, 9, 0, tzinfo=ET)
    stamps = [
        base.timestamp(),
        datetime(2026, 12, 2, 9, 30, tzinfo=ET).timestamp(),
        datetime(2026, 12, 2, 10, 0, tzinfo=ET).timestamp(),
        datetime(2026, 12, 2, 16, 0, tzinfo=ET).timestamp(),
        datetime(2026, 12, 2, 16, 30, tzinfo=ET).timestamp(),
    ]
    bars = parse_bars(make_raw(stamps), "US")
    assert [bar.label for bar in bars] == ["2026-12-02 09:30", "2026-12-02 10:00"]
    assert bars[0].time == int(stamps[1])


def test_parse_daily_bars_uses_business_day_label():
    stamp = int(datetime(2026, 12, 2, 9, 30, tzinfo=ET).timestamp())
    bars = parse_daily_bars(make_raw([stamp]), "US")
    assert bars[0].label == "2026-12-02"


def test_global_market_uses_its_own_timezone_and_hours():
    """ meta에 시간대가 없어도 시장별 기본 시간대·정규장을 쓴다. """
    jst = ZoneInfo("Asia/Tokyo")
    stamps = [
        int(datetime(2026, 12, 2, 8, 0, tzinfo=jst).timestamp()),
        int(datetime(2026, 12, 2, 9, 0, tzinfo=jst).timestamp()),
        int(datetime(2026, 12, 2, 15, 30, tzinfo=jst).timestamp()),
    ]
    raw = make_raw(stamps)
    raw["chart"]["result"][0]["meta"] = {}

    minute_bars = parse_bars(raw, "JP")
    assert [bar.label for bar in minute_bars] == ["2026-12-02 09:00"]

    daily_bars = parse_daily_bars(raw, "JP")
    assert daily_bars[0].label == "2026-12-02"


def test_pick_start_index_respects_bounds():
    rng = random.Random(42)
    for _ in range(50):
        idx = pick_start_index(1000, 120, 150, rng=rng)
        assert 120 <= idx <= 849

    limited = pick_start_index(1000, 120, 150, rng=rng, latest_start=300)
    assert 120 <= limited <= 300


def test_pick_start_index_rejects_short_series():
    try:
        pick_start_index(200, 120, 150, rng=random.Random(1))
    except ValueError:
        return
    raise AssertionError("봉이 부족한데 예외가 발생하지 않았어요.")
