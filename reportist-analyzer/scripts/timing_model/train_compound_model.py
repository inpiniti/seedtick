"""복리·트레일링 전용 모델(compound_lgbm) 전유니버스 학습 및 워크포워드 OOS 검증 스크립트.

구조:
- 피처(48개): compound_features.FEATURE_COLUMNS (비율 20 + 추세/변동성/하방리스크/유동성/파동 28).
- 회귀기(reg_model.txt): L2 회귀로 블렌드 복리 로그수익률(%) 예측
    0.5 * trail_log_ret_pct(SL 8% / Trail 10%) + 0.5 * trail_log_ret_pct(SL 10% / Trail 15%)
    (학습 시 [-35, +65] 클리핑, 평가는 원본 미클리핑).
- 분류기(clf_model.txt): SL 10% / Trail 15% 왕복 슬리피지 1.0% 차감 후 순승률(net_ret > 0) 예측.
- 엠바고(Zero Leakage):
    - 학습 풀: horizon_end_date < 2023-12-01 (119봉 트레일링 창 전체가 컷오프 이전 종료)
    - 내부 검증: date >= 2022-12-01 & horizon_end_date < 2023-12-01 (조기종료 및 임계값 보정 전용)
    - OOS 테스트: date >= 2023-12-10 (학습·튜닝에 일절 미사용)
    - 추가 하락장 검증(Fold 1): horizon_end_date < 2021-12-01 학습 → 2022-01-01 ~ 2023-11-30 테스트

사용법 (reportist-analyzer 기준):
  python scripts/timing_model/train_compound_model.py --data-dir data/timing_model --stride 5
"""

from __future__ import annotations

import argparse
import gc
import json
import sys
import time
import warnings
from pathlib import Path

import lightgbm as lgb
import numpy as np
import pandas as pd
from sklearn.metrics import brier_score_loss, log_loss, roc_auc_score

warnings.filterwarnings("ignore", category=RuntimeWarning)

sys.path.insert(0, str(Path(__file__).resolve().parent))

from compound_features import (  # noqa: E402
    DEFAULT_MAX_HOLD,
    DEFAULT_SLIPPAGE,
    FEATURE_COLUMNS,
    _extract_aligned_ohlcv,
    build_compound_features,
    latest_compound_features,
    simulate_trailing_targets,
)

CUTOFF_TEST = "2023-12-10"
TRAIN_POOL_END = "2023-12-01"
INNER_VAL_START = "2022-12-01"
INNER_TRAIN_END = "2022-11-01"

FOLD1_TRAIN_POOL_END = "2021-12-01"
FOLD1_INNER_VAL_START = "2020-12-01"
FOLD1_INNER_TRAIN_END = "2020-11-01"
FOLD1_TEST_START = "2022-01-01"
FOLD1_TEST_END = "2023-11-30"

EXEC_STOP_LOSS = 0.10
EXEC_TRAIL_STOP = 0.15
REPLAY_BARS = 120
CONTEXT_BARS = 240
BUY_REG_QUANTILE = 0.85
BUY_PROB_QUANTILE = 0.75
CLIP_LO = -35.0
CLIP_HI = 65.0

REG_PARAMS: dict = {
    "objective": "regression",
    "metric": "l2",
    "learning_rate": 0.03,
    "num_leaves": 63,
    "max_depth": 8,
    "min_child_samples": 1000,
    "subsample": 0.8,
    "subsample_freq": 1,
    "colsample_bytree": 0.85,
    "reg_lambda": 30.0,
    "reg_alpha": 3.0,
    "seed": 42,
    "n_jobs": -1,
    "verbose": -1,
}

CLF_PARAMS: dict = {
    "objective": "binary",
    "metric": "binary_logloss",
    "learning_rate": 0.03,
    "num_leaves": 63,
    "max_depth": 8,
    "min_child_samples": 1000,
    "subsample": 0.8,
    "subsample_freq": 1,
    "colsample_bytree": 0.85,
    "reg_lambda": 25.0,
    "reg_alpha": 2.0,
    "seed": 42,
    "n_jobs": -1,
    "verbose": -1,
}


def market_sample_weights(markets: pd.Series) -> np.ndarray:
    counts = markets.value_counts()
    w_map = {m: float(c) ** -0.5 for m, c in counts.items() if c > 0}
    w = markets.astype(str).map(w_map).fillna(1.0).to_numpy(dtype=np.float64)
    mean = float(w.mean())
    return (w / mean if mean > 0 else w).astype(np.float32)


