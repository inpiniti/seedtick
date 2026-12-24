"""비율 캔들 피처(12/20/23)로 5거래일 뒤 수익률(%)을 예측하는 LightGBM 회귀 모델 학습·비교.

데이터: data/timing_model/raw/<MARKET>/batch_*.parquet 일봉 배치 (download_history.py 결과).
피처: ratio_features.py
  - 12: 가격 비율 12개 (5/20/60/120일 start/cur/min)
  - 20: 12개 + 시간 비율 8개 (각 구간 max_time/min_time)
  - 23: 20개 + 120일 고점 기준 5/20/60일 고가 수준 3개
타깃: 5거래일 뒤 수익률(%). 종목·국가·시기는 피처로 쓰지 않고 전부 합쳐 학습해요.

검증 규율:
- 시간순 분할 + 경계 누수 차단(Purge/Embargo): 학습은 target_date < cutoff, 테스트는 date >= cutoff.
- 조기 종료 및 손실함수/정규화 비교는 학습 풀 내부 시간 분할(val_cutoff)에서만 수행하고,
  최종 테스트셋은 건드리지 않아요.
- 학습 시에만 극단 꼬리(y_train)를 클리핑하고, 테스트 평가는 원본 수익률로 측정해요.
- 전체 베이스라인, D10/D1 평균·중앙값, 거래비용(0.3% / 1.0%) 차감 순수익, 동일 기간 SPY 초과수익을 기록해요.

사용법 (reportist-analyzer 기준):
  python scripts/timing_model/train_ratio_model.py --compare --stride 5
"""

from __future__ import annotations

import argparse
import json
import sys
import time
from pathlib import Path

import numpy as np
import pandas as pd

sys.path.insert(0, str(Path(__file__).resolve().parent))

from ratio_features import (  # noqa: E402
    FEATURE_COLUMNS_23,
    FEATURE_SETS,
    HORIZON_DAYS,
    build_ratio_features,
)

DEFAULT_CLIP_LO = -50.0
DEFAULT_CLIP_HI = 100.0
DEFAULT_COST_LOW_PCT = 0.3
DEFAULT_COST_HIGH_PCT = 1.0


def load_spy_benchmark(data_dir: Path) -> tuple[np.ndarray, np.ndarray] | None:
    """SPY 일봉 (dates, close)를 읽어 동일 구간 지수 5일 수익률 비교에 써요."""
    path = data_dir / "spy_daily.parquet"
    if not path.is_file():
        return None
    spy = pd.read_parquet(path)
    spy["date"] = pd.to_datetime(spy["date"])
    spy = spy.sort_values("date").drop_duplicates("date", keep="last")
    dates = spy["date"].to_numpy(dtype="datetime64[ns]")
    close = spy["close"].to_numpy(dtype=np.float64)
    valid = np.isfinite(close) & (close > 0)
    return dates[valid], close[valid]


def align_spy_return_pct(
    dates: np.ndarray,
    target_dates: np.ndarray,
    spy: tuple[np.ndarray, np.ndarray] | None,
) -> np.ndarray:
    """각 샘플의 [date, target_date] 구간에 해당하는 SPY 수익률(%)을 구해요."""
    if spy is None or len(dates) == 0:
        return np.full(len(dates), np.nan, dtype=np.float64)
    spy_dates, spy_close = spy
    idx0 = np.searchsorted(spy_dates, dates, side="right") - 1
    idx1 = np.searchsorted(spy_dates, target_dates, side="right") - 1
    out = np.full(len(dates), np.nan, dtype=np.float64)
    valid = (idx0 >= 0) & (idx1 >= 0) & (idx1 < len(spy_close))
    out[valid] = (spy_close[idx1[valid]] / spy_close[idx0[valid]] - 1.0) * 100.0
    return out


