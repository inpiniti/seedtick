"""타이밍 모델 구간화/피처 무결성 테스트 (네트워크 불필요)."""
import sys
from pathlib import Path

import numpy as np
import pandas as pd

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts" / "timing_model"))

from features import FEATURE_COLUMNS, build_features  # noqa: E402
from segments import segment_label, sign_runs  # noqa: E402


def test_tiny_reversal_is_new_segment():
    # +2% 상승 뒤 -0.1% 하루 반전, 다시 상승 재개
    closes = [100.0, 101.0, 102.0, 101.9, 103.0]
    segs = sign_runs(closes)
    assert [s.direction for s in segs] == [1, -1, 1]
    assert segs[1].days == 1
    assert segs[1].cum_return_pct == -0.1 or abs(segs[1].cum_return_pct + 0.098) < 0.01
    assert segment_label(segs[1]).startswith("(하락 1일")


def test_speed_distinguishes_same_total_drop():
    fast = sign_runs([100.0, 97.5, 95.0])  # 2일 -5%
    slow = sign_runs([100.0, 99.0, 98.01, 97.0299, 96.0596, 95.0])  # 5일 -5%
    assert fast[0].days == 2 and slow[0].days == 5
    assert abs(fast[0].cum_return_pct - slow[0].cum_return_pct) < 0.5
    assert fast[0].speed_pct < slow[0].speed_pct  # 더 빠르다 = 더 음수


def test_zero_day_keeps_segment():
    segs = sign_runs([100.0, 101.0, 101.0, 102.0])
    assert len(segs) == 1
    assert segs[0].direction == 1
    assert segs[0].days == 3


def _frame(n=400, seed=0):
    rng = np.random.default_rng(seed)
    closes = 100 * np.exp(np.cumsum(rng.normal(0.0005, 0.01, n)))
    return pd.DataFrame(
        {
            "symbol": "TEST",
            "market": "US",
            "date": pd.bdate_range("2020-01-01", periods=n).astype(str),
            "open": closes,
            "high": closes * 1.01,
            "low": closes * 0.99,
            "close": closes,
            "adj_close": closes,
            "volume": rng.integers(1_000_000, 5_000_000, n),
        }
    )


def test_features_have_no_lookahead():
    frame = _frame()
    full = build_features(frame)
    cut = 300
    prefix = build_features(frame.iloc[:cut])
    cols = FEATURE_COLUMNS
    for col in cols:
        a = full.loc[cut - 1, col]
        b = prefix.loc[cut - 1, col]
        if pd.isna(a) and pd.isna(b):
            continue
        assert abs(float(a) - float(b)) < 1e-9, col


def test_labels_align_with_future():
    frame = _frame()
    feat = build_features(frame)
    idx = 250
    expected = feat.loc[idx + 20, "close"] / feat.loc[idx, "close"] - 1.0
    assert abs(feat.loc[idx, "fut_ret_20d"] - expected) < 1e-12