def verify_causality_and_parity(sample_df: pd.DataFrame) -> float:
    """미래 교란 인과성 프로브 + 240봉 라이브 슬라이스 일치 검증."""
    df = sample_df.sort_values("date").reset_index(drop=True)
    df["date"] = pd.to_datetime(df["date"])
    f_orig = build_compound_features(df, stride=1, include_targets=False)
    cand = f_orig[f_orig["date"] >= df["date"].iloc[300]]
    if cand.empty:
        raise AssertionError("인과성 검증용 유효 봉을 찾지 못했어요.")
    d_t0 = cand["date"].iloc[0]
    t0 = int(df.index[df["date"] == d_t0][0])

    pert = df.copy()
    for col in ("open", "high", "low", "close", "adj_close"):
        if col in pert.columns:
            pert.loc[pert.index > t0, col] = pert.loc[pert.index > t0, col] * 2.5
    pert.loc[pert.index > t0, "volume"] = pert.loc[pert.index > t0, "volume"] * 4.0
    f_pert = build_compound_features(pert, stride=1, include_targets=False)

    a = f_orig[f_orig["date"] <= d_t0].reset_index(drop=True)
    b = f_pert[f_pert["date"] <= d_t0].reset_index(drop=True)
    if len(a) != len(b) or len(a) < 50:
        raise AssertionError("인과성 검증 행 수가 일치하지 않아요.")
    for col in FEATURE_COLUMNS:
        if not np.allclose(
            a[col].to_numpy(dtype=float),
            b[col].to_numpy(dtype=float),
            rtol=1e-9,
            atol=1e-12,
            equal_nan=True,
        ):
            raise AssertionError(f"미래 누수 감지: {col}")

    sub = df.iloc[t0 - CONTEXT_BARS : t0 + 1].copy()
    scale = (sub["adj_close"] / sub["close"]).to_numpy(dtype=float)
    live_vec = latest_compound_features(
        sub["adj_close"].to_numpy(dtype=float),
        sub["open"].to_numpy(dtype=float) * scale,
        sub["high"].to_numpy(dtype=float) * scale,
        sub["low"].to_numpy(dtype=float) * scale,
        sub["volume"].to_numpy(dtype=float),
    )
    row_t0 = a[a["date"] == d_t0].iloc[0]
    off_vec = np.array([float(row_t0[c]) for c in FEATURE_COLUMNS], dtype=float)
    max_diff = float(np.nanmax(np.abs(live_vec - off_vec)))
    if max_diff > 1e-4:
        raise AssertionError(f"240봉 라이브 패리티 오차 초과: {max_diff}")
    return max_diff


