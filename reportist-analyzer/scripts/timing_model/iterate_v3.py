"""모델 반복 개선 실험 v3 — SPY를 이기는 조합을 찾을 때까지의 스윕.

아이디어(해부 결과에서 도출):
- 20일 라벨만으로는 비용을 넘는 엣지가 5일 지평부터 나타난다 → 5일 라벨 모델과 앙상블 추가.
- 구간 내부 되돌림/확장, 변동성 조정 모멘텀 등 새 피처 8개(OLD31+8).
- 정책: 단일봉 약신호 매도 대신 연속 약세 3봉 + 최소 보유 5봉, 기대수익 게이트,
  상승 구간 한정 매수, 임계값 분위수(70/80/85%)를 챌린지(시드 다수)로 비교한다.

평가 규율:
- 모델 학습/임계값은 cutoff 이전(학습 구간)만 사용한다.
- 챌린지는 평균·중앙값·SPY 대비 알파 승률을 함께 보고, 확정 검증은 전체 종목 30시드 +
  후반기 구간(eval_start 2025-06-01) 재실행으로 한다. 소수 시드 평균만으로 승격하지 않는다.

사용:
  python scripts/timing_model/iterate_v3.py --data-dir data/timing_model --stage all
산출물: data/timing_model/model/iterate_v3.json, v3_cache.pkl (재실행 시 재사용)
"""
from __future__ import annotations

import argparse
import json
import pickle
import sys
import time
import warnings
from pathlib import Path

import numpy as np
import pandas as pd

sys.path.insert(0, str(Path(__file__).resolve().parent))
sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

from experiment_v2 import OLD_COLUMNS, load_frames  # noqa: E402
from features import ROUNDTRIP_COST, build_features  # noqa: E402
from rl_env import EPISODE_BARS, RoundEnv, Series  # noqa: E402

V3_NEW = [
    "seg_dd_high_pct", "seg_up_from_low_pct", "sharpe20", "sharpe60",
    "ma20_120_slope", "vol_expand60", "gap_sum5", "close_loc_ma5",
]
NEW_COLUMNS = OLD_COLUMNS + V3_NEW
V4_NEW = ["ret20_range_pos", "rsi_vel5", "ma_align", "d52h_vel20", "seg_intensity60", "vol_climax_ratio"]
RK_COLS = ["ret_20d", "rsi14", "seg_cum_pct"]
NEW2_COLUMNS = NEW_COLUMNS + V4_NEW + [f"rk_{c}" for c in RK_COLS]
STOP_LOSS_PCT = -8.0
TAKE_PROFIT_PCT = 25.0
MAX_HOLD_BARS = 60

POLICIES = {
    "P0_current": {"sell_streak": 1, "min_hold": 0, "exp_gate": False, "momentum_only": False, "q": 0.80},
    "P1_streak3_hold5": {"sell_streak": 3, "min_hold": 5, "exp_gate": False, "momentum_only": False, "q": 0.80},
    "P2_streak3_expgate": {"sell_streak": 3, "min_hold": 5, "exp_gate": True, "momentum_only": False, "q": 0.80},
    "P3_streak3_momentum": {"sell_streak": 3, "min_hold": 5, "exp_gate": False, "momentum_only": True, "q": 0.80},
    "P4_streak3_q85": {"sell_streak": 3, "min_hold": 5, "exp_gate": False, "momentum_only": False, "q": 0.85},
    "P5_streak3_q70": {"sell_streak": 3, "min_hold": 5, "exp_gate": False, "momentum_only": False, "q": 0.70},
}
SWEEP_MODELS = ["OLD20", "OLD5", "NEW20", "NEW5", "ENS_OLD", "ENS_NEW"]

# 2차 정책: sell_thr는 모델별 학습구간 q40으로 치환해 스윕한다 (랭크 앙상블의 0.42 왜곡 교정)
POLICIES2 = {
    "R2A_mom_exp": {"sell_streak": 3, "min_hold": 5, "exp_gate": True, "exp_min": 0.0, "momentum_only": True, "min_seg_days": 0, "trail_pct": None, "q": 0.80},
    "R2B_exp1pct": {"sell_streak": 3, "min_hold": 5, "exp_gate": True, "exp_min": 0.01, "momentum_only": True, "min_seg_days": 0, "trail_pct": None, "q": 0.80},
    "R2C_minseg3": {"sell_streak": 3, "min_hold": 5, "exp_gate": True, "exp_min": 0.0, "momentum_only": True, "min_seg_days": 3, "trail_pct": None, "q": 0.80},
    "R2D_minseg6": {"sell_streak": 3, "min_hold": 5, "exp_gate": True, "exp_min": 0.0, "momentum_only": True, "min_seg_days": 6, "trail_pct": None, "q": 0.80},
    "R2E_trail10": {"sell_streak": 3, "min_hold": 5, "exp_gate": True, "exp_min": 0.0, "momentum_only": True, "min_seg_days": 0, "trail_pct": 0.10, "q": 0.80},
    "R2F_q90": {"sell_streak": 3, "min_hold": 5, "exp_gate": True, "exp_min": 0.0, "momentum_only": True, "min_seg_days": 0, "trail_pct": None, "q": 0.90},
    "R2G_exponly_minseg3": {"sell_streak": 3, "min_hold": 5, "exp_gate": True, "exp_min": 0.0, "momentum_only": False, "min_seg_days": 3, "trail_pct": None, "q": 0.80},
    "R2H_momonly_minseg3": {"sell_streak": 3, "min_hold": 5, "exp_gate": False, "exp_min": 0.0, "momentum_only": True, "min_seg_days": 3, "trail_pct": None, "q": 0.80},
    "R2I_hold10": {"sell_streak": 3, "min_hold": 10, "exp_gate": True, "exp_min": 0.0, "momentum_only": True, "min_seg_days": 0, "trail_pct": None, "q": 0.80},
    "R2J_streak2": {"sell_streak": 2, "min_hold": 5, "exp_gate": True, "exp_min": 0.0, "momentum_only": True, "min_seg_days": 0, "trail_pct": None, "q": 0.80},
}
SWEEP2_MODELS = ["OLD20", "NEW20", "ENS_OLD", "ENS_NEW", "NEW2_20D", "ENS_NEW2", "NEW2L_20D"]


