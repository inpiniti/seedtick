from __future__ import annotations

import pickle
from pathlib import Path
from typing import Any

import numpy as np
import pandas as pd
import pytest

from persistent_lab.projects.timing_sim import (
    PolicySeries,
    _play_episode,
    build_policy_series,
    coerce_days,
    simulate_challenge,
    simulate_seed,
)
from persistent_lab.types import EvaluationError

BASE_CFG: dict[str, Any] = {
    "sell_streak": 3,
    "min_hold": 5,
    "exp_gate": True,
    "exp_min": 0.0,
    "momentum_only": False,
    "min_seg_days": 3,
    "trail_pct": None,
    "sell_thr": 0.42,
}


def _load_fixture(data_dir: Path) -> tuple[dict[str, Any], dict[str, float]]:
    with (data_dir / "model" / "v5_cache_4000.pkl").open("rb") as fh:
        cache = pickle.load(fh)["cache"]
    spy_df = pd.read_parquet(data_dir / "spy_daily.parquet")
    spy = {
        str(d)[:10]: float(c)
        for d, c in zip(spy_df["date"].astype(str), spy_df["close"], strict=False)
    }
    return cache, spy


def _tiny_series(
    n: int = 400,
    *,
    prob: float = 0.0,
    exp: float = 0.0,
    closes: np.ndarray | None = None,
    days: np.ndarray | None = None,
) -> PolicySeries:
    if days is None:
        dates = pd.bdate_range("2022-01-03", periods=n)
        days = coerce_days(dates.to_numpy())
    if closes is None:
        closes = np.full(n, 100.0, dtype=np.float64)
    day_strings = [str(np.datetime64(int(d), "D"))[:10] for d in days.tolist()]
    return PolicySeries(
        symbol="TEST",
        days=days,
        day_strings=day_strings,
        closes=np.asarray(closes, dtype=np.float64),
        prob=np.full(n, prob, dtype=np.float64),
        exp=np.full(n, exp, dtype=np.float64),
        seg_dir=np.ones(n, dtype=np.float64),
        seg_days=np.full(n, 10.0, dtype=np.float64),
        bad=np.zeros(n, dtype=bool),
    )


def test_coerce_days_handles_numeric_and_datetime() -> None:
    dates = pd.bdate_range("2024-01-02", periods=5).to_numpy()
    expected = dates.astype("datetime64[D]").astype(np.int64)
    assert np.array_equal(coerce_days(expected.astype(np.int32)), expected)
    assert np.array_equal(coerce_days(expected.astype(np.int64)), expected)
    assert np.array_equal(coerce_days(dates), expected)
    assert np.array_equal(coerce_days(pd.bdate_range("2024-01-02", periods=5)), expected)


def test_build_policy_series_filters_and_validates() -> None:
    cache: dict[str, dict[str, Any]] = {
        "B": {
            "days": np.array([1, 2, 3], dtype=np.int32),
            "closes": np.array([10.0, 11.0, 12.0], dtype=np.float32),
            "probs": {
                "V5_OLD": np.array([0.2, 0.4, 0.6], dtype=np.float32),
                "NEW2_X": np.array([0.1, 0.2, 0.3], dtype=np.float32),
            },
            "exp": np.array([0.01, 0.01, 0.01], dtype=np.float32),
            "exp_new": np.array([0.05, 0.06, 0.07], dtype=np.float32),
            "seg_dir": np.array([1, -1, 1], dtype=np.int8),
            "seg_days": np.array([1, 2, 3], dtype=np.int16),
            "bad": np.array([False, True, False]),
        },
        "A": {
            "days": np.array([1, 2, 3], dtype=np.int32),
            "closes": np.array([5.0, 6.0, 7.0], dtype=np.float32),
            "probs": {"V5_OLD": np.array([0.5, 0.5, 0.5], dtype=np.float32)},
            "exp": np.array([0.0, 0.0, 0.0], dtype=np.float32),
            "seg_dir": np.array([1, 1, 1], dtype=np.int8),
            "seg_days": np.array([1, 1, 1], dtype=np.int16),
            "bad": np.array([False, False, False]),
        },
    }
    all_series = build_policy_series(cache, "V5_OLD")
    assert [s.symbol for s in all_series] == ["A", "B"]
    assert all_series[0].day_strings[-1] == str(np.datetime64(3, "D"))
    only_b = build_policy_series(cache, "V5_OLD", ["B", "MISSING"])
    assert [s.symbol for s in only_b] == ["B"]
    new2 = build_policy_series(cache, "NEW2_X", ["B"])[0]
    assert np.array_equal(new2.exp, cache["B"]["exp_new"])
    old_exp = build_policy_series(cache, "V5_OLD", ["B"])[0]
    assert np.array_equal(old_exp.exp, cache["B"]["exp"])

    with pytest.raises(EvaluationError):
        build_policy_series(cache, "MISSING")
    bad_cache = {"X": {**cache["A"], "closes": np.array([1.0, 2.0])}}
    with pytest.raises(EvaluationError):
        build_policy_series(bad_cache, "V5_OLD")