def load_dataset(
    data_dir: Path,
    stride: int,
    max_symbols: int = 0,
    markets: list[str] | None = None,
) -> pd.DataFrame:
    raw_dir = data_dir / "raw"
    market_chunks: list[pd.DataFrame] = []
    consumed = 0
    market_dirs = sorted(p for p in raw_dir.iterdir() if p.is_dir())
    if markets:
        wanted = {m.strip().upper() for m in markets}
        market_dirs = [p for p in market_dirs if p.name.upper() in wanted]

    for market_dir in market_dirs:
        market_name = market_dir.name.upper()
        batch_frames: list[pd.DataFrame] = []
        for batch_file in sorted(market_dir.glob("batch_*.parquet")):
            raw = pd.read_parquet(
                batch_file,
                columns=["symbol", "date", "close", "adj_close"],
            )
            for _, group in raw.groupby("symbol", sort=False):
                consumed += 1
                if max_symbols and consumed > max_symbols:
                    break
                feat = build_ratio_features(group, stride=stride)
                if feat.empty:
                    continue
                batch_frames.append(feat)
            if max_symbols and consumed > max_symbols:
                break
        if batch_frames:
            chunk = pd.concat(batch_frames, ignore_index=True)
            for col in (*FEATURE_COLUMNS_23, "fut_ret_5d_pct"):
                chunk[col] = chunk[col].astype(np.float32)
            chunk["market"] = pd.Categorical([market_name] * len(chunk))
            market_chunks.append(chunk)
        if max_symbols and consumed > max_symbols:
            break

    if not market_chunks:
        raise SystemExit("학습 데이터가 없습니다. download_history.py를 먼저 실행하세요.")
    return pd.concat(market_chunks, ignore_index=True)


def split_time_with_embargo(
    dataset: pd.DataFrame,
    cutoff_days_ago: int,
    val_days: int = 365,
) -> tuple[pd.DataFrame, pd.DataFrame, pd.DataFrame, pd.DataFrame, pd.Timestamp, pd.Timestamp]:
    """경계 누수 없는 시간순 분할을 반환해요.

    - test:        date >= cutoff
    - train_pool:  target_date < cutoff          (5거래일 라벨 종료까지 cutoff 이전)
    - inner_val:   date >= val_cutoff & target_date < cutoff
    - inner_train: target_date < val_cutoff      (5거래일 라벨 종료까지 val_cutoff 이전)
    """
    max_date = pd.Timestamp(dataset["date"].max())
    cutoff = max_date - pd.Timedelta(days=cutoff_days_ago)
    val_cutoff = cutoff - pd.Timedelta(days=val_days)

    test = dataset[dataset["date"] >= cutoff]
    train_pool = dataset[dataset["target_date"] < cutoff]
    inner_train = train_pool[train_pool["target_date"] < val_cutoff]
    inner_val = train_pool[train_pool["date"] >= val_cutoff]
    return inner_train, inner_val, train_pool, test, cutoff, val_cutoff


def market_sample_weights(df: pd.DataFrame) -> np.ndarray:
    """시장별 표본 수 불균형 완화 가중치 w_m ∝ N_m^-0.5 (평균 1 정규화)."""
    if "market" not in df.columns or df["market"].isna().all():
        return np.ones(len(df), dtype=np.float32)
    counts = df["market"].value_counts()
    w_map = {m: float(c) ** -0.5 for m, c in counts.items() if c > 0}
    w = df["market"].astype(str).map(w_map).fillna(1.0).to_numpy(dtype=np.float64)
    mean = w.mean()
    return (w / mean if mean > 0 else w).astype(np.float32)


def _spearman_corr(a: np.ndarray, b: np.ndarray) -> float:
    if len(a) < 2:
        return float("nan")
    ra = pd.Series(a).rank(method="average").to_numpy(dtype=np.float64)
    rb = pd.Series(b).rank(method="average").to_numpy(dtype=np.float64)
    if np.std(ra) == 0.0 or np.std(rb) == 0.0:
        return float("nan")
    return float(np.corrcoef(ra, rb)[0, 1])


def _pearson_corr(a: np.ndarray, b: np.ndarray) -> float:
    if len(a) < 2 or np.std(a) == 0.0 or np.std(b) == 0.0:
        return float("nan")
    return float(np.corrcoef(a, b)[0, 1])