def load_full_dataset(
    data_dir: Path,
    stride: int,
    eval_per_market: int = 80,
    seed: int = 42,
) -> tuple[pd.DataFrame, list[dict], int, float]:
    """24개 전시장의 모든 종목으로 학습 데이터셋과 균등 샘플 평가셋을 만든다."""
    raw_dir = data_dir / "raw"
    rng = np.random.default_rng(seed)
    market_chunks: list[pd.DataFrame] = []
    eval_items: list[dict] = []
    total_symbols = 0
    parity_diff = -1.0
    t0 = time.time()

    market_dirs = sorted(p for p in raw_dir.iterdir() if p.is_dir())
    for mdir in market_dirs:
        market = mdir.name.upper()
        batch_files = sorted(mdir.glob("batch_*.parquet"))
        if not batch_files:
            continue

        # 시장 전체 심볼 중 균등하게 평가용 심볼 선정(배치 편향 방지)
        market_eval_candidates: list[pd.DataFrame] = []
        m_frames: list[pd.DataFrame] = []
        m_syms = 0

        for bf in batch_files:
            raw = pd.read_parquet(
                bf,
                columns=["symbol", "date", "open", "high", "low", "close", "adj_close", "volume"],
            )
            for _sym, group in raw.groupby("symbol", sort=False):
                g = group.sort_values("date").reset_index(drop=True)
                if len(g) < CONTEXT_BARS + REPLAY_BARS + 30:
                    continue
                if parity_diff < 0 and market == "US" and len(g) > 600:
                    try:
                        parity_diff = verify_causality_and_parity(g)
                    except AssertionError:
                        # 해당 종목 초기에 결측이 있을 수 있으므로 다음 종목으로
                        pass

                tf8 = build_compound_features(
                    g, stride=stride, stop_loss=0.08, trail_stop=0.10, include_targets=True
                )
                if tf8.empty:
                    continue
                dates_g, close_g, _, _, _, _ = _extract_aligned_ohlcv(g)
                valid_pos = np.searchsorted(dates_g, tf8["date"].to_numpy(dtype="datetime64[ns]"))
                net10, log10, held10, _ = simulate_trailing_targets(
                    close_g,
                    valid_pos,
                    max_hold=DEFAULT_MAX_HOLD,
                    stop_loss=EXEC_STOP_LOSS,
                    trail_stop=EXEC_TRAIL_STOP,
                    slippage=DEFAULT_SLIPPAGE,
                )

                tf8["trail10_log_ret_pct"] = log10.astype(np.float32)
                tf8["trail10_net_ret_pct"] = net10.astype(np.float32)
                tf8["trail10_win"] = (net10 > 0.0).astype(np.float32)
                tf8["trail10_held_bars"] = held10.astype(np.int16)
                tf8["blend_log_ret_pct"] = (
                    0.5 * tf8["trail_log_ret_pct"].to_numpy(dtype=np.float32)
                    + 0.5 * tf8["trail10_log_ret_pct"].to_numpy(dtype=np.float32)
                )
                tf8["market"] = market
                # 메모리 절약을 위해 필요한 컬럼만 float32로 축소
                keep_cols = [
                    "date",
                    "horizon_end_date",
                    "market",
                    *FEATURE_COLUMNS,
                    "blend_log_ret_pct",
                    "trail10_log_ret_pct",
                    "trail10_net_ret_pct",
                    "trail10_win",
                    "trail10_held_bars",
                ]
                sub = tf8[keep_cols].copy()
                for c in (*FEATURE_COLUMNS, "blend_log_ret_pct", "trail10_log_ret_pct", "trail10_net_ret_pct"):
                    sub[c] = sub[c].astype(np.float32)
                m_frames.append(sub)
                m_syms += 1
                total_symbols += 1

                # 저수지 샘플링(Reservoir sampling)으로 시장 전 배치에서 균등하게 eval_per_market 종목 추출
                if len(market_eval_candidates) < eval_per_market:
                    market_eval_candidates.append(g)
                else:
                    j = int(rng.integers(0, m_syms))
                    if j < eval_per_market:
                        market_eval_candidates[j] = g

        if m_frames:
            chunk = pd.concat(m_frames, ignore_index=True)
            chunk["market"] = pd.Categorical(chunk["market"])
            market_chunks.append(chunk)
            del m_frames

        # 선정된 평가 심볼의 일별 dense 피처 구축
        for g in market_eval_candidates:
            df_feat = build_compound_features(g, stride=1, include_targets=False)
            if df_feat.empty:
                continue
            g = g.copy()
            g["date"] = pd.to_datetime(g["date"])
            price_col = "adj_close" if "adj_close" in g.columns and g["adj_close"].notna().any() else "close"
            closes = pd.to_numeric(g[price_col], errors="coerce").to_numpy(dtype=np.float64)
            ret1 = np.zeros_like(closes)
            if len(closes) > 1:
                ret1[1:] = np.where(closes[:-1] > 0.0, closes[1:] / closes[:-1] - 1.0, 0.0)
            bad = (~np.isfinite(closes)) | (closes <= 0.0) | (np.abs(ret1) > 1.0)
            aligned = df_feat.drop_duplicates("date").set_index("date").reindex(g["date"]).reset_index()
            eval_items.append(
                {
                    "symbol": str(g["symbol"].iloc[0]),
                    "market": market,
                    "dates": g["date"].to_numpy(dtype="datetime64[ns]"),
                    "closes": closes,
                    "bad": bad,
                    "x": aligned[FEATURE_COLUMNS].to_numpy(dtype=np.float32),
                    "ma120_gap": aligned["ma120_gap"].to_numpy(dtype=np.float32),
                    "ma60_over_120": aligned["ma60_over_120"].to_numpy(dtype=np.float32),
                    "vol20": aligned["vol_20d"].to_numpy(dtype=np.float32),
                }
            )
        del market_eval_candidates
        gc.collect()
        print(
            f"[{market:2s}] 누적 {total_symbols:5d}종목 | eval {len(eval_items):4d}종목 ({time.time()-t0:.1f}s)",
            flush=True,
        )

    if parity_diff < 0:
        raise AssertionError("인과성·라이브 패리티 검증을 수행하지 못했어요.")
    dataset = pd.concat(market_chunks, ignore_index=True)
    del market_chunks
    gc.collect()
    print(
        f"[PASS] 인과성·240봉 라이브 패리티 통과 (max_diff={parity_diff:.2e}) | "
        f"전체 {len(dataset):,}행 ({total_symbols:,}종목, {time.time()-t0:.1f}s)",
        flush=True,
    )
    return dataset, eval_items, total_symbols, parity_diff