def test_play_episode_pass_and_buy_paths() -> None:
    nowait = _tiny_series(prob=0.0, exp=0.0)
    passed = _play_episode(nowait, 240, cfg=BASE_CFG, threshold=0.5)
    assert passed == {
        "steps": 6,
        "bought": False,
        "equity": 1.0,
        "end_index": 245,
    }

    n = 400
    days = coerce_days(pd.bdate_range("2022-01-03", periods=n).to_numpy())
    closes = 100.0 * np.power(1.01, np.arange(n))
    rising = _tiny_series(n, prob=1.0, exp=0.1, closes=closes, days=days)
    bought = _play_episode(rising, 240, cfg=BASE_CFG, threshold=0.5)
    assert bought["bought"] is True
    assert bought["equity"] > 1.2
    assert bought["steps"] < 60
    assert 240 < bought["end_index"] < 240 + 60

    falling = _tiny_series(n, prob=1.0, exp=0.1, closes=100.0 * np.power(0.99, np.arange(n)), days=days)
    stopped = _play_episode(falling, 240, cfg=BASE_CFG, threshold=0.5)
    assert stopped["bought"] is True
    assert stopped["equity"] < 1.0
    assert stopped["steps"] < 60


def test_play_episode_records_completed_trade_and_live_prefix() -> None:
    n = 400
    days = coerce_days(pd.bdate_range("2022-01-03", periods=n).to_numpy())
    closes = 100.0 * np.power(1.01, np.arange(n))
    rising = _tiny_series(n, prob=1.0, exp=0.1, closes=closes, days=days)

    outcome = _play_episode(
        rising,
        240,
        cfg=BASE_CFG,
        threshold=0.5,
        record_path=True,
    )

    trade = outcome["trade"]
    assert trade["symbol"] == "TEST"
    assert trade["entry_day"] == rising.day_strings[240]
    assert trade["exit_day"] == rising.day_strings[outcome["end_index"]]
    assert trade["holding_days"] == len(trade["path"])
    assert 1 <= trade["holding_days"] <= 60
    assert trade["net_return"] == pytest.approx(outcome["equity"] - 1.0)
    assert trade["path"][0]["elapsed_days"] == 1
    assert trade["path"][-1]["elapsed_days"] == trade["holding_days"]
    assert trade["path"][-1]["unrealized_return"] == pytest.approx(trade["net_return"])


def test_play_episode_caps_trade_duration_at_sixty_bars() -> None:
    series = _tiny_series(n=500, prob=1.0, exp=0.1)

    outcome = _play_episode(
        series,
        240,
        cfg=BASE_CFG,
        threshold=0.5,
        record_path=True,
    )

    assert outcome["trade"]["holding_days"] == 60


def test_collect_chronological_trades_keeps_each_ticker_sequence_separate() -> None:
    from persistent_lab.projects.timing_sim import collect_chronological_trades

    n = 420
    days = coerce_days(pd.bdate_range("2022-01-03", periods=n).to_numpy())
    rising = 100.0 * np.power(1.01, np.arange(n))
    series = [
        _tiny_series(n, prob=1.0, exp=0.1, closes=rising, days=days),
        PolicySeries(
            **{
                **_tiny_series(n, prob=1.0, exp=0.1, closes=rising, days=days).__dict__,
                "symbol": "OTHER",
            }
        ),
    ]

    trades = collect_chronological_trades(series, cfg=BASE_CFG, threshold=0.5)

    assert {trade["symbol"] for trade in trades} == {"TEST", "OTHER"}
    for symbol in ("TEST", "OTHER"):
        symbol_trades = [trade for trade in trades if trade["symbol"] == symbol]
        assert len(symbol_trades) >= 2
        assert [trade["entry_day"] for trade in symbol_trades] == sorted(
            trade["entry_day"] for trade in symbol_trades
        )
        assert all(
            left["exit_day"] < right["entry_day"]
            for left, right in zip(symbol_trades, symbol_trades[1:], strict=False)
        )