def evaluate_predictions(
    pred: np.ndarray,
    actual: np.ndarray,
    dates: np.ndarray,
    target_dates: np.ndarray,
    spy: tuple[np.ndarray, np.ndarray] | None = None,
    markets: np.ndarray | None = None,
    cost_low_pct: float = DEFAULT_COST_LOW_PCT,
    cost_high_pct: float = DEFAULT_COST_HIGH_PCT,
) -> dict:
    """예측 성능을 오차·순위력·베이스라인·비용 차감·SPY 초과수익·연도별 안정성까지 평가해요."""
    pred = np.asarray(pred, dtype=np.float64)
    actual = np.asarray(actual, dtype=np.float64)
    n = len(actual)
    if n == 0:
        return {"rows": 0}

    rmse = float(np.sqrt(np.mean(np.square(pred - actual))))
    rmse_zero = float(np.sqrt(np.mean(np.square(actual))))
    mae = float(np.mean(np.abs(pred - actual)))
    corr = _pearson_corr(pred, actual)
    spearman = _spearman_corr(pred, actual)
    sign_acc = float(np.mean(np.sign(pred) == np.sign(actual)))

    q90 = float(np.quantile(pred, 0.90))
    q10 = float(np.quantile(pred, 0.10))
    top_mask = pred >= q90
    bot_mask = pred <= q10
    top_actual = actual[top_mask]
    bot_actual = actual[bot_mask]

    all_mean = float(np.mean(actual))
    all_median = float(np.median(actual))
    top_mean = float(np.mean(top_actual))
    top_median = float(np.median(top_actual))
    bot_mean = float(np.mean(bot_actual))
    bot_median = float(np.median(bot_actual))

    metrics: dict = {
        "test_rmse_pct": rmse,
        "test_rmse_zero_baseline_pct": rmse_zero,
        "test_mae_pct": mae,
        "test_corr": corr,
        "test_spearman_ic": spearman,
        "test_sign_accuracy": sign_acc,
        "test_all_mean_pct": all_mean,
        "test_all_median_pct": all_median,
        "test_top10_mean_pct": top_mean,
        "test_top10_median_pct": top_median,
        "test_bottom10_mean_pct": bot_mean,
        "test_bottom10_median_pct": bot_median,
        "test_d10_minus_d1_mean_pct": top_mean - bot_mean,
        "test_d10_minus_d1_median_pct": top_median - bot_median,
        "test_top10_win_rate": float(np.mean(top_actual > 0.0)),
        "test_top10_net_03_mean_pct": top_mean - cost_low_pct,
        "test_top10_net_03_median_pct": top_median - cost_low_pct,
        "test_top10_net_10_mean_pct": top_mean - cost_high_pct,
        "test_top10_net_10_median_pct": top_median - cost_high_pct,
    }

    spy_ret = align_spy_return_pct(dates, target_dates, spy)
    top_spy = spy_ret[top_mask]
    spy_ok = np.isfinite(top_spy)
    if spy_ok.any():
        excess = top_actual[spy_ok] - top_spy[spy_ok]
        metrics["test_spy_mean_pct"] = float(np.mean(top_spy[spy_ok]))
        metrics["test_spy_median_pct"] = float(np.median(top_spy[spy_ok]))
        metrics["test_top10_vs_spy_mean_pct"] = float(np.mean(excess))
        metrics["test_top10_vs_spy_median_pct"] = float(np.median(excess))
        metrics["test_top10_vs_spy_net_03_mean_pct"] = float(np.mean(excess) - cost_low_pct)
        metrics["test_top10_vs_spy_net_03_median_pct"] = float(np.median(excess) - cost_low_pct)
        metrics["test_top10_beat_spy_rate"] = float(np.mean(excess > 0.0))

    # 날짜별 횡단면 상위 10% 포트폴리오 평가 (매 시점 상위 10%를 동일비중 보유했을 때 vs SPY)
    cs_df = pd.DataFrame(
        {"date": dates, "pred": pred, "actual": actual, "spy": spy_ret}
    )
    cs_counts = cs_df.groupby("date")["pred"].transform("count")
    cs_valid = cs_df[cs_counts >= 20]
    if not cs_valid.empty:
        cs_q90 = cs_valid.groupby("date")["pred"].transform(lambda s: s.quantile(0.90))
        cs_top = cs_valid[cs_valid["pred"] >= cs_q90]
        daily_top = cs_top.groupby("date", sort=True)[["actual", "spy"]].mean().dropna()
        if len(daily_top) >= 5:
            daily_excess = daily_top["actual"] - daily_top["spy"]
            metrics["test_cs_days"] = int(len(daily_top))
            metrics["test_cs_top10_mean_pct"] = float(daily_top["actual"].mean())
            metrics["test_cs_spy_mean_pct"] = float(daily_top["spy"].mean())
            metrics["test_cs_top10_vs_spy_mean_pct"] = float(daily_excess.mean())
            metrics["test_cs_top10_vs_spy_net_03_mean_pct"] = float(
                daily_excess.mean() - cost_low_pct
            )
            metrics["test_cs_top10_beat_spy_day_rate"] = float((daily_excess > 0.0).mean())

    # 연도별 안정성 (단일 해 운에 의존하지 않는지 확인)
    years = pd.DatetimeIndex(dates).year
    yearly: dict[str, dict] = {}
    for year in sorted(int(y) for y in np.unique(years)):
        ym = years == year
        if int(ym.sum()) < 100:
            continue
        yp = pred[ym]
        ya = actual[ym]
        yq90 = float(np.quantile(yp, 0.90))
        ytm = yp >= yq90
        y_entry: dict = {
            "rows": int(ym.sum()),
            "spearman_ic": _spearman_corr(yp, ya),
            "all_mean_pct": float(np.mean(ya)),
            "top10_mean_pct": float(np.mean(ya[ytm])),
            "top10_median_pct": float(np.median(ya[ytm])),
        }
        ys = spy_ret[ym][ytm]
        ys_ok = np.isfinite(ys)
        if ys_ok.any():
            y_entry["spy_mean_pct"] = float(np.mean(ys[ys_ok]))
            y_entry["top10_vs_spy_mean_pct"] = float(np.mean(ya[ytm][ys_ok] - ys[ys_ok]))
        yearly[str(year)] = y_entry
    metrics["yearly"] = yearly

    # US 시장 단독 진단 (글로벌 신흥국 소형주 편향 여부 확인)
    if markets is not None:
        us_mask = markets == "US"
        if int(us_mask.sum()) >= 500:
            up = pred[us_mask]
            ua = actual[us_mask]
            uq90 = float(np.quantile(up, 0.90))
            utm = up >= uq90
            us_entry: dict = {
                "rows": int(us_mask.sum()),
                "spearman_ic": _spearman_corr(up, ua),
                "all_mean_pct": float(np.mean(ua)),
                "all_median_pct": float(np.median(ua)),
                "top10_mean_pct": float(np.mean(ua[utm])),
                "top10_median_pct": float(np.median(ua[utm])),
            }
            us_spy = spy_ret[us_mask][utm]
            us_spy_ok = np.isfinite(us_spy)
            if us_spy_ok.any():
                us_entry["spy_mean_pct"] = float(np.mean(us_spy[us_spy_ok]))
                us_entry["top10_vs_spy_mean_pct"] = float(
                    np.mean(ua[utm][us_spy_ok] - us_spy[us_spy_ok])
                )
            metrics["us_subset"] = us_entry

    return metrics


