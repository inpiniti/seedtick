"""비율 캔들 피처 빌더가 가격·시간 비율, 이상봉 필터, stride 정렬, 라벨을 맞게 만드는지 확인해요."""

import sys
from pathlib import Path

import numpy as np
import pandas as pd

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts" / "timing_model"))

from ratio_features import (  # noqa: E402
    FEATURE_COLUMNS,
    FEATURE_COLUMNS_12,
    FEATURE_COLUMNS_20,
    FEATURE_COLUMNS_23,
    build_ratio_features,
    latest_ratio_features,
)
from train_ratio_model import (  # noqa: E402
    align_spy_return_pct,
    evaluate_classifier_predictions,
    evaluate_predictions,
    split_time_with_embargo,
)


def _series(length: int = 130) -> pd.DataFrame:
    # 120일: 4,000원 시작 -> 10,000원 고점(60일째) -> 2,800원 종료, 이후 2,912원(+4%)
    prices = np.full(length, 5000.0)
    prices[0] = 4000.0
    prices[60] = 10000.0
    prices[119] = 2800.0
    prices[124] = 2912.0
    dates = pd.date_range("2020-01-01", periods=len(prices), freq="B")
    return pd.DataFrame(
        {
            "date": dates,
            "open": prices,
            "high": prices,
            "low": prices,
            "close": prices,
            "adj_close": prices,
            "volume": 1000.0,
        }
    )


def test_ratio_features_match_hand_computed_values():
    out = build_ratio_features(_series())
    assert len(FEATURE_COLUMNS_12) == 12
    assert len(FEATURE_COLUMNS_20) == 20
    assert len(FEATURE_COLUMNS_23) == 23
    assert FEATURE_COLUMNS == FEATURE_COLUMNS_23
    assert "w120_max" not in FEATURE_COLUMNS

    row = out.iloc[0]  # 120일 구간이 처음 완성되는 시점 (index 119)
    assert abs(row["w120_start"] - 40.0) < 1e-9
    assert abs(row["w120_cur"] - 28.0) < 1e-9
    assert abs(row["w120_min"] - 28.0) < 1e-9
    # 고점은 구간 61일째(0부터 세면 60)에 찍혔고, 저점은 마지막 날(현재)에 찍혔어요
    assert abs(row["w120_max_time"] - 60 / 119 * 100) < 1e-9
    assert abs(row["w120_min_time"] - 100.0) < 1e-9
    # 120일 고점(10,000원) 기준: 최근 5/20일 고가는 5,000원, 60일 고가는 10,000원이에요
    assert abs(row["w5_max_rel120"] - 50.0) < 1e-9
    assert abs(row["w20_max_rel120"] - 50.0) < 1e-9
    assert abs(row["w60_max_rel120"] - 100.0) < 1e-9
    # 수학적 항등식 확인: w5_max_rel120 == w120_cur / w5_cur * 100
    assert abs(row["w5_max_rel120"] - (row["w120_cur"] / row["w5_cur"] * 100.0)) < 1e-9
    assert abs(row["fut_ret_5d_pct"] - 4.0) < 1e-9
    # target_date는 5거래일 뒤 실제 날짜여야 해요
    assert row["target_date"] > row["date"]
    assert (row["target_date"] - row["date"]).days == 7


def test_ratio_features_require_full_window():
    out = build_ratio_features(_series())
    assert FEATURE_COLUMNS[0] in out.columns
    # 120일 구간 완성 전 행은 없어야 해요
    assert len(out) == 130 - 119 - 5


def test_latest_ratio_features_matches_builder_row_without_future_data():
    df = _series(length=130)
    prices = df["close"].to_numpy(dtype=float)
    built = build_ratio_features(df)
    # 120봉이 처음 완성되는 시점(index 119)의 20개 피처와 같아야 해요
    assert np.allclose(
        latest_ratio_features(prices[:120]),
        built.iloc[0][FEATURE_COLUMNS_20].to_numpy(dtype=float),
        rtol=0,
        atol=1e-9,
    )
    # 마지막 봉(index 124)도 미래 5봉 라벨 없이 그 시점까지의 120봉만으로 같은 피처를 내야 해요
    assert pd.Timestamp(built.iloc[-1]["date"]) == df.loc[124, "date"]
    assert np.allclose(
        latest_ratio_features(prices[:125]),
        built.iloc[-1][FEATURE_COLUMNS_20].to_numpy(dtype=float),
        rtol=0,
        atol=1e-9,
    )


def test_latest_ratio_features_returns_nan_when_window_invalid():
    assert np.isnan(latest_ratio_features(np.linspace(1.0, 2.0, 119))).all()
    bad = np.linspace(1.0, 2.0, 120)
    bad[50] = 0.0
    assert np.isnan(latest_ratio_features(bad)).all()
    nan = np.linspace(1.0, 2.0, 120)
    nan[-1] = np.nan
    assert np.isnan(latest_ratio_features(nan)).all()