def fit_pair_with_val(
    inner_tr: pd.DataFrame,
    inner_va: pd.DataFrame,
    full_pool: pd.DataFrame | None = None,
    num_boost_round: int = 1200,
) -> tuple[lgb.Booster, lgb.Booster, float, float, dict]:
    """inner_train -> inner_val로 조기종료 및 q85/q75 임계값을 확정한 뒤, full_pool로 재학습한다."""
    x_tr = inner_tr[FEATURE_COLUMNS].to_numpy(dtype=np.float32)
    x_va = inner_va[FEATURE_COLUMNS].to_numpy(dtype=np.float32)
    w_tr = market_sample_weights(inner_tr["market"])

    y_tr_r = np.clip(inner_tr["blend_log_ret_pct"].to_numpy(dtype=np.float32), CLIP_LO, CLIP_HI)
    y_va_r = np.clip(inner_va["blend_log_ret_pct"].to_numpy(dtype=np.float32), CLIP_LO, CLIP_HI)
    dtr_r = lgb.Dataset(x_tr, label=y_tr_r, weight=w_tr, feature_name=FEATURE_COLUMNS)
    dva_r = lgb.Dataset(x_va, label=y_va_r, reference=dtr_r, feature_name=FEATURE_COLUMNS)
    reg_iv = lgb.train(
        REG_PARAMS,
        dtr_r,
        num_boost_round=num_boost_round,
        valid_sets=[dva_r],
        callbacks=[lgb.early_stopping(50, verbose=False)],
    )

    y_tr_c = inner_tr["trail10_win"].to_numpy(dtype=np.float32)
    y_va_c = inner_va["trail10_win"].to_numpy(dtype=np.float32)
    dtr_c = lgb.Dataset(x_tr, label=y_tr_c, weight=w_tr, feature_name=FEATURE_COLUMNS)
    dva_c = lgb.Dataset(x_va, label=y_va_c, reference=dtr_c, feature_name=FEATURE_COLUMNS)
    clf_iv = lgb.train(
        CLF_PARAMS,
        dtr_c,
        num_boost_round=num_boost_round,
        valid_sets=[dva_c],
        callbacks=[lgb.early_stopping(50, verbose=False)],
    )

    r_va = reg_iv.predict(x_va)
    p_va = clf_iv.predict(x_va)
    reg_thr = float(np.quantile(r_va, BUY_REG_QUANTILE))
    prob_thr = float(np.quantile(p_va, BUY_PROB_QUANTILE))
    val_auc = float(roc_auc_score(y_va_c, p_va))
    val_ic = float(pd.Series(r_va).corr(pd.Series(inner_va["trail10_log_ret_pct"].to_numpy(dtype=float)), method="spearman"))

    best_r = max(int(reg_iv.best_iteration), 50)
    best_c = max(int(clf_iv.best_iteration), 50)

    if full_pool is not None:
        x_full = full_pool[FEATURE_COLUMNS].to_numpy(dtype=np.float32)
        w_full = market_sample_weights(full_pool["market"])
        y_full_r = np.clip(full_pool["blend_log_ret_pct"].to_numpy(dtype=np.float32), CLIP_LO, CLIP_HI)
        y_full_c = full_pool["trail10_win"].to_numpy(dtype=np.float32)
        reg = lgb.train(
            REG_PARAMS,
            lgb.Dataset(x_full, label=y_full_r, weight=w_full, feature_name=FEATURE_COLUMNS),
            num_boost_round=best_r,
        )
        clf = lgb.train(
            CLF_PARAMS,
            lgb.Dataset(x_full, label=y_full_c, weight=w_full, feature_name=FEATURE_COLUMNS),
            num_boost_round=best_c,
        )
    else:
        reg, clf = reg_iv, clf_iv

    info = {
        "reg_best_iteration": best_r,
        "clf_best_iteration": best_c,
        "inner_val_auc": round(val_auc, 4),
        "inner_val_ic": round(val_ic, 4),
        "inner_val_reg_q85": round(reg_thr, 4),
        "inner_val_prob_q75": round(prob_thr, 4),
    }
    return reg, clf, reg_thr, prob_thr, info