def test_simulate_challenge_deterministic_and_metrics(
    synthetic_timing_dir: Path,
) -> None:
    cache, spy = _load_fixture(synthetic_timing_dir)
    symbols = sorted(cache)[:3]
    series = build_policy_series(cache, "V5_OLD", symbols)
    kwargs = {
        "cfg": BASE_CFG,
        "threshold": 0.47,
        "seeds": 2,
        "spy": spy,
        "eval_start": "2023-11-19",
        "seed_offset": 5000,
    }
    first = simulate_challenge(series, **kwargs)
    second = simulate_challenge(series, **kwargs)
    assert first == second
    assert first["seeds_n"] == 2
    assert len(first["seed_results"]) == 2
    assert [r["seed"] for r in first["seed_results"]] == [0, 1]
    for result in first["seed_results"]:
        assert set(result) >= {
            "seed",
            "final_capital_x",
            "alpha_pct_vs_spy_span",
            "trades",
            "win_rate",
            "days",
            "first_date",
            "last_date",
            "spy_growth",
        }
        assert result["days"] >= 2500
        assert result["final_capital_x"] > 0
        assert result["spy_growth"] > 0
        assert result["first_date"] >= "2023-11-19"

    finals = np.array([r["final_capital_x"] for r in first["seed_results"]])
    alphas = np.array([r["alpha_pct_vs_spy_span"] for r in first["seed_results"]])
    trades = np.array([r["trades"] for r in first["seed_results"]])
    win_rates = np.array([r["win_rate"] for r in first["seed_results"]])
    assert first["mean_final_capital_x"] == round(float(finals.mean()), 4)
    assert first["median_final_capital_x"] == round(float(np.median(finals)), 4)
    assert first["mean_alpha_pct"] == round(float(alphas.mean()), 2)
    assert first["median_alpha_pct"] == round(float(np.median(alphas)), 2)
    assert first["alpha_win_rate"] == round(float(np.mean(alphas > 0)), 3)
    assert first["mean_trades"] == round(float(trades.mean()), 1)
    assert first["mean_trade_win_rate"] == round(float(win_rates.mean()), 4)

    shifted = simulate_challenge(series, **{**kwargs, "seed_offset": 6000})
    assert shifted["seed_results"] != first["seed_results"]


def test_simulate_challenge_late_start_filters_dates(
    synthetic_timing_dir: Path,
) -> None:
    cache, spy = _load_fixture(synthetic_timing_dir)
    series = build_policy_series(cache, "V5_OLD", sorted(cache))
    late = simulate_challenge(
        series,
        cfg=BASE_CFG,
        threshold=0.47,
        seeds=2,
        spy=spy,
        eval_start="2025-06-01",
        seed_offset=6000,
    )
    assert late["seeds_n"] == 2
    for result in late["seed_results"]:
        assert result["days"] >= 2500
        assert result["first_date"] >= "2025-06-01"
        assert result["last_date"] != ""


def test_simulate_seed_without_spy_and_errors(synthetic_timing_dir: Path) -> None:
    cache, _spy = _load_fixture(synthetic_timing_dir)
    series = build_policy_series(cache, "V5_OLD", sorted(cache)[:2])
    result = simulate_seed(
        series,
        cfg=BASE_CFG,
        threshold=0.5,
        seed=3,
        target_days=300,
        max_guard=100,
    )
    assert result["spy_growth"] == 1.0
    assert result["days"] >= 300
    assert result["alpha_pct_vs_spy_span"] == pytest.approx(
        round((result["final_capital_x"] - 1.0) * 100.0, 2), abs=0.02
    )

    with pytest.raises(EvaluationError):
        simulate_challenge([], cfg=BASE_CFG, threshold=0.5, seeds=1)
    with pytest.raises(EvaluationError):
        simulate_challenge(series, cfg=BASE_CFG, threshold=0.5, seeds=0)
    short = _tiny_series(n=300, prob=1.0)
    with pytest.raises(EvaluationError):
        simulate_seed([short], cfg=BASE_CFG, threshold=0.5, seed=0)