def make_lgb_params(
    objective: str,
    seed: int,
    huber_delta: float = 10.0,
    min_child_samples: int = 500,
    num_leaves: int = 63,
    learning_rate: float = 0.03,
    reg_lambda: float = 10.0,
    max_depth: int = 8,
) -> dict:
    params: dict = {
        "objective": objective,
        "learning_rate": learning_rate,
        "num_leaves": num_leaves,
        "max_depth": max_depth,
        "min_child_samples": min_child_samples,
        "subsample": 0.8,
        "subsample_freq": 1,
        "colsample_bytree": 0.9,
        "reg_lambda": reg_lambda,
        "seed": seed,
        "n_jobs": -1,
        "verbose": -1,
    }
    if objective == "huber":
        params["alpha"] = huber_delta
    return params


def fit_inner_validation(
    inner_train: pd.DataFrame,
    inner_val: pd.DataFrame,
    feature_cols: list[str],
    params: dict,
    clip_lo: float,
    clip_hi: float,
    max_rounds: int,
    early_stopping_rounds: int,
    use_market_weights: bool = False,
) -> tuple[int, np.ndarray]:
    """내부 시간 분할(inner_train -> inner_val)로 조기 종료 반복 수와 검증 예측을 구해요."""
    import lightgbm as lgb

    y_it = inner_train["fut_ret_5d_pct"].to_numpy(dtype=np.float32).clip(clip_lo, clip_hi)
    y_iv = inner_val["fut_ret_5d_pct"].to_numpy(dtype=np.float32).clip(clip_lo, clip_hi)
    w_it = market_sample_weights(inner_train) if use_market_weights else None
    w_iv = market_sample_weights(inner_val) if use_market_weights else None

    ds_it = lgb.Dataset(inner_train[feature_cols], label=y_it, weight=w_it)
    ds_iv = lgb.Dataset(inner_val[feature_cols], label=y_iv, weight=w_iv, reference=ds_it)

    es_booster = lgb.train(
        params,
        ds_it,
        num_boost_round=max_rounds,
        valid_sets=[ds_iv],
        callbacks=[lgb.early_stopping(early_stopping_rounds, verbose=False)],
    )
    best_iter = max(int(es_booster.best_iteration or max_rounds), 20)
    val_pred = es_booster.predict(inner_val[feature_cols], num_iteration=best_iter)
    return best_iter, np.asarray(val_pred, dtype=np.float64)