def add_v3_features(feat: pd.DataFrame) -> None:
    """구간 내부 되돌림/확장 + 변동성 조정 모멘텀 등 v3 신규 피처를 제자리에 추가."""
    close = feat["close"].to_numpy(dtype=float)
    seg_days = feat["seg_days"].to_numpy(dtype=float)
    n = len(close)
    dd_high = np.full(n, np.nan)
    up_low = np.full(n, np.nan)
    starts = np.flatnonzero(seg_days == 1.0)
    ends = np.append(starts[1:], n) if len(starts) else starts
    for s, e in zip(starts, ends, strict=False):
        seg = close[s:e]
        if len(seg) == 0:
            continue
        cmax = np.maximum.accumulate(seg)
        cmin = np.minimum.accumulate(seg)
        dd_high[s:e] = np.where(cmax > 0, seg / np.where(cmax == 0, 1.0, cmax) - 1.0, np.nan)
        up_low[s:e] = np.where(cmin > 0, seg / np.where(cmin == 0, 1.0, cmin) - 1.0, np.nan)
    feat["seg_dd_high_pct"] = dd_high
    feat["seg_up_from_low_pct"] = up_low
    vol20 = feat["vol_20d"].to_numpy(dtype=float)
    vol60 = feat["vol_60d"].to_numpy(dtype=float)
    feat["sharpe20"] = np.where(vol20 > 0, feat["ret_20d"].to_numpy(dtype=float) / (vol20 * np.sqrt(20)), np.nan)
    feat["sharpe60"] = np.where(vol60 > 0, feat["ret_60d"].to_numpy(dtype=float) / (vol60 * np.sqrt(60)), np.nan)
    feat["ma20_120_slope"] = feat["ma20_gap"].to_numpy(dtype=float) - feat["ma120_gap"].to_numpy(dtype=float)
    log_vol = feat["log_volume"]
    feat["vol_expand60"] = (log_vol - log_vol.rolling(60).mean()).to_numpy(dtype=float)
    feat["gap_sum5"] = feat["gap_pct"].rolling(5).sum().to_numpy(dtype=float)
    feat["close_loc_ma5"] = feat["close_loc"].rolling(5).mean().to_numpy(dtype=float)


def add_v4_features(feat: pd.DataFrame) -> None:
    ret20 = feat["ret_20d"]
    rmin = ret20.rolling(250, min_periods=60).min()
    rmax = ret20.rolling(250, min_periods=60).max()
    feat["ret20_range_pos"] = ((ret20 - rmin) / (rmax - rmin).replace(0, np.nan)).to_numpy(dtype=float)
    feat["rsi_vel5"] = (feat["rsi14"] - feat["rsi14"].shift(5)).to_numpy(dtype=float)
    align = pd.DataFrame(
        {c: (feat[c] > 0).astype(float).where(feat[c].notna()) for c in ("ma5_gap", "ma20_gap", "ma60_gap", "ma120_gap")}
    )
    feat["ma_align"] = align.mean(axis=1).to_numpy(dtype=float)
    feat["d52h_vel20"] = (feat["dist_52w_high"] - feat["dist_52w_high"].shift(20)).to_numpy(dtype=float)
    seg_reset = (feat["seg_days"] == 1.0).astype(float)
    feat["seg_intensity60"] = seg_reset.rolling(60).mean().to_numpy(dtype=float)
    vr = feat["volume_ratio_20"]
    feat["vol_climax_ratio"] = (vr / vr.rolling(20).max().replace(0, np.nan)).to_numpy(dtype=float)


def add_cross_ranks(per_symbol: dict) -> None:
    """날짜별 횡단면 백분위 랭크(240봉 이후)를 numpy로 계산해 피처로 붙인다."""
    symbols_sorted = sorted(per_symbol.keys())
    for col in RK_COLS:
        date_parts: list[np.ndarray] = []
        val_parts: list[np.ndarray] = []
        spans: list[tuple[str, int]] = []
        for sym in symbols_sorted:
            sub = per_symbol[sym].iloc[240:]
            date_parts.append(sub["date"].to_numpy(dtype="datetime64[D]").astype(np.int64))
            val_parts.append(pd.to_numeric(sub[col], errors="coerce").to_numpy(dtype=np.float64))
            spans.append((sym, len(sub)))
        dates = np.concatenate(date_parts)
        vals = np.concatenate(val_parts)
        del date_parts, val_parts
        order = np.argsort(dates, kind="stable")
        d_sorted = dates[order]
        v_sorted = vals[order]
        del dates, vals
        rank_sorted = np.full(len(d_sorted), np.nan)
        _uniq, starts = np.unique(d_sorted, return_index=True)
        ends = np.append(starts[1:], len(d_sorted))
        for s, e in zip(starts, ends, strict=False):
            grp = v_sorted[s:e]
            finite = ~np.isnan(grp)
            n_fin = int(finite.sum())
            if n_fin == 0:
                continue
            ord_g = np.argsort(grp[finite], kind="stable")
            r = np.empty(n_fin, dtype=np.float64)
            r[ord_g] = np.arange(1, n_fin + 1) / n_fin
            ranks = np.full(len(grp), np.nan)
            ranks[finite] = r
            rank_sorted[s:e] = ranks
        del d_sorted, v_sorted
        rank_all = np.empty(len(rank_sorted))
        rank_all[order] = rank_sorted
        del order, rank_sorted
        off = 0
        for sym, n in spans:
            feat = per_symbol[sym]
            arr = np.full(len(feat), np.nan)
            arr[240:] = rank_all[off : off + n]
            feat[f"rk_{col}"] = arr
            off += n
        del rank_all


def booster_predict(booster, x: np.ndarray) -> np.ndarray:
    return np.asarray(booster.predict(x), dtype=np.float64)