def test_ratio_features_support_non_multiple_of_five_stride():
    # stride=3 등 5의 약수가 아니어도 모든 윈도우가 같은 끝점에 정렬돼야 해요
    df = _series(length=140)
    out = build_ratio_features(df, stride=3)
    # 119, 122, 125, 128, 131, 134 -> 총 6개 (135..139는 미래 5일 부족)
    assert len(out) == 6
    assert out[FEATURE_COLUMNS].notna().all().all()


def test_ratio_features_filter_daily_return_outliers():
    df = _series(length=260)
    # index 100에 +200% 이상봉 삽입 -> index 100이 120일/5일 창에 걸리는 행들은 제외돼야 해요
    df.loc[100, "adj_close"] = 15000.0
    out = build_ratio_features(df, stride=1)
    # index 119는 [0..124]에 index 100이 포함되므로 제외, index 220은 [101..225]라 포함돼야 해요
    first_clean_date = df.loc[220, "date"]
    assert out["date"].min() == first_clean_date


def test_ratio_features_filter_long_trading_halt_gaps():
    df = _series(length=135)
    # index 124 이후 60일 거래정지 공백 삽입
    dates = df["date"].copy()
    dates.iloc[124:] = dates.iloc[124:] + pd.Timedelta(days=60)
    df["date"] = dates
    out = build_ratio_features(df, stride=1)
    # index 119..123은 target_date까지 60일 넘게 벌어져 제외, index 124부터만 유지돼야 해요
    assert out["date"].min() == df.loc[124, "date"]


def test_split_time_with_embargo_blocks_boundary_leakage():
    dates = pd.date_range("2018-01-01", periods=1800, freq="B")
    df = pd.DataFrame(
        {
            "date": dates[:-5],
            "target_date": dates[5:],
            "fut_ret_5d_pct": np.linspace(-2.0, 2.0, len(dates) - 5),
        }
    )
    inner_train, inner_val, train_pool, test, cutoff, val_cutoff = split_time_with_embargo(
        df, cutoff_days_ago=365, val_days=180
    )
    assert train_pool["target_date"].max() < cutoff
    assert test["date"].min() >= cutoff
    assert inner_train["target_date"].max() < val_cutoff
    assert inner_val["date"].min() >= val_cutoff
    assert inner_val["target_date"].max() < cutoff
    # cutoff 직전 1~4거래일 행은 target_date >= cutoff 이므로 train_pool과 test 양쪽 모두에서 빠져야 해요
    dropped = df[(df["date"] < cutoff) & (df["target_date"] >= cutoff)]
    assert len(dropped) > 0
    assert len(train_pool) + len(test) + len(dropped) == len(df)


def test_evaluate_predictions_reports_baseline_costs_and_spy():
    dates = pd.date_range("2024-01-02", periods=200, freq="B")
    tdates = dates + pd.Timedelta(days=7)
    pred = np.linspace(-5.0, 5.0, len(dates))
    actual = pred * 0.5 + 1.0  # 완벽한 순위 상관 + 양수 수익
    spy_dates = pd.date_range("2024-01-01", periods=220, freq="B").to_numpy(dtype="datetime64[ns]")
    spy_close = np.full(len(spy_dates), 100.0)
    spy_close[5:] = 100.5  # +0.5% 기준
    spy_ret = align_spy_return_pct(dates.to_numpy(), tdates.to_numpy(), (spy_dates, spy_close))
    assert np.isfinite(spy_ret).all()

    metrics = evaluate_predictions(
        pred, actual, dates.to_numpy(), tdates.to_numpy(), spy=(spy_dates, spy_close)
    )
    assert metrics["test_spearman_ic"] > 0.99
    assert metrics["test_top10_mean_pct"] > metrics["test_all_mean_pct"]
    assert abs(metrics["test_top10_net_03_mean_pct"] - (metrics["test_top10_mean_pct"] - 0.3)) < 1e-9
    assert "test_top10_vs_spy_mean_pct" in metrics
    assert "2024" in metrics["yearly"]


def test_evaluate_classifier_predictions_reports_auc_and_combo():
    dates = pd.date_range("2024-01-02", periods=100, freq="B")
    tdates = dates + pd.Timedelta(days=7)
    actual = np.linspace(-3.0, 3.0, len(dates))
    prob = np.linspace(0.30, 0.70, len(dates))
    reg_pred = np.linspace(-0.20, 0.40, len(dates))

    m = evaluate_classifier_predictions(
        prob, actual, dates.to_numpy(), tdates.to_numpy(), reg_pred=reg_pred
    )
    assert m["test_clf_auc"] > 0.99
    assert m["test_clf_brier"] < m["test_clf_brier_baseline"]
    assert m["clf_ge_60"]["count"] > 0
    assert m["clf_ge_60"]["win_rate"] == 1.0
    assert m["combo_exp020_prob60"]["count"] > 0
    assert m["combo_exp020_prob60"]["count"] <= m["reg_only_ge_020"]["count"]

