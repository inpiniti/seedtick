"""Phase 0 평가 하네스 경화 테스트: 누수 프로브/다중앵커/락박스/부트스트랩/승격 게이트."""
import sys
from pathlib import Path

import numpy as np
import pandas as pd
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts" / "timing_model"))

from eval_harness import (  # noqa: E402
    assert_features_causal,
    assert_no_lockbox_in_train,
    cluster_bootstrap_ci,
    lockbox_start_date,
    perturb_future,
    promotion_gate,
    split_train_test,
)
from features import FEATURE_COLUMNS, build_features  # noqa: E402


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


def test_future_perturbation_probe_passes_for_all_features():
    frame = _frame()
    # t0=300 이후를 오염시켜도 그 이전 피처(신규 Phase 1 포함)는 동일해야 한다.
    assert_features_causal(build_features, frame, 300, FEATURE_COLUMNS)


def test_perturbation_actually_changes_future_features():
    frame = _frame()
    full = build_features(frame)
    perturbed = build_features(perturb_future(frame, 300))
    # 프로브에 실효성이 있는지: 오염 이후 구간은 실제로 달라져야 한다.
    # (균일 배율은 경계 직후 수익률과 가격 수준은 바꾸지만 그 이후 수익률은 그대로다.)
    assert not np.allclose(
        full.loc[301, "ret_1d"], perturbed.loc[301, "ret_1d"], equal_nan=True
    )
    assert not np.allclose(full.loc[350, "close"], perturbed.loc[350, "close"])


def _date_frame():
    dates = pd.bdate_range("2017-01-01", "2025-12-31")
    return pd.DataFrame({"date": dates.astype(str), "v": np.arange(len(dates))}), dates


def test_anchor_split_purge_gap_and_lockbox():
    df, dates = _date_frame()
    train, test = split_train_test(df, "2022-01-01")
    uniq = pd.DatetimeIndex(dates)
    train_dates = pd.to_datetime(train["date"])
    test_dates = pd.to_datetime(test["date"])
    assert train_dates.max() < test_dates.min()
    # 두 경계 사이의 거래일이 정확히 purge(120)개여야 한다.
    between = uniq[(uniq > train_dates.max()) & (uniq < test_dates.min())]
    assert len(between) == 120
    # 락박스(끝 12개월)는 학습/테스트 어디에도 없다.
    lb = lockbox_start_date(df["date"])
    assert train_dates.max() < lb and test_dates.max() < lb
    assert test_dates.min() >= pd.Timestamp("2022-01-01")


def test_lockbox_in_train_fails():
    lb = pd.Timestamp("2025-01-01")
    assert_no_lockbox_in_train([pd.Timestamp("2024-06-01")], lb)
    with pytest.raises(AssertionError):
        assert_no_lockbox_in_train([pd.Timestamp("2025-06-01")], lb)


def test_cluster_bootstrap_deterministic_and_sane():
    rng = np.random.default_rng(7)
    rows = []
    dates = pd.bdate_range("2023-01-01", periods=200).astype(str)
    for s in range(50):
        effect = rng.normal(0.0, 0.02)
        for d in dates:
            rows.append({"symbol": f"S{s:02d}", "date": d, "alpha": effect + rng.normal(0, 0.01)})
    df = pd.DataFrame(rows)
    a = cluster_bootstrap_ci(df, "alpha", n_boot=200, seed=42)
    b = cluster_bootstrap_ci(df, "alpha", n_boot=200, seed=42)
    assert a == b  # 시드 고정 시 재현 가능
    assert a["ci_low"] < a["ci_high"]
    assert abs(a["mean"] - df["alpha"].mean()) < 1e-12
    assert a["ci_low"] - 0.05 < a["mean"] < a["ci_high"] + 0.05


def test_promotion_gate_blocks_proxy_and_lockbox():
    subset = {
        "scope": "subset",
        "universe_total": 11580,
        "symbols_evaluated": 3856,
        "leakage_probe_passed": True,
        "lockbox_touched": False,
    }
    gate = promotion_gate(subset)
    assert gate["promote"] is False
    assert gate["scope_tag"] == "proxy"

    full_ok = {**subset, "scope": "full_universe", "symbols_evaluated": 11580}
    gate_ok = promotion_gate(full_ok)
    assert gate_ok["promote"] is True and gate_ok["scope_tag"] == "full_universe" and gate_ok["reasons"] == []

    touched = promotion_gate({**full_ok, "lockbox_touched": True})
    assert touched["promote"] is False

    no_probe = promotion_gate({**full_ok, "leakage_probe_passed": False})
    assert no_probe["promote"] is False


def test_market_weights_and_isotonic_oof():
    from train_model import apply_calibration, fit_isotonic_oof, market_sample_weights

    df = pd.DataFrame({"market": ["US"] * 900 + ["KR"] * 100})
    w = market_sample_weights(df)
    assert abs(w.mean() - 1.0) < 1e-9
    assert abs(w[0] * 3.0 - w[-1]) < 1e-9  # sqrt(900/100)=3배

    rng = np.random.default_rng(3)
    n = 600
    x = pd.DataFrame(rng.normal(size=(n, 3)), columns=["a", "b", "c"])
    logit = x["a"].to_numpy() * 1.5 + x["b"].to_numpy() * 0.5
    p = 1.0 / (1.0 + np.exp(-logit))
    y = pd.Series((rng.random(n) < p).astype(int))
    dates = pd.bdate_range("2020-01-01", periods=n)
    from sklearn.linear_model import LogisticRegression

    iso, oof, mask = fit_isotonic_oof(
        x, y, dates, lambda: LogisticRegression(max_iter=200), n_folds=2
    )
    assert int(mask.sum()) == n - n // 3  # 마지막 1/3만 OOF 대상
    ys = np.asarray(iso.y_thresholds_, dtype=float)
    assert np.all(np.diff(ys) >= -1e-12)  # isotonic 단조성
    cal = apply_calibration(np.array([0.0, 0.5, 1.0]), {
        "x_thresholds": [float(v) for v in iso.X_thresholds_],
        "y_thresholds": [float(v) for v in ys],
    })
    assert cal.min() >= 0.0 and cal.max() <= 1.0