def predict_rows(booster, df: pd.DataFrame, cols: list[str], chunk: int = 400_000) -> np.ndarray:
    out = np.empty(len(df), dtype=np.float64)
    for i in range(0, len(df), chunk):
        part = df.iloc[i : i + chunk]
        out[i : i + len(part)] = booster_predict(booster, part[cols].to_numpy(dtype=np.float32))
    return out


def rank_transform(p: np.ndarray, sorted_sample: np.ndarray) -> np.ndarray:
    return np.searchsorted(sorted_sample, p, side="left") / max(len(sorted_sample), 1)


def build_stage(args, data_dir: Path) -> dict:
    import lightgbm as lgb
    from sklearn.metrics import roc_auc_score

    started = time.time()
    benchmark = pd.read_parquet(data_dir / "spy_daily.parquet") if (data_dir / "spy_daily.parquet").exists() else None
    frames = load_frames(data_dir, args.max_symbols)
    print(f"프레임 {len(frames)}종목 ({time.time() - started:.0f}s)", flush=True)

    per_symbol: dict[str, pd.DataFrame] = {}
    for symbol, group in frames.items():
        feat = build_features(group, benchmark=benchmark)
        if feat.empty or len(feat) < 400:
            continue
        add_v3_features(feat)
        if args.v4:
            add_v4_features(feat)
        per_symbol[str(symbol)] = feat
    del frames
    if args.v4:
        add_cross_ranks(per_symbol)
        print(f"횡단면 랭크 완료 ({time.time() - started:.0f}s)", flush=True)
    sampled_rows: list[pd.DataFrame] = []
    for feat in per_symbol.values():
        sampled = feat.iloc[240::5].copy()
        sampled = sampled.dropna(subset=["fut_ret_20d_net"])
        sampled_rows.append(sampled)
    dataset = pd.concat(sampled_rows, ignore_index=True)
    del sampled_rows
    dataset["date"] = pd.to_datetime(dataset["date"])
    dataset["fut5_net"] = (1.0 + dataset["fut_ret_5d"]) * (1.0 - ROUNDTRIP_COST) - 1.0
    dataset["label_profit_5d"] = np.where(dataset["fut_ret_5d"].notna(), (dataset["fut5_net"] > 0).astype(float), np.nan)
    meta = json.loads((data_dir / "model" / "model_meta.json").read_text(encoding="utf-8"))
    cutoff = str(meta.get("metrics", {}).get("cutoff", "2023-11-19"))
    train = dataset[dataset["date"] < cutoff]
    test = dataset[dataset["date"] >= cutoff]
    print(f"종목 {len(per_symbol)} 학습 {len(train)} 테스트 {len(test)} ({time.time() - started:.0f}s)", flush=True)

    def train_clf(cols, label_col, _train=train):
        clf = lgb.LGBMClassifier(
            n_estimators=args.n_estimators, learning_rate=0.05, num_leaves=63,
            subsample=0.85, colsample_bytree=0.85, random_state=args.seed, n_jobs=-1, verbose=-1,
        )
        clf.fit(_train[cols], _train[label_col].astype(int))
        return clf

    models = {
        "OLD20": (train_clf(OLD_COLUMNS, "label_profit_20d"), OLD_COLUMNS),
        "OLD5": (train_clf(OLD_COLUMNS, "label_profit_5d"), OLD_COLUMNS),
        "NEW20": (train_clf(NEW_COLUMNS, "label_profit_20d"), NEW_COLUMNS),
        "NEW5": (train_clf(NEW_COLUMNS, "label_profit_5d"), NEW_COLUMNS),
    }
    if args.v4:
        models["NEW2_20D"] = (train_clf(NEW2_COLUMNS, "label_profit_20d"), NEW2_COLUMNS)
        models["NEW2_5D"] = (train_clf(NEW2_COLUMNS, "label_profit_5d"), NEW2_COLUMNS)
        # 랭크 없는 배포 가능 버전 (서버는 단일 종목 봉만 받으므로 횡단면 랭크 계산 불가)
        models["NEW2L_20D"] = (train_clf(NEW_COLUMNS + V4_NEW, "label_profit_20d"), NEW_COLUMNS + V4_NEW)
    reg = lgb.LGBMRegressor(
        n_estimators=args.n_estimators, learning_rate=0.05, num_leaves=63,
        subsample=0.85, colsample_bytree=0.85, random_state=args.seed, n_jobs=-1, verbose=-1,
    )
    reg.fit(train[OLD_COLUMNS], train["fut_ret_20d_net"].clip(-0.6, 1.5))
    reg2 = None
    if args.v4:
        reg2 = lgb.LGBMRegressor(
            n_estimators=args.n_estimators, learning_rate=0.05, num_leaves=63,
            subsample=0.85, colsample_bytree=0.85, random_state=args.seed, n_jobs=-1, verbose=-1,
        )
        reg2.fit(train[NEW2_COLUMNS], train["fut_ret_20d_net"].clip(-0.6, 1.5))
    print(f"학습 완료 ({time.time() - started:.0f}s)", flush=True)

    train_probs: dict[str, np.ndarray] = {}
    test_probs: dict[str, np.ndarray] = {}
    for name, (clf, cols) in models.items():
        train_probs[name] = predict_rows(clf.booster_, train, cols)
        test_probs[name] = predict_rows(clf.booster_, test, cols)
    exp_test = predict_rows(reg.booster_, test, OLD_COLUMNS)

    sorted_samples = {name: np.sort(p[::10]) for name, p in train_probs.items()}
    ens_pairs = [("ENS_OLD", "OLD20", "OLD5"), ("ENS_NEW", "NEW20", "NEW5")]
    if args.v4:
        ens_pairs.append(("ENS_NEW2", "NEW2_20D", "NEW2_5D"))
    for ens_name, a, b in ens_pairs:
        train_probs[ens_name] = 0.5 * (
            rank_transform(train_probs[a], sorted_samples[a]) + rank_transform(train_probs[b], sorted_samples[b])
        )
        test_probs[ens_name] = 0.5 * (
            rank_transform(test_probs[a], sorted_samples[a]) + rank_transform(test_probs[b], sorted_samples[b])
        )

    thresholds = {
        name: {f"q{int(q * 100)}": float(np.quantile(p, q)) for q in (0.70, 0.80, 0.85)}
        for name, p in train_probs.items()
    }

    y20 = test["label_profit_20d"].astype(int).to_numpy()
    fut20 = np.asarray(test["fut_ret_20d_net"].to_numpy(dtype=float))
    fut5 = test["fut5_net"].to_numpy(dtype=float)
    # Yahoo 이상봉이 평균을 지배하지 않도록 (|20일|>500% 또는 |5일|>200% 제외) 지표 계산
    clean = (np.abs(fut20) <= 5.0) & (np.abs(fut5) <= 2.0)
    y20c = y20[clean]
    fut20c = fut20[clean]
    fut5c = fut5[clean]
    y5c = (fut5c > 0).astype(int)
    metrics: dict = {}
    for name, p_all in test_probs.items():
        p = p_all[clean]
        thr = float(np.quantile(p, 0.8))
        sel = p >= thr
        metrics[name] = {
            "auc20": round(float(roc_auc_score(y20c, p)), 4),
            "auc5": round(float(roc_auc_score(y5c, p)), 4),
            "top20_mean_fut20": round(float(np.mean(fut20c[sel])) * 100, 3),
            "top20_median_fut20": round(float(np.median(fut20c[sel])) * 100, 3),
            "top20_win20": round(float(np.mean(fut20c[sel] > 0)) * 100, 2),
            "top20_mean_fut5": round(float(np.mean(fut5c[sel])) * 100, 3),
            "metrics_clean": True,
        }
        print(f"[metrics {name}] {metrics[name]}", flush=True)

    # 진입 신호 교차표 (OLD20 기준): 구간 방향/나이/기대수익 부호별 실현
    p_old = test_probs["OLD20"][clean]
    buy_mask = p_old >= thresholds["OLD20"]["q80"]
    test_clean = test[clean]
    tb = pd.DataFrame(
        {
            "buy": buy_mask,
            "seg_dir": test_clean["seg_direction"].to_numpy(dtype=float),
            "seg_days": test_clean["seg_days"].to_numpy(dtype=float),
            "exp": exp_test[clean],
            "fut20": fut20c,
        }
    )
    crosstab: dict = {}
    buys = tb[tb["buy"]]
    def _summ(df: pd.DataFrame) -> dict:
        if len(df) == 0:
            return {"n": 0}
        return {
            "n": int(len(df)),
            "mean_fut20": round(float(df["fut20"].mean()) * 100, 3),
            "median_fut20": round(float(df["fut20"].median()) * 100, 3),
            "win20": round(float((df["fut20"] > 0).mean()) * 100, 2),
        }
    crosstab["seg_up"] = _summ(buys[buys["seg_dir"] > 0])
    crosstab["seg_down"] = _summ(buys[buys["seg_dir"] < 0])
    crosstab["exp_pos"] = _summ(buys[buys["exp"] > 0])
    crosstab["exp_neg"] = _summ(buys[buys["exp"] <= 0])
    for lo, hi, nm in ((1, 1, "d1"), (2, 2, "d2"), (3, 3, "d3"), (4, 5, "d4_5"), (6, 8, "d6_8"), (9, 10_000, "d9p")):
        crosstab[nm] = _summ(buys[(buys["seg_days"] >= lo) & (buys["seg_days"] <= hi)])
    print(f"[crosstab OLD20 buys] {json.dumps(crosstab)}", flush=True)

    # --- 종목별 예측을 청크 단위로 배치해 캐시 생성 ---
    cache: dict[str, dict] = {}
    symbols_sorted = sorted(per_symbol.keys())
    chunk_n = 100
    for ci in range(0, len(symbols_sorted), chunk_n):
        chunk_syms = symbols_sorted[ci : ci + chunk_n]
        mats: dict[str, np.ndarray] = {}
        for name, (_clf, cols) in models.items():
            mats[name] = np.vstack([per_symbol[s][cols].to_numpy(dtype=np.float32) for s in chunk_syms])
        exp_mat = np.vstack([per_symbol[s][OLD_COLUMNS].to_numpy(dtype=np.float32) for s in chunk_syms])
        exp2_mat = (
            np.vstack([per_symbol[s][NEW2_COLUMNS].to_numpy(dtype=np.float32) for s in chunk_syms])
            if reg2 is not None
            else None
        )
        preds = {name: booster_predict(models[name][0].booster_, mats[name]) for name in models}
        exp_pred = booster_predict(reg.booster_, exp_mat)
        exp2_pred = booster_predict(reg2.booster_, exp2_mat) if reg2 is not None and exp2_mat is not None else None
        off = 0
        for s in chunk_syms:
            n = len(per_symbol[s])
            probs = {name: preds[name][off : off + n].astype(np.float32) for name in models}
            probs["ENS_OLD"] = (
                0.5 * (rank_transform(probs["OLD20"].astype(np.float64), sorted_samples["OLD20"])
                       + rank_transform(probs["OLD5"].astype(np.float64), sorted_samples["OLD5"]))
            ).astype(np.float32)
            probs["ENS_NEW"] = (
                0.5 * (rank_transform(probs["NEW20"].astype(np.float64), sorted_samples["NEW20"])
                       + rank_transform(probs["NEW5"].astype(np.float64), sorted_samples["NEW5"]))
            ).astype(np.float32)
            if "NEW2_20D" in probs:
                probs["ENS_NEW2"] = (
                    0.5 * (rank_transform(probs["NEW2_20D"].astype(np.float64), sorted_samples["NEW2_20D"])
                           + rank_transform(probs["NEW2_5D"].astype(np.float64), sorted_samples["NEW2_5D"]))
                ).astype(np.float32)
            feat = per_symbol[s]
            closes = feat["close"].to_numpy(dtype=float)
            daily = np.zeros(len(closes))
            daily[1:] = closes[1:] / closes[:-1] - 1.0
            cache[s] = {
                "days": feat["date"].to_numpy(dtype="datetime64[D]").astype(np.int32),
                "closes": closes.astype(np.float32),
                "seg_dir": feat["seg_direction"].to_numpy(dtype=np.int8),
                "seg_days": feat["seg_days"].to_numpy(dtype=np.int16),
                "probs": probs,
                "exp": exp_pred[off : off + n].astype(np.float32),
                "exp_new": (
                    exp2_pred[off : off + n].astype(np.float32)
                    if exp2_pred is not None
                    else exp_pred[off : off + n].astype(np.float32)
                ),
                "bad": np.abs(daily) > 1.0,
            }
            off += n
        if (ci // chunk_n) % 20 == 0:
            print(f"캐시 {min(ci + chunk_n, len(symbols_sorted))}/{len(symbols_sorted)} ({time.time() - started:.0f}s)", flush=True)
    del per_symbol, dataset, train, test

    cache_path = Path(args.cache) if args.cache else data_dir / "model" / "v3_cache.pkl"
    with cache_path.open("wb") as fh:
        pickle.dump(
            {"cache": cache, "thresholds": thresholds, "metrics": metrics, "crosstab": crosstab, "cutoff": cutoff},
            fh, protocol=4,
        )
    print(f"캐시 저장 {cache_path} ({time.time() - started:.0f}s)", flush=True)
    return {"cutoff": cutoff, "thresholds": thresholds, "metrics": metrics, "crosstab": crosstab, "cache_path": str(cache_path)}


def load_cache(args, data_dir: Path) -> dict:
    cache_path = Path(args.cache) if args.cache else data_dir / "model" / "v3_cache.pkl"
    with cache_path.open("rb") as fh:
        return pickle.load(fh)


def make_series(cache: dict, model_name: str, symbols: list[str]) -> list[Series]:
    out: list[Series] = []
    for s in symbols:
        e = cache[s]
        n = len(e["closes"])
        out.append(
            Series(
                symbol=s,
                dates=e["days"].astype("datetime64[D]"),
                closes=e["closes"].astype(np.float64),
                features=np.zeros((n, 1), dtype=np.float32),
                prob=e["probs"][model_name].astype(np.float64),
                exp_ret=e["exp_new"].astype(np.float64) if model_name.startswith("NEW2") and "exp_new" in e else e["exp"].astype(np.float64),
                bad=e["bad"],
            )
        )
    return out


def play_seed(env: RoundEnv, entry: dict, cfg: dict, thr: float) -> dict:
    """이미 reset된 에피소드 1개를 정책으로 플레이하고 실현을 반환."""
    s = env.series
    weak_streak = 0
    bought = False
    steps = 0
    peak = 0.0
    sell_thr = float(cfg.get("sell_thr", 0.42))
    for _ in range(EPISODE_BARS + 2):
        t = int(env.t)
        prob = float(s.prob[t])
        exp = float(s.exp_ret[t])
        close_t = float(s.closes[t])
        pnl = (close_t / env.entry_price - 1.0) * 100.0 if env.holding and env.entry_price > 0 else None
        if env.holding:
            peak = max(peak, close_t)
            trail_pct = cfg.get("trail_pct")
            trail_sell = trail_pct is not None and peak > 0 and close_t <= peak * (1.0 - float(trail_pct))
            hard_sell = (
                (pnl is not None and pnl <= STOP_LOSS_PCT)
                or (pnl is not None and pnl >= TAKE_PROFIT_PCT)
                or env.held >= MAX_HOLD_BARS
                or trail_sell
            )
            weak = prob < sell_thr or exp < -0.02
            weak_streak = weak_streak + 1 if weak else 0
            signal_sell = env.held >= cfg["min_hold"] and weak_streak >= cfg["sell_streak"]
            action = 2 if (hard_sell or signal_sell) else 1
        else:
            weak_streak = 0
            peak = 0.0
            seg_dir = int(entry["seg_dir"][t])
            ok = prob >= thr
            if ok and cfg.get("exp_gate") and exp <= float(cfg.get("exp_min", 0.0)):
                ok = False
            if ok and cfg.get("momentum_only") and seg_dir <= 0:
                ok = False
            if ok and int(entry["seg_days"][t]) < int(cfg.get("min_seg_days", 0)):
                ok = False
            if ok:
                action = 0
                bought = True
                peak = close_t
            elif env.elapsed >= 5:
                action = 3
            else:
                action = 1
        _, _, done, _einfo = env.step(action)
        steps += 1
        if done:
            break
    return {"steps": steps, "bought": bought}


def compute_quantiles(cache: dict, cutoff: str) -> dict:
    """캐시 확률 배열에서 학습구간(cutoff 이전) 분위수를 모델별로 계산."""
    cut_day = int(np.datetime64(cutoff, "D").astype(np.int64))
    model_names = list(next(iter(cache.values()))["probs"].keys())
    samples: dict[str, list[np.ndarray]] = {name: [] for name in model_names}
    for e in cache.values():
        mask = e["days"] < cut_day
        idx = np.flatnonzero(mask)[::7]
        if len(idx) == 0:
            continue
        for name in model_names:
            samples[name].append(e["probs"][name][idx].astype(np.float64))
    out: dict[str, dict] = {}
    for name in model_names:
        all_p = np.concatenate(samples[name]) if samples[name] else np.array([0.5])
        out[name] = {f"q{int(q * 100)}": float(np.quantile(all_p, q)) for q in (0.30, 0.40, 0.50, 0.60, 0.70, 0.80, 0.85, 0.90)}
    return out


def run_challenge(cache: dict, spy: dict, model_name: str, policy_name: str, thr: float,
                  symbols: list[str], seeds: int, cutoff: str, eval_start: str | None = None,
                  cfg: dict | None = None, seed_offset: int = 0) -> dict:
    cfg = cfg if cfg is not None else POLICIES[policy_name]
    series_list = make_series(cache, model_name, symbols)
    entry_by_symbol = {s: cache[s] for s in symbols}
    results = []
    for seed in range(seeds):
        rng = np.random.default_rng(1000 + seed_offset + seed)
        env = RoundEnv(series_list, spy, rng, eval_start=eval_start or cutoff)
        env.set_standardizer(np.zeros(1), np.ones(1))
        capital = 1.0
        days = 0
        trades = 0
        wins = 0
        first_date = None
        last_date = None
        guard = 0
        while days < 2500 and guard < 5000:
            guard += 1
            _obs, info = env.reset()
            if first_date is None:
                first_date = str(env.series.dates[env.start])[:10]
            entry = entry_by_symbol[str(env.series.symbol)]
            played = play_seed(env, entry, cfg, thr)
            capital *= float(env.equity)
            days += played["steps"]
            last_date = str(env.series.dates[min(env.t, len(env.series.dates) - 1)])[:10]
            if played["bought"]:
                trades += 1
                if env.equity > 1.0:
                    wins += 1
        spy_growth = 1.0
        if first_date in spy and last_date in spy and spy[first_date] > 0:
            spy_growth = spy[last_date] / spy[first_date]
        results.append(
            {
                "seed": seed,
                "final_capital_x": round(capital, 4),
                "alpha_pct_vs_spy_span": round((capital / spy_growth - 1.0) * 100.0, 2),
                "trades": trades,
                "win_rate": round(wins / trades, 3) if trades else 0.0,
                "days": days,
            }
        )
    finals = np.array([r["final_capital_x"] for r in results], dtype=float)
    alphas = np.array([r["alpha_pct_vs_spy_span"] for r in results], dtype=float)
    return {
        "model": model_name,
        "policy": policy_name,
        "threshold": thr,
        "cfg": cfg,
        "seeds_n": seeds,
        "mean_final_capital_x": round(float(finals.mean()), 4),
        "median_final_capital_x": round(float(np.median(finals)), 4),
        "mean_alpha_pct": round(float(alphas.mean()), 2),
        "median_alpha_pct": round(float(np.median(alphas)), 2),
        "alpha_win_rate": round(float(np.mean(alphas > 0)), 3),
        "mean_trades": round(float(np.mean([r["trades"] for r in results])), 1),
        "results": results,
    }


def fixed_period_check(cache: dict, spy: dict, cutoff: str, quantiles: dict) -> dict:
    """고정 기간(테스트 구간) 동일 날짜 SPY 20일 수익률 대비 쌍별 초과수익."""
    cut_day = int(np.datetime64(cutoff, "D").astype(np.int64))
    spy_items = sorted(spy.items())
    spy_days = np.array([d for d, _c in spy_items], dtype="datetime64[D]").astype(np.int64)
    spy_close = np.array([c for _d, c in spy_items], dtype=np.float64)
    futs, spy_futs, exps, seg_days_arr, seg_dir_arr = [], [], [], [], []
    probs: dict[str, list[np.ndarray]] = {}
    for e in cache.values():
        closes = e["closes"].astype(np.float64)
        n = len(closes)
        if n < 280:
            continue
        idx = np.arange(240, n - 20, 5)
        idx = idx[e["days"][idx] >= cut_day]
        if len(idx) == 0:
            continue
        fut = (closes[idx + 20] / closes[idx] - 1.0)
        fut_net = (1.0 + fut) * (1.0 - ROUNDTRIP_COST) - 1.0
        sidx = np.searchsorted(spy_days, e["days"][idx].astype(np.int64), side="right") - 1
        valid_spy = (sidx >= 0) & (sidx + 20 < len(spy_close))
        if not valid_spy.any():
            continue
        idx = idx[valid_spy]
        fut_net = fut_net[valid_spy]
        sidx = sidx[valid_spy]
        spy_fut_net = (spy_close[sidx + 20] / spy_close[sidx]) * (1.0 - ROUNDTRIP_COST) - 1.0
        keep = (np.abs(fut_net) <= 5.0) & (np.abs(spy_fut_net) <= 2.0)
        if not keep.any():
            continue
        futs.append(fut_net[keep])
        spy_futs.append(spy_fut_net[keep])
        exps.append(e["exp"][idx[keep]].astype(np.float64))
        seg_days_arr.append(e["seg_days"][idx[keep]].astype(np.float64))
        seg_dir_arr.append(e["seg_dir"][idx[keep]].astype(np.float64))
        for name in ("OLD20", "NEW20", "ENS_OLD", "ENS_NEW", "NEW2_20D", "ENS_NEW2"):
            if name in e["probs"]:
                probs.setdefault(name, []).append(e["probs"][name][idx[keep]].astype(np.float64))
    fut20 = np.concatenate(futs)
    spy20 = np.concatenate(spy_futs)
    exp_arr = np.concatenate(exps)
    seg_days_all = np.concatenate(seg_days_arr)
    seg_dir_all = np.concatenate(seg_dir_arr)
    prob_all = {k: np.concatenate(v) for k, v in probs.items()}

    def summ(mask: np.ndarray) -> dict:
        if not mask.any():
            return {"n": 0}
        excess = fut20[mask] - spy20[mask]
        return {
            "n": int(mask.sum()),
            "mean_fut20_pct": round(float(np.mean(fut20[mask])) * 100, 3),
            "median_fut20_pct": round(float(np.median(fut20[mask])) * 100, 3),
            "win20_pct": round(float(np.mean(fut20[mask] > 0)) * 100, 2),
            "mean_excess_vs_spy_pct": round(float(np.mean(excess)) * 100, 3),
            "median_excess_vs_spy_pct": round(float(np.median(excess)) * 100, 3),
            "excess_win_pct": round(float(np.mean(excess > 0)) * 100, 2),
        }

    def q(model_name: str, qn: str) -> float:
        return float(quantiles[model_name][qn])

    gates = {
        "ALL_base": np.ones(len(fut20), dtype=bool),
        "SPY_same_bars": None,
        "OLD20_P0gate": prob_all["OLD20"] >= q("OLD20", "q80"),
        "OLD20_R2Ggate": (prob_all["OLD20"] >= q("OLD20", "q80")) & (exp_arr > 0) & (seg_days_all >= 3),
        "OLD20_R2Amom_gate": (prob_all["OLD20"] >= q("OLD20", "q80")) & (exp_arr > 0) & (seg_dir_all > 0),
        "NEW20_q80": prob_all["NEW20"] >= q("NEW20", "q80"),
        "ENS_OLD_q80": prob_all["ENS_OLD"] >= q("ENS_OLD", "q80"),
        "ENS_NEW_q90": prob_all["ENS_NEW"] >= q("ENS_NEW", "q90"),
    }
    if "NEW2_20D" in prob_all:
        gates["NEW2_20D_q80"] = prob_all["NEW2_20D"] >= q("NEW2_20D", "q80")
        gates["NEW2_20D_R2Ggate"] = (prob_all["NEW2_20D"] >= q("NEW2_20D", "q80")) & (exp_arr > 0) & (seg_days_all >= 3)
    if "ENS_NEW2" in prob_all:
        gates["ENS_NEW2_q90"] = prob_all["ENS_NEW2"] >= q("ENS_NEW2", "q90")
    out: dict = {
        "n_bars": int(len(fut20)),
        "spy_mean_fut20_pct": round(float(np.mean(spy20)) * 100, 3),
        "spy_median_fut20_pct": round(float(np.median(spy20)) * 100, 3),
        "gates": {},
    }
    for name, mask in gates.items():
        if name == "SPY_same_bars":
            out["gates"][name] = {
                "n": int(len(spy20)),
                "mean_fut20_pct": out["spy_mean_fut20_pct"],
                "median_fut20_pct": out["spy_median_fut20_pct"],
            }
        else:
            out["gates"][name] = summ(mask)
        print(f"[fixedcheck] {name} {out['gates'][name]}", flush=True)
    return out


def subset_symbols(all_symbols: list[str], limit: int) -> list[str]:
    if limit <= 0 or limit >= len(all_symbols):
        return list(all_symbols)
    idx = np.linspace(0, len(all_symbols) - 1, limit).astype(int)
    seen: dict[str, None] = {}
    for i in idx:
        seen[all_symbols[int(i)]] = None
    return list(seen.keys())


def main() -> int:
    warnings.filterwarnings("ignore", category=RuntimeWarning)
    parser = argparse.ArgumentParser(description="v3 반복 개선 스윕")
    parser.add_argument("--data-dir", default="data/timing_model")
    parser.add_argument("--stage", choices=["build", "sweep", "confirm", "sweep2", "confirm2", "fixedcheck", "all"], default="all")
    parser.add_argument("--max-symbols", type=int, default=12000)
    parser.add_argument("--cache", default="", help="기본 data-dir/model/v3_cache.pkl")
    parser.add_argument("--rebuild", action="store_true")
    parser.add_argument("--challenge-symbols", type=int, default=2500)
    parser.add_argument("--seeds", type=int, default=10)
    parser.add_argument("--confirm-seeds", type=int, default=30)
    parser.add_argument("--n-estimators", type=int, default=600)
    parser.add_argument("--seed", type=int, default=42)
    parser.add_argument("--v4", action="store_true", help="v4 피처+횡단면 랭크와 NEW2 모델 추가 빌드")
    parser.add_argument("--out", default="", help="리포트 JSON 경로(기본 data-dir/model/iterate_v3.json)")
    args = parser.parse_args()

    data_dir = Path(args.data_dir)
    cache_path = Path(args.cache) if args.cache else data_dir / "model" / "v3_cache.pkl"
    out_path = Path(args.out) if args.out else data_dir / "model" / "iterate_v3.json"
    started = time.time()

    benchmark = pd.read_parquet(data_dir / "spy_daily.parquet") if (data_dir / "spy_daily.parquet").exists() else None
    spy = {}
    if benchmark is not None:
        spy = {str(d)[:10]: float(c) for d, c in zip(benchmark["date"].astype(str), benchmark["close"], strict=False)}

    report: dict = {}
    if out_path.exists() and args.stage != "build" and not args.rebuild:
        try:
            report = json.loads(out_path.read_text(encoding="utf-8"))
        except Exception:
            report = {}

    payload = None
    if args.stage in ("build", "all") and (args.rebuild or not cache_path.exists()):
        built = build_stage(args, data_dir)
        report.update({k: built[k] for k in ("cutoff", "thresholds", "metrics", "crosstab")})
        out_path.write_text(json.dumps(report, indent=2, ensure_ascii=False), encoding="utf-8")
    if cache_path.exists():
        payload = load_cache(args, data_dir)
        for k in ("cutoff", "thresholds", "metrics", "crosstab"):
            report.setdefault(k, payload.get(k))
    if payload is None:
        print("캐시가 없어 sweep/confirm을 건너뜁니다. --stage build를 먼저 실행하세요.", flush=True)
        return 0

    cache = payload["cache"]
    thresholds = payload["thresholds"]
    cutoff = str(payload["cutoff"])
    all_symbols = sorted(cache.keys())

    def thr_for(model_name: str, policy_name: str) -> float:
        q = POLICIES[policy_name]["q"]
        return float(thresholds[model_name][f"q{int(q * 100)}"])

    if args.stage in ("sweep", "all"):
        sweep_symbols = subset_symbols(all_symbols, args.challenge_symbols)
        sweep: list[dict] = []
        for model_name in SWEEP_MODELS:
            for policy_name in POLICIES:
                res = run_challenge(cache, spy, model_name, policy_name, thr_for(model_name, policy_name),
                                      sweep_symbols, args.seeds, cutoff)
                res["symbols_n"] = len(sweep_symbols)
                sweep.append(res)
                print(
                    f"[sweep] {model_name} {policy_name} mean {res['mean_final_capital_x']}x median {res['median_final_capital_x']}x "
                    f"alpha_win {res['alpha_win_rate']} trades {res['mean_trades']} ({time.time() - started:.0f}s)",
                    flush=True,
                )
                report["sweep"] = sweep
                out_path.write_text(json.dumps(report, indent=2, ensure_ascii=False), encoding="utf-8")

    if args.stage in ("confirm", "all"):
        sweep = report.get("sweep") or []
        if sweep:
            ranked = sorted(sweep, key=lambda r: (r["median_final_capital_x"], r["mean_final_capital_x"]), reverse=True)
            best = ranked[0]
        else:
            best = {"model": "OLD20", "policy": "P0_current"}
        confirm: dict = {"best_from_sweep": {"model": best["model"], "policy": best["policy"]}, "runs": []}
        combos = [(best["model"], best["policy"]), ("OLD20", "P0_current")]
        seen_combos = []
        for c in combos:
            if c not in seen_combos:
                seen_combos.append(c)
        for model_name, policy_name in seen_combos:
            res_full = run_challenge(cache, spy, model_name, policy_name, thr_for(model_name, policy_name),
                                       all_symbols, args.confirm_seeds, cutoff)
            res_full["symbols_n"] = len(all_symbols)
            res_full["eval_start"] = cutoff
            confirm["runs"].append(res_full)
            print(
                f"[confirm-full] {model_name} {policy_name} mean {res_full['mean_final_capital_x']}x median {res_full['median_final_capital_x']}x "
                f"alpha_win {res_full['alpha_win_rate']} mean_alpha {res_full['mean_alpha_pct']}% ({time.time() - started:.0f}s)",
                flush=True,
            )
            res_late = run_challenge(cache, spy, model_name, policy_name, thr_for(model_name, policy_name),
                                       all_symbols, max(5, args.confirm_seeds // 2), cutoff, eval_start="2025-06-01")
            res_late["symbols_n"] = len(all_symbols)
            res_late["eval_start"] = "2025-06-01"
            confirm["runs"].append(res_late)
            print(
                f"[confirm-late] {model_name} {policy_name} mean {res_late['mean_final_capital_x']}x median {res_late['median_final_capital_x']}x "
                f"alpha_win {res_late['alpha_win_rate']} mean_alpha {res_late['mean_alpha_pct']}% ({time.time() - started:.0f}s)",
                flush=True,
            )
            report["confirm"] = confirm
            out_path.write_text(json.dumps(report, indent=2, ensure_ascii=False), encoding="utf-8")

    if args.stage == "sweep2":
        quantiles = report.get("quantiles") or compute_quantiles(cache, cutoff)
        report["quantiles"] = quantiles
        sweep_symbols = subset_symbols(all_symbols, args.challenge_symbols)
        sweep2: list[dict] = []
        for model_name in [m for m in SWEEP2_MODELS if m in quantiles]:
            for policy_name, base_cfg in POLICIES2.items():
                cfg = dict(base_cfg)
                cfg["sell_thr"] = float(quantiles[model_name]["q40"])
                thr = float(quantiles[model_name][f"q{int(base_cfg['q'] * 100)}"])
                res = run_challenge(cache, spy, model_name, policy_name, thr, sweep_symbols, args.seeds, cutoff, cfg=cfg)
                res["symbols_n"] = len(sweep_symbols)
                sweep2.append(res)
                print(
                    f"[sweep2] {model_name} {policy_name} mean {res['mean_final_capital_x']}x median {res['median_final_capital_x']}x "
                    f"alpha_win {res['alpha_win_rate']} trades {res['mean_trades']} ({time.time() - started:.0f}s)",
                    flush=True,
                )
                report["sweep2"] = sweep2
                out_path.write_text(json.dumps(report, indent=2, ensure_ascii=False), encoding="utf-8")

    if args.stage == "confirm2":
        quantiles = report.get("quantiles") or compute_quantiles(cache, cutoff)
        report["quantiles"] = quantiles
        sweep2 = report.get("sweep2") or []
        ranked = sorted(sweep2, key=lambda r: (r["median_final_capital_x"], r["mean_final_capital_x"]), reverse=True)
        combos: list[tuple] = []
        for r in ranked[:4]:
            combos.append((r["model"], r["policy"], r["cfg"], float(r["threshold"])))
        combos.append(("OLD20", "P0_current", POLICIES["P0_current"], thr_for("OLD20", "P0_current")))
        deduped: list[tuple] = []
        seen_keys: set[tuple] = set()
        for c in combos:
            key = (c[0], c[1])
            if key not in seen_keys:
                seen_keys.add(key)
                deduped.append(c)
        runs: list[dict] = []
        for model_name, policy_name, cfg, thr in deduped:
            res_full = run_challenge(cache, spy, model_name, policy_name, thr, all_symbols,
                                       args.confirm_seeds, cutoff, cfg=cfg, seed_offset=5000)
            res_full["symbols_n"] = len(all_symbols)
            res_full["eval_start"] = cutoff
            res_full["seed_offset"] = 5000
            runs.append(res_full)
            print(
                f"[confirm2-full] {model_name} {policy_name} mean {res_full['mean_final_capital_x']}x median {res_full['median_final_capital_x']}x "
                f"alpha_win {res_full['alpha_win_rate']} mean_alpha {res_full['mean_alpha_pct']}% ({time.time() - started:.0f}s)",
                flush=True,
            )
            res_late = run_challenge(cache, spy, model_name, policy_name, thr, all_symbols,
                                       max(10, args.confirm_seeds // 2), cutoff, eval_start="2025-06-01",
                                       cfg=cfg, seed_offset=5000)
            res_late["symbols_n"] = len(all_symbols)
            res_late["eval_start"] = "2025-06-01"
            res_late["seed_offset"] = 5000
            runs.append(res_late)
            print(
                f"[confirm2-late] {model_name} {policy_name} mean {res_late['mean_final_capital_x']}x median {res_late['median_final_capital_x']}x "
                f"alpha_win {res_late['alpha_win_rate']} mean_alpha {res_late['mean_alpha_pct']}% ({time.time() - started:.0f}s)",
                flush=True,
            )
            report["confirm2"] = {"runs": runs, "top_from_sweep2": [{"model": c[0], "policy": c[1]} for c in deduped[:4]]}
            out_path.write_text(json.dumps(report, indent=2, ensure_ascii=False), encoding="utf-8")

    if args.stage == "fixedcheck":
        quantiles = report.get("quantiles") or compute_quantiles(cache, cutoff)
        report["quantiles"] = quantiles
        report["fixedcheck"] = fixed_period_check(cache, spy, cutoff, quantiles)
        out_path.write_text(json.dumps(report, indent=2, ensure_ascii=False), encoding="utf-8")

    print(f"저장: {out_path} ({time.time() - started:.0f}s)", flush=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