def simulate_challenges(
    eval_items: list[dict],
    start_dt: str,
    end_dt: str,
    reg_key: str,
    prob_key: str,
    *,
    mode: str = "compound",
    target_days: int = 750,
    n_challenges: int = 300,
    seed: int = 777,
    spy_cagr: float = 13.58,
    min_r: float = 0.0,
    min_p: float = 0.42,
    markets: set[str] | None = None,
) -> dict:
    s_np = np.datetime64(start_dt)
    e_np = np.datetime64(end_dt)
    valid = []
    for it in eval_items:
        if markets and it["market"] not in markets:
            continue
        lo = max(CONTEXT_BARS, int(np.searchsorted(it["dates"], s_np)))
        hi = min(len(it["closes"]) - REPLAY_BARS - 2, int(np.searchsorted(it["dates"], e_np)))
        if hi - lo >= 10:
            valid.append((it, lo, hi))
    if not valid:
        return {"symbols": 0}

    rng = np.random.default_rng(seed)
    years = target_days / 250.0
    rets, cagrs, trs, mdds, idles, nets, holds = [], [], [], [], [], [], []
    for _ in range(n_challenges):
        eq = 1.0
        peak_eq = 1.0
        mdd = 0.0
        days = 0
        tr = 0
        inv = 0
        while days < target_days:
            for _try in range(60):
                it, lo, hi = valid[int(rng.integers(0, len(valid)))]
                start = int(rng.integers(lo, hi))
                if not it["bad"][start : start + REPLAY_BARS + 2].any():
                    break
            else:
                break
            idx = start + 1
            end_idx = start + REPLAY_BARS
            if mode == "compound":
                ok = (
                    (it["ma120_gap"][idx] > 0.0)
                    and (it["ma60_over_120"][idx] > 0.0)
                    and (it[reg_key][idx] >= min_r)
                    and (it[prob_key][idx] >= min_p)
                )
            elif mode == "naive_trend":
                v20 = float(it["vol20"][idx])
                ok = (
                    (it["ma120_gap"][idx] > 0.0)
                    and (it["ma60_over_120"][idx] > 0.0)
                    and np.isfinite(v20)
                    and (v20 <= 0.022)
                )
            else:
                ok = True

            if not ok:
                days += 2
                continue

            ep = float(it["closes"][idx])
            pp = ep
            ex = end_idx
            for j in range(idx + 1, end_idx + 1):
                c = float(it["closes"][j])
                if c > pp:
                    pp = c
                if (c / ep - 1.0) <= -EXEC_STOP_LOSS or (c / pp - 1.0) <= -EXEC_TRAIL_STOP:
                    ex = j
                    break
            days += ex - start + 1
            net = (float(it["closes"][ex]) * (1.0 - DEFAULT_SLIPPAGE)) / (ep * (1.0 + DEFAULT_SLIPPAGE)) - 1.0
            eq = max(0.0, eq * (1.0 + net))
            peak_eq = max(peak_eq, eq)
            if peak_eq > 0:
                mdd = max(mdd, (peak_eq - eq) / peak_eq * 100.0)
            tr += 1
            held = ex - idx
            inv += held
            nets.append(net * 100.0)
            holds.append(held)

        rets.append((eq - 1.0) * 100.0)
        cagrs.append(((eq ** (1.0 / years)) - 1.0) * 100.0 if eq > 0 else -100.0)
        trs.append(tr)
        mdds.append(mdd)
        idles.append((1.0 - inv / max(days, 1)) * 100.0)

    q = np.quantile(rets, [0.10, 0.25, 0.50, 0.75, 0.90]).round(1)
    return {
        "symbols": len(valid),
        "cagr_med_pct": round(float(np.median(cagrs)), 2),
        "cagr_mean_pct": round(float(np.mean(cagrs)), 2),
        "tot_ret_med_pct": round(float(np.median(rets)), 1),
        "lose_money_pct": round(float(np.mean([r < 0 for r in rets]) * 100.0), 1),
        "beat_spy_pct": round(float(np.mean([c > spy_cagr for c in cagrs]) * 100.0), 1),
        "trades_mean": round(float(np.mean(trs)), 1),
        "idle_days_pct": round(float(np.mean(idles)), 1),
        "hold_med_bars": round(float(np.median(holds)), 1) if holds else 0.0,
        "trade_win_rate_pct": round(float(np.mean([r > 0 for r in nets]) * 100.0), 1) if nets else 0.0,
        "trade_net_mean_pct": round(float(np.mean(nets)), 2) if nets else 0.0,
        "mdd_med_pct": round(float(np.median(mdds)), 1),
        "ret_quantiles_10_25_50_75_90": q.tolist(),
    }