def fit_with_early_stopping(
    inner_train: pd.DataFrame,
    inner_val: pd.DataFrame,
    train_pool: pd.DataFrame,
    feature_cols: list[str],
    params: dict,
    clip_lo: float,
    clip_hi: float,
    max_rounds: int,
    early_stopping_rounds: int,
    use_market_weights: bool = False,
):
    """내부 검증 분할로 최적 트리 수를 찾은 뒤, 전체 학습 풀(target_date < cutoff)로 최종 재학습해요."""
    import lightgbm as lgb

    best_iter, val_pred = fit_inner_validation(
        inner_train,
        inner_val,
        feature_cols,
        params,
        clip_lo,
        clip_hi,
        max_rounds,
        early_stopping_rounds,
        use_market_weights=use_market_weights,
    )
    y_pool = train_pool["fut_ret_5d_pct"].to_numpy(dtype=np.float32).clip(clip_lo, clip_hi)
    w_pool = market_sample_weights(train_pool) if use_market_weights else None
    ds_pool = lgb.Dataset(train_pool[feature_cols], label=y_pool, weight=w_pool)
    final_booster = lgb.train(params, ds_pool, num_boost_round=best_iter)
    return final_booster, best_iter, val_pred


def save_model_artifacts(
    model_dir: Path,
    booster,
    feature_cols: list[str],
    metrics: dict,
    training_config: dict,
) -> None:
    model_dir.mkdir(parents=True, exist_ok=True)
    reg_path = model_dir / "reg_model.txt"
    booster.save_model(reg_path)
    # Windows에서 CRLF로 저장되면 로딩 크래시가 날 수 있어 LF로 정규화해요.
    reg_path.write_bytes(reg_path.read_bytes().replace(b"\r\n", b"\n"))
    meta = {
        "feature_columns": feature_cols,
        "windows": [5, 20, 60, 120],
        "horizon_days": HORIZON_DAYS,
        "target_unit": "percent",
        "training_config": training_config,
        "metrics": metrics,
    }
    (model_dir / "model_meta.json").write_text(
        json.dumps(meta, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )


def main() -> None:
    parser = argparse.ArgumentParser(description="비율 캔들 5일 뒤 수익률 모델 학습 및 비교")
    parser.add_argument("--data-dir", default="data/timing_model")
    parser.add_argument("--stride", type=int, default=5, help="학습 샘플 간격(거래일)")
    parser.add_argument(
        "--cutoff-days-ago",
        type=int,
        default=3 * 365,
        help="테스트 시작을 데이터 최대일보다 몇 일 앞당길지",
    )
    parser.add_argument("--val-days", type=int, default=365, help="학습 풀 내부 검증 기간(일)")
    parser.add_argument("--markets", default="", help="쉼표 구분 시장 필터 (예: US,KR)")
    parser.add_argument("--max-symbols", type=int, default=0)
    parser.add_argument("--seed", type=int, default=42)
    parser.add_argument("--max-rounds", type=int, default=1200)
    parser.add_argument("--early-stopping-rounds", type=int, default=50)
    parser.add_argument(
        "--feature-sets",
        default="12,20,23",
        help="비교할 피처셋 목록 (쉼표 구분: 12,20,23)",
    )
    parser.add_argument(
        "--recipes",
        default="l2_reg,huber10,huber5,huber3,huber3_deep",
        help="내부 검증에서 시험할 학습 레시피 (쉼표 구분)",
    )
    parser.add_argument(
        "--select-feature-set",
        default="auto",
        help="최종 저장할 피처셋 (auto, 12, 20, 23)",
    )
    parser.add_argument("--cache-file", default="", help="전처리된 데이터셋 캐시 parquet 경로")
    parser.add_argument(
        "--val-only",
        action="store_true",
        help="내부 검증셋 레시피 비교만 실행하고 종료해요 (테스트셋 미접근)",
    )
    parser.add_argument("--clip-lo", type=float, default=DEFAULT_CLIP_LO)
    parser.add_argument("--clip-hi", type=float, default=DEFAULT_CLIP_HI)
    parser.add_argument("--model-subdir", default="model_ratio")
    args = parser.parse_args()

    t0 = time.perf_counter()
    data_dir = Path(args.data_dir)
    markets = [m for m in args.markets.split(",") if m.strip()] or None
    spy = load_spy_benchmark(data_dir)

    cache_path = Path(args.cache_file) if args.cache_file else None
    if cache_path is not None and cache_path.is_file():
        print(f"캐시 데이터셋 로드 중: {cache_path}", flush=True)
        dataset = pd.read_parquet(cache_path)
    else:
        print("데이터셋 로드 중...", flush=True)
        dataset = load_dataset(data_dir, args.stride, args.max_symbols, markets=markets)
        if cache_path is not None:
            cache_path.parent.mkdir(parents=True, exist_ok=True)
            dataset.to_parquet(cache_path, index=False)
            print(f"데이터셋 캐시 저장 완료: {cache_path}", flush=True)
    inner_train, inner_val, train_pool, test, cutoff, val_cutoff = split_time_with_embargo(
        dataset, args.cutoff_days_ago, val_days=args.val_days
    )
    assert len(inner_train) > 0 and len(inner_val) > 0 and len(test) > 0, (
        f"분할 행 부족: inner_train={len(inner_train)}, inner_val={len(inner_val)}, test={len(test)}"
    )
    assert pd.Timestamp(train_pool["target_date"].max()) < cutoff, "경계 누수 감지!"
    assert pd.Timestamp(inner_train["target_date"].max()) < val_cutoff, "내부 검증 누수 감지!"

    print(
        f"로드 완료 ({time.perf_counter() - t0:.1f}s) | "
        f"inner_train={len(inner_train):,} inner_val={len(inner_val):,} "
        f"train_pool={len(train_pool):,} test={len(test):,} | "
        f"val_cutoff={val_cutoff.date()} cutoff={cutoff.date()}",
        flush=True,
    )

    min_child = 500 if len(inner_train) >= 100_000 else 50
    recipe_specs: dict[str, dict] = {
        "l2_reg": {
            "params": make_lgb_params("regression", args.seed, min_child_samples=min_child),
            "market_weights": False,
        },
        "huber10": {
            "params": make_lgb_params(
                "huber", args.seed, huber_delta=10.0, min_child_samples=min_child
            ),
            "market_weights": False,
        },
        "huber5": {
            "params": make_lgb_params(
                "huber", args.seed, huber_delta=5.0, min_child_samples=min_child
            ),
            "market_weights": False,
        },
        "huber3": {
            "params": make_lgb_params(
                "huber", args.seed, huber_delta=3.0, min_child_samples=min_child
            ),
            "market_weights": False,
        },
        "huber2": {
            "params": make_lgb_params(
                "huber", args.seed, huber_delta=2.0, min_child_samples=min_child
            ),
            "market_weights": False,
        },
        "huber5_deep": {
            "params": make_lgb_params(
                "huber",
                args.seed,
                huber_delta=5.0,
                min_child_samples=max(min_child * 3, 200),
                num_leaves=127,
                max_depth=10,
                reg_lambda=30.0,
                learning_rate=0.03,
            ),
            "market_weights": False,
        },
        "huber3_deep": {
            "params": make_lgb_params(
                "huber",
                args.seed,
                huber_delta=3.0,
                min_child_samples=max(min_child * 3, 200),
                num_leaves=127,
                max_depth=10,
                reg_lambda=30.0,
                learning_rate=0.03,
            ),
            "market_weights": False,
        },
        "l2_bal": {
            "params": make_lgb_params("regression", args.seed, min_child_samples=min_child),
            "market_weights": True,
        },
        "huber10_bal": {
            "params": make_lgb_params(
                "huber", args.seed, huber_delta=10.0, min_child_samples=min_child
            ),
            "market_weights": True,
        },
        "huber5_bal": {
            "params": make_lgb_params(
                "huber", args.seed, huber_delta=5.0, min_child_samples=min_child
            ),
            "market_weights": True,
        },
        "huber10_deep_bal": {
            "params": make_lgb_params(
                "huber",
                args.seed,
                huber_delta=10.0,
                min_child_samples=max(min_child * 3, 200),
                num_leaves=127,
                max_depth=10,
                reg_lambda=30.0,
                learning_rate=0.03,
            ),
            "market_weights": True,
        },
        "l2_deep_reg": {
            "params": make_lgb_params(
                "regression",
                args.seed,
                min_child_samples=max(min_child * 4, 200),
                num_leaves=127,
                max_depth=10,
                reg_lambda=50.0,
                learning_rate=0.02,
            ),
            "market_weights": True,
        },
    }

    wanted_sets = [s.strip() for s in args.feature_sets.split(",") if s.strip()]
    wanted_recipes = [r.strip() for r in args.recipes.split(",") if r.strip()]

    val_actual = inner_val["fut_ret_5d_pct"].to_numpy(dtype=np.float64)
    val_dates = inner_val["date"].to_numpy()
    val_tdates = inner_val["target_date"].to_numpy()
    val_markets = inner_val["market"].astype(str).to_numpy()

    test_actual = test["fut_ret_5d_pct"].to_numpy(dtype=np.float64)
    test_dates = test["date"].to_numpy()
    test_tdates = test["target_date"].to_numpy()
    test_markets = test["market"].astype(str).to_numpy()

    # 1) 내부 검증셋에서 최적 학습 레시피 선택 (23피처 기준, 테스트셋 전혀 보지 않음)
    probe_key = "23" if "23" in wanted_sets else wanted_sets[-1]
    probe_cols = FEATURE_SETS[probe_key]
    recipe_val_results: dict[str, dict] = {}
    best_recipe = wanted_recipes[0]
    best_val_score = -1e18

    print(f"\n[1단계] 내부 검증셋({val_cutoff.date()}~{cutoff.date()}) 레시피 비교 (피처 {probe_key}개)", flush=True)
    for rname in wanted_recipes:
        spec = recipe_specs[rname]
        t_r = time.perf_counter()
        best_iter, val_pred = fit_inner_validation(
            inner_train,
            inner_val,
            probe_cols,
            spec["params"],
            args.clip_lo,
            args.clip_hi,
            args.max_rounds,
            args.early_stopping_rounds,
            use_market_weights=spec["market_weights"],
        )
        val_m = evaluate_predictions(
            val_pred, val_actual, val_dates, val_tdates, spy=spy, markets=val_markets
        )
        # 내부 검증 선정 기준: 글로벌 순위력(IC) + 횡단면 일별 SPY 초과수익 + US 순위력 + D10 중앙값
        us_val_ic = val_m.get("us_subset", {}).get("spearman_ic", val_m["test_spearman_ic"])
        cs_vs_spy = val_m.get("test_cs_top10_vs_spy_mean_pct", 0.0)
        val_score = (
            val_m["test_spearman_ic"] * 50.0
            + us_val_ic * 50.0
            + val_m["test_top10_median_pct"]
            + cs_vs_spy * 0.5
        )
        recipe_val_results[rname] = {
            "best_iteration": best_iter,
            "val_spearman_ic": val_m["test_spearman_ic"],
            "val_us_spearman_ic": us_val_ic,
            "val_corr": val_m["test_corr"],
            "val_top10_mean_pct": val_m["test_top10_mean_pct"],
            "val_top10_median_pct": val_m["test_top10_median_pct"],
            "val_d10_minus_d1_median_pct": val_m["test_d10_minus_d1_median_pct"],
            "val_top10_vs_spy_mean_pct": val_m.get("test_top10_vs_spy_mean_pct"),
            "val_cs_top10_vs_spy_mean_pct": cs_vs_spy,
            "val_score": val_score,
        }
        print(
            f"  recipe={rname:16s} iter={best_iter:4d} ({time.perf_counter() - t_r:.1f}s) | "
            f"val_IC={val_m['test_spearman_ic']:.4f} US_IC={us_val_ic:.4f} "
            f"D10={val_m['test_top10_mean_pct']:+.2f}%/{val_m['test_top10_median_pct']:+.2f}% "
            f"csVsSPY={cs_vs_spy:+.2f}% score={val_score:.3f}",
            flush=True,
        )
        if val_score > best_val_score:
            best_val_score = val_score
            best_recipe = rname

    print(f"-> 내부 검증 최선 레시피: {best_recipe}", flush=True)
    if args.val_only:
        return

    # 2) 동일 최선 레시피로 12 vs 20 vs 23 피처셋 공정 비교 (Ablation)
    chosen_spec = recipe_specs[best_recipe]
    ablation_results: dict[str, dict] = {}
    boosters_by_set: dict[str, tuple[object, int, dict]] = {}

    print(f"\n[2단계] 피처셋 공정 비교 ({', '.join(wanted_sets)}) | recipe={best_recipe}", flush=True)
    for fkey in wanted_sets:
        fcols = FEATURE_SETS[fkey]
        t_f = time.perf_counter()
        booster, best_iter, val_pred = fit_with_early_stopping(
            inner_train,
            inner_val,
            train_pool,
            fcols,
            chosen_spec["params"],
            args.clip_lo,
            args.clip_hi,
            args.max_rounds,
            args.early_stopping_rounds,
            use_market_weights=chosen_spec["market_weights"],
        )
        val_m = evaluate_predictions(
            val_pred, val_actual, val_dates, val_tdates, spy=spy, markets=val_markets
        )
        test_pred = booster.predict(test[fcols], num_iteration=best_iter)
        test_m = evaluate_predictions(
            test_pred, test_actual, test_dates, test_tdates, spy=spy, markets=test_markets
        )
        full_metrics = {
            "train_rows": int(len(train_pool)),
            "val_rows": int(len(inner_val)),
            "test_rows": int(len(test)),
            "cutoff": str(cutoff.date()),
            "val_cutoff": str(val_cutoff.date()),
            "embargo_train_max_target_date": str(pd.Timestamp(train_pool["target_date"].max()).date()),
            "horizon_days": HORIZON_DAYS,
            "target_unit": "percent",
            "recipe": best_recipe,
            "best_iteration": best_iter,
            **test_m,
            "feature_columns": fcols,
        }
        ablation_results[fkey] = {
            "feature_count": len(fcols),
            "best_iteration": best_iter,
            "val_spearman_ic": val_m["test_spearman_ic"],
            "val_us_spearman_ic": val_m.get("us_subset", {}).get("spearman_ic"),
            "val_top10_mean_pct": val_m["test_top10_mean_pct"],
            "val_top10_median_pct": val_m["test_top10_median_pct"],
            "val_cs_top10_vs_spy_mean_pct": val_m.get("test_cs_top10_vs_spy_mean_pct"),
            "test": full_metrics,
        }
        boosters_by_set[fkey] = (booster, best_iter, full_metrics)
        us_test_ic = test_m.get("us_subset", {}).get("spearman_ic", float("nan"))
        cs_test_vs_spy = test_m.get("test_cs_top10_vs_spy_mean_pct", float("nan"))
        print(
            f"  F{fkey:2s} iter={best_iter:4d} ({time.perf_counter() - t_f:.1f}s) | "
            f"test_IC={test_m['test_spearman_ic']:.4f} US_IC={us_test_ic:.4f} "
            f"RMSE={test_m['test_rmse_pct']:.2f}% (zero={test_m['test_rmse_zero_baseline_pct']:.2f}%) | "
            f"all={test_m['test_all_mean_pct']:+.2f}%/{test_m['test_all_median_pct']:+.2f}% | "
            f"D10={test_m['test_top10_mean_pct']:+.2f}%/{test_m['test_top10_median_pct']:+.2f}% | "
            f"D1={test_m['test_bottom10_mean_pct']:+.2f}%/{test_m['test_bottom10_median_pct']:+.2f}% | "
            f"vsSPY={test_m.get('test_top10_vs_spy_mean_pct', float('nan')):+.2f}%/"
            f"{test_m.get('test_top10_vs_spy_median_pct', float('nan')):+.2f}% "
            f"csVsSPY={cs_test_vs_spy:+.2f}%",
            flush=True,
        )

    # 최종 모델 선택 (auto면 내부 검증 지표 우선, 동률에 가까우면 더 간결한 피처셋 선호)
    if args.select_feature_set == "auto":
        # 간결성 원칙: 피처가 더 많은 셋은 내부 검증 Spearman IC가 +0.001 이상 개선되거나
        # D10 중앙값이 +0.03%p 이상 나아질 때만 채택해요.
        ordered = sorted(wanted_sets, key=int)
        selected_key = ordered[0]
        for cand in ordered[1:]:
            cur_r = ablation_results[selected_key]
            new_r = ablation_results[cand]
            ic_gain = new_r["val_spearman_ic"] - cur_r["val_spearman_ic"]
            med_gain = new_r["val_top10_median_pct"] - cur_r["val_top10_median_pct"]
            if ic_gain >= 0.001 or (ic_gain >= 0.0 and med_gain >= 0.03):
                selected_key = cand
    else:
        selected_key = args.select_feature_set

    sel_booster, sel_iter, sel_metrics = boosters_by_set[selected_key]
    sel_cols = FEATURE_SETS[selected_key]

    model_dir = data_dir / Path(args.model_subdir).name
    training_config = {
        "feature_set": selected_key,
        "recipe": best_recipe,
        "params": chosen_spec["params"],
        "market_weights": chosen_spec["market_weights"],
        "clip_range_pct": [args.clip_lo, args.clip_hi],
        "stride": args.stride,
        "best_iteration": sel_iter,
    }
    save_model_artifacts(model_dir, sel_booster, sel_cols, sel_metrics, training_config)

    # 비교 전체 리포트 저장 (ablation_report.json)
    report = {
        "selected_feature_set": selected_key,
        "selected_recipe": best_recipe,
        "recipe_validation": recipe_val_results,
        "ablation": ablation_results,
    }
    (model_dir / "ablation_report.json").write_text(
        json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )
    print(f"\n최종 채택: F{selected_key} ({best_recipe}, iter={sel_iter}) -> {model_dir}", flush=True)


if __name__ == "__main__":
    main()
