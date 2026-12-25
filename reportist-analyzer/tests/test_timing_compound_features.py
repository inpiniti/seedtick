"""compound_features.py 인과성·라이브 패리티·트레일링 타깃 단위 테스트."""

from __future__ import annotations

import math
import sys
from pathlib import Path

import numpy as np
import pandas as pd

SCRIPTS_DIR = Path(__file__).resolve().parents[1] / "scripts" / "timing_model"
if str(SCRIPTS_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPTS_DIR))

from compound_features import (  # noqa: E402
    FEATURE_COLUMNS,
    build_compound_features,
    latest_compound_features,
    simulate_trailing_targets,
)


def _synthetic_ohlcv(n: int = 420, seed: int = 7) -> pd.DataFrame:
    rng = np.random.default_rng(seed)
    rets = rng.normal(0.0008, 0.015, size=n)
    close = 100.0 * np.cumprod(1.0 + rets)
    open_ = close * (1.0 + rng.normal(0.0, 0.003, size=n))
    high = np.maximum(open_, close) * (1.0 + np.abs(rng.normal(0.004, 0.003, size=n)))
    low = np.minimum(open_, close) * (1.0 - np.abs(rng.normal(0.004, 0.003, size=n)))
    volume = rng.integers(50_000, 500_000, size=n).astype(float)
    dates = pd.bdate_range("2022-01-03", periods=n)
    return pd.DataFrame(
        {
            "date": dates,
            "open": open_,
            "high": high,
            "low": low,
            "close": close,
            "adj_close": close,
            "volume": volume,
        }
    )


def test_compound_features_are_strictly_causal():
    df = _synthetic_ohlcv(420)
    t0 = 260
    orig = build_compound_features(df, stride=1, include_targets=False)

    pert = df.copy()
    for col in ("open", "high", "low", "close", "adj_close"):
        pert.loc[pert.index > t0, col] = pert.loc[pert.index > t0, col] * 3.0
    pert.loc[pert.index > t0, "volume"] = pert.loc[pert.index > t0, "volume"] * 5.0
    after = build_compound_features(pert, stride=1, include_targets=False)

    cutoff_date = df["date"].iloc[t0]
    a = orig[orig["date"] <= cutoff_date].reset_index(drop=True)
    b = after[after["date"] <= cutoff_date].reset_index(drop=True)
    assert len(a) == len(b) and len(a) > 100
    for col in FEATURE_COLUMNS:
        assert np.allclose(a[col].to_numpy(dtype=float), b[col].to_numpy(dtype=float), rtol=1e-9, atol=1e-12, equal_nan=True)


def test_latest_compound_features_matches_offline_240_bar_window():
    df = _synthetic_ohlcv(420)
    t0 = 320
    offline = build_compound_features(df, stride=1, include_targets=False)
    row = offline[offline["date"] == df["date"].iloc[t0]].iloc[0]
    expected = np.array([float(row[c]) for c in FEATURE_COLUMNS], dtype=float)

    live_slice = df.iloc[t0 - 240 : t0 + 1]
    actual = latest_compound_features(
        live_slice["close"].to_numpy(dtype=float),
        live_slice["open"].to_numpy(dtype=float),
        live_slice["high"].to_numpy(dtype=float),
        live_slice["low"].to_numpy(dtype=float),
        live_slice["volume"].to_numpy(dtype=float),
    )
    assert actual.shape == (len(FEATURE_COLUMNS),)
    assert np.isfinite(actual).all()
    assert float(np.max(np.abs(actual - expected))) < 1e-4


def test_simulate_trailing_targets_stop_loss_and_trailing_stop():
    # 진입가 100 -> 1일차 120(+20%) -> 2일차 130(+30% 고점) -> 3일차 110(고점 대비 -15.38%, 트레일링 -15% 발동!)
    close_trail = np.array([100.0, 120.0, 130.0, 110.0, 140.0, 150.0])
    net, log_r, held, exit_idx = simulate_trailing_targets(
        close_trail, np.array([0]), max_hold=5, stop_loss=0.10, trail_stop=0.15, slippage=0.005
    )
    assert int(held[0]) == 3
    assert int(exit_idx[0]) == 3
    expected_net = (110.0 * 0.995) / (100.0 * 1.005) - 1.0
    assert math.isclose(float(net[0]), expected_net * 100.0, rel_tol=1e-6)
    assert math.isclose(float(log_r[0]), math.log(1.0 + expected_net) * 100.0, rel_tol=1e-6)

    # 진입가 100 -> 1일차 95 -> 2일차 89(-11%, 하드 손절 -10% 발동!)
    close_sl = np.array([100.0, 95.0, 89.0, 130.0, 140.0, 150.0])
    net2, _, held2, exit_idx2 = simulate_trailing_targets(
        close_sl, np.array([0]), max_hold=5, stop_loss=0.10, trail_stop=0.15, slippage=0.005
    )
    assert int(held2[0]) == 2
    assert int(exit_idx2[0]) == 2
    assert float(net2[0]) < -10.0