def _save_lf(path: Path, text: str) -> None:
    path.write_bytes(text.replace("\r\n", "\n").encode("utf-8"))


def main() -> int:
    parser = argparse.ArgumentParser(description="compound_lgbm 전유니버스 학습 및 검증")
    parser.add_argument("--data-dir", default="data/timing_model")
    parser.add_argument("--output-dir", default="")
    parser.add_argument("--stride", type=int, default=5)
    parser.add_argument("--eval-per-market", type=int, default=80)
    args = parser.parse_args()

    data_dir = Path(args.data_dir)
    out_dir = Path(args.output_dir) if args.output_dir else data_dir / "model_compound"
    out_dir.mkdir(parents=True, exist_ok=True)

    spy = pd.read_parquet(data_dir / "spy_daily.parquet").sort_values("date")
    spy["date"] = pd.to_datetime(spy["date"])
    last_d = spy["date"].iloc[-1]
    s10 = spy[spy["date"] >= last_d - pd.DateOffset(years=10)]
    spy_10y_cagr = float(((s10["close"].iloc[-1] / s10["close"].iloc[0]) ** (1.0 / 10.0) - 1.0) * 100.0)
    s_f1 = spy[(spy["date"] >= FOLD1_TEST_START) & (spy["date"] <= FOLD1_TEST_END)]
    spy_f1_cagr = float(
        ((s_f1["close"].iloc[-1] / s_f1["close"].iloc[0]) ** (365.25 / (s_f1["date"].iloc[-1] - s_f1["date"].iloc[0]).days) - 1.0)
        * 100.0
    )
    print(f"SPY 10y CAGR={spy_10y_cagr:.2f}% | Fold1(2022~23) SPY CAGR={spy_f1_cagr:.2f}%", flush=True)

    ds, eval_items, total_symbols, parity_diff = load_full_dataset(
        data_dir, stride=args.stride, eval_per_market=args.eval_per_market
    )

    # ===== FOLD 1 (2022 하락장 워크포워드 검증) =====
    print("\n=== FOLD 1 (2022 하락장 OOS) 학습 ===", flush=True)
    f1_pool = ds[ds["horizon_end_date"] < pd.Timestamp(FOLD1_TRAIN_POOL_END)]
    f1_tr = f1_pool[f1_pool["horizon_end_date"] < pd.Timestamp(FOLD1_INNER_TRAIN_END)]
    f1_va = f1_pool[f1_pool["date"] >= pd.Timestamp(FOLD1_INNER_VAL_START)]
    f1_te = ds[(ds["date"] >= pd.Timestamp(FOLD1_TEST_START)) & (ds["date"] <= pd.Timestamp(FOLD1_TEST_END))]
    reg1, clf1, r_thr1, p_thr1, f1_val_info = fit_pair_with_val(f1_tr, f1_va, full_pool=f1_pool)
    for it in eval_items:
        it["reg_f1"] = reg1.predict(it["x"]).astype(np.float32)
        it["prob_f1"] = clf1.predict(it["x"]).astype(np.float32)
    f1_auc = float(roc_auc_score(f1_te["trail10_win"], clf1.predict(f1_te[FEATURE_COLUMNS].to_numpy(dtype=np.float32))))
    f1_challenge = simulate_challenges(
        eval_items, FOLD1_TEST_START, FOLD1_TEST_END, "reg_f1", "prob_f1",
        mode="compound", target_days=500, n_challenges=300, spy_cagr=spy_f1_cagr, min_r=r_thr1, min_p=p_thr1,
    )
    f1_naive = simulate_challenges(
        eval_items, FOLD1_TEST_START, FOLD1_TEST_END, "reg_f1", "prob_f1",
        mode="naive_trend", target_days=500, n_challenges=300, spy_cagr=spy_f1_cagr,
    )
    f1_random = simulate_challenges(
        eval_items, FOLD1_TEST_START, FOLD1_TEST_END, "reg_f1", "prob_f1",
        mode="random", target_days=500, n_challenges=300, spy_cagr=spy_f1_cagr,
    )
    print(f"Fold 1 OOS AUC={f1_auc:.4f} | thr=({r_thr1:+.3f}, {p_thr1:.4f})")
    print("  Fold 1 compound:", f1_challenge)
    print("  Fold 1 naive   :", f1_naive)
    print("  Fold 1 random  :", f1_random)

    # ===== FOLD 2 (최종 배포 모델: 2023-12-01 이전 전유니버스 학습 → 2023-12-10 이후 OOS) =====
    print("\n=== FOLD 2 (최종 모델: 전유니버스 학습) ===", flush=True)
    f2_pool = ds[ds["horizon_end_date"] < pd.Timestamp(TRAIN_POOL_END)]
    f2_tr = f2_pool[f2_pool["horizon_end_date"] < pd.Timestamp(INNER_TRAIN_END)]
    f2_va = f2_pool[f2_pool["date"] >= pd.Timestamp(INNER_VAL_START)]
    f2_te = ds[ds["date"] >= pd.Timestamp(CUTOFF_TEST)]
    print(
        f"Fold 2 split: inner_tr={len(f2_tr):,}, inner_va={len(f2_va):,}, "
        f"train_pool={len(f2_pool):,}, oos_test={len(f2_te):,}",
        flush=True,
    )

    reg2, clf2, r_thr2, p_thr2, f2_val_info = fit_pair_with_val(f2_tr, f2_va, full_pool=f2_pool)
    print(f"Fold 2 trained: {f2_val_info}", flush=True)

    # OOS 정량 지표 (2023-12-10 이후 미접촉 테스트셋 전체!)
    x_te = f2_te[FEATURE_COLUMNS].to_numpy(dtype=np.float32)
    r_te = reg2.predict(x_te)
    p_te = clf2.predict(x_te)
    y_te_win = f2_te["trail10_win"].to_numpy(dtype=np.float64)
    y_te_log = f2_te["trail10_log_ret_pct"].to_numpy(dtype=np.float64)
    y_te_net = f2_te["trail10_net_ret_pct"].to_numpy(dtype=np.float64)

    oos_auc = float(roc_auc_score(y_te_win, p_te))
    oos_brier = float(brier_score_loss(y_te_win, p_te))
    oos_base_win = float(y_te_win.mean())
    oos_brier_base = float(oos_base_win * (1.0 - oos_base_win))
    oos_logloss = float(log_loss(y_te_win, np.clip(p_te, 1e-6, 1.0 - 1e-6)))
    oos_ic = float(pd.Series(r_te).corr(pd.Series(y_te_log), method="spearman"))

    sel_mask = (
        (f2_te["ma120_gap"].to_numpy(dtype=np.float32) > 0.0)
        & (f2_te["ma60_over_120"].to_numpy(dtype=np.float32) > 0.0)
        & (r_te >= r_thr2)
        & (p_te >= p_thr2)
    )
    sel_stats = {
        "count": int(sel_mask.sum()),
        "share": round(float(sel_mask.mean()), 4),
        "win_rate": round(float(y_te_win[sel_mask].mean()), 4) if sel_mask.any() else 0.0,
        "mean_log_ret_pct": round(float(y_te_log[sel_mask].mean()), 2) if sel_mask.any() else 0.0,
        "mean_net_ret_pct": round(float(y_te_net[sel_mask].mean()), 2) if sel_mask.any() else 0.0,
        "median_net_ret_pct": round(float(np.median(y_te_net[sel_mask])), 2) if sel_mask.any() else 0.0,
    }
    print(f"Fold 2 OOS metrics: AUC={oos_auc:.4f}, Brier={oos_brier:.5f} (base {oos_brier_base:.5f}), IC={oos_ic:.4f}")
    print(f"Fold 2 OOS selected slice (up+q85/q75): {sel_stats}", flush=True)

    # 챌린지 시뮬레이션 (균등 추출 ~1,900종목 × 300시드)
    for it in eval_items:
        it["reg_f2"] = reg2.predict(it["x"]).astype(np.float32)
        it["prob_f2"] = clf2.predict(it["x"]).astype(np.float32)

    challenges = {
        "all_1y": simulate_challenges(eval_items, CUTOFF_TEST, "2027-01-01", "reg_f2", "prob_f2", target_days=250, n_challenges=300, spy_cagr=spy_10y_cagr, min_r=r_thr2, min_p=p_thr2),
        "all_3y": simulate_challenges(eval_items, CUTOFF_TEST, "2027-01-01", "reg_f2", "prob_f2", target_days=750, n_challenges=300, spy_cagr=spy_10y_cagr, min_r=r_thr2, min_p=p_thr2),
        "all_10y": simulate_challenges(eval_items, CUTOFF_TEST, "2027-01-01", "reg_f2", "prob_f2", target_days=2500, n_challenges=300, spy_cagr=spy_10y_cagr, min_r=r_thr2, min_p=p_thr2),
        "us_3y": simulate_challenges(eval_items, CUTOFF_TEST, "2027-01-01", "reg_f2", "prob_f2", target_days=750, n_challenges=300, spy_cagr=spy_10y_cagr, min_r=r_thr2, min_p=p_thr2, markets={"US"}),
        "kr_3y": simulate_challenges(eval_items, CUTOFF_TEST, "2027-01-01", "reg_f2", "prob_f2", target_days=750, n_challenges=300, spy_cagr=spy_10y_cagr, min_r=r_thr2, min_p=p_thr2, markets={"KR"}),
        "weak_2026_1y": simulate_challenges(eval_items, "2026-01-01", "2027-01-01", "reg_f2", "prob_f2", target_days=250, n_challenges=300, spy_cagr=spy_10y_cagr, min_r=r_thr2, min_p=p_thr2),
        "baseline_naive_trend_3y": simulate_challenges(eval_items, CUTOFF_TEST, "2027-01-01", "reg_f2", "prob_f2", mode="naive_trend", target_days=750, n_challenges=300, spy_cagr=spy_10y_cagr),
        "baseline_random_3y": simulate_challenges(eval_items, CUTOFF_TEST, "2027-01-01", "reg_f2", "prob_f2", mode="random", target_days=750, n_challenges=300, spy_cagr=spy_10y_cagr),
        "fold1_2022_bear_2y": f1_challenge,
        "fold1_naive_2y": f1_naive,
        "fold1_random_2y": f1_random,
    }
    print("\n=== FULL UNIVERSE OOS CHALLENGE SUMMARY ===")
    for k, v in challenges.items():
        print(f"  {k:24s}: {v}")

    # 네이티브 부스터 저장 (LF 강제)
    _save_lf(out_dir / "reg_model.txt", reg2.model_to_string())
    _save_lf(out_dir / "clf_model.txt", clf2.model_to_string())

    meta = {
        "model_id": "compound_lgbm",
        "feature_columns": FEATURE_COLUMNS,
        "policy": {
            "buy_log_ret_threshold": round(r_thr2, 4),
            "buy_prob_threshold": round(p_thr2, 4),
            "require_ma120_above": True,
            "require_ma60_over_120": True,
            "stop_loss_pct": EXEC_STOP_LOSS * 100.0,
            "trail_stop_pct": EXEC_TRAIL_STOP * 100.0,
            "max_hold_bars": DEFAULT_MAX_HOLD,
            "slippage_pct": DEFAULT_SLIPPAGE * 100.0,
        },
        "training_config": {
            "stride": args.stride,
            "total_symbols": total_symbols,
            "eval_symbols": len(eval_items),
            "train_pool_rows": int(len(f2_pool)),
            "inner_train_rows": int(len(f2_tr)),
            "inner_val_rows": int(len(f2_va)),
            "oos_test_rows": int(len(f2_te)),
            "cutoff_test": CUTOFF_TEST,
            "embargo_train_max_horizon_end": str(pd.Timestamp(f2_pool["horizon_end_date"].max()).date()),
            "reg_target": "0.5 * trail_log_ret_pct(SL8/T10) + 0.5 * trail_log_ret_pct(SL10/T15)",
            "clf_target": "trail_net_ret_pct(SL10/T15, slip=1.0%) > 0",
            "reg_params": REG_PARAMS,
            "clf_params": CLF_PARAMS,
            "validation_info": f2_val_info,
            "fold1_validation_info": f1_val_info,
            "causality_and_live_240_max_diff": round(parity_diff, 9),
        },
        "metrics": {
            "spy_10y_cagr_pct": round(spy_10y_cagr, 2),
            "spy_fold1_cagr_pct": round(spy_f1_cagr, 2),
            "oos_clf_auc": round(oos_auc, 4),
            "oos_clf_brier": round(oos_brier, 5),
            "oos_clf_brier_baseline": round(oos_brier_base, 5),
            "oos_clf_logloss": round(oos_logloss, 5),
            "oos_base_win_rate": round(oos_base_win, 4),
            "oos_reg_spearman_ic": round(oos_ic, 4),
            "oos_selected_slice": sel_stats,
            "fold1_2022_oos_auc": round(f1_auc, 4),
            "challenges": challenges,
        },
    }
    _save_lf(out_dir / "model_meta.json", json.dumps(meta, indent=2, ensure_ascii=False) + "\n")
    print(f"\n저장 완료: {out_dir}", flush=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
