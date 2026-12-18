"""모델 반복 개선 실험 v5 — 하이퍼파라미터 스윕 + 피처 그룹 ablation.

동기: 기존 실험(v2/v3/v4)은 피처를 번들째로만 시험했고, LightGBM 하이퍼파라미터는
모든 실험에서 600트리/lr0.05/leaves63/sub0.85/col0.85로 고정돼 있었다.
또 현재 피처는 직전 구간 2개(prev/prev2)까지만 보므로 구간 시퀀스의 깊은 이력
(prev3~5)은 가설만 있고 검증이 없었다. 이 스크립트는 셋을 분리해 본다.

평가 규율(iterate_v3와 동일): 학습/임계는 cutoff 이전만, 지표는 이상봉 제외
(|fut20|>500% 또는 |fut5|>200% 제외), 승격 판단은 이 스크립트만으로 하지 않고
챌린지 확정 검증(새 시드+후반기)을 거친다.

사용:
  python scripts/timing_model/iterate_v5.py --data-dir data/timing_model --max-symbols 4000 [--stage screen|confirm|all]
산출물: data/timing_model/model/v5_dataset.parquet, iterate_v5.json, iterate_v5_confirm.json
확정 스테이지는 스크리닝 후보 OLD31+V3+RS와 기준 OLD31을 R2G 정책으로
전체 구간+후반기(2025-06-01~) 챌린지(새 시드 오프셋)로 비교한다.
"""
from __future__ import annotations

import argparse
import json
import sys
import time
import warnings
from pathlib import Path

import numpy as np
import pandas as pd

sys.path.insert(0, str(Path(__file__).resolve().parent))

from experiment_v2 import OLD_COLUMNS, load_frames  # noqa: E402
from features import build_features  # noqa: E402
from iterate_v3 import POLICIES2, V3_NEW, add_v3_features, run_challenge  # noqa: E402

RS_COLUMNS = ["rs_20d", "rs_60d", "mkt_ma120_gap"]
DEEP_COLUMNS = [
    "prev3_seg_days", "prev3_seg_cum_pct", "prev3_seg_speed_pct",
    "prev4_seg_days", "prev4_seg_cum_pct", "prev4_seg_speed_pct",
    "prev5_seg_days", "prev5_seg_cum_pct", "prev5_seg_speed_pct",
]
# 구간은 부호 런이라 구간 내 가격은 단조적이다. 경로효율은 상수 1이 되고 고점 위치는
# 구간 방향과 중복되므로, 속도 분포(가속/감속)만 남긴다: 곡률·중점편차·기울기 변화.
SHAPE_COLUMNS = ["seg_curv_norm", "seg_mid_dev_pct", "seg_slope_accel"]
KEEP_COLUMNS = OLD_COLUMNS + V3_NEW + RS_COLUMNS + DEEP_COLUMNS + SHAPE_COLUMNS

BASE_PARAMS = {
    "n_estimators": 600,
    "learning_rate": 0.05,
    "num_leaves": 63,
    "subsample": 0.85,
    "colsample_bytree": 0.85,
}


def add_deep_segments(feat: pd.DataFrame) -> None:
    """직전 3/4/5번째 구간(완료 구간)의 기간/누적%/속도를 인과적으로 추가."""
    close = feat["close"].to_numpy(dtype=float)
    seg_days = feat["seg_days"].to_numpy(dtype=float)
    n = len(close)
    starts = np.flatnonzero(seg_days == 1.0)
    if len(starts) == 0:
        for lag in (3, 4, 5):
            for kind in ("days", "cum_pct", "speed_pct"):
                feat[f"prev{lag}_seg_{kind}"] = np.nan
        return
    ends = np.append(starts[1:], n)
    n_seg = len(starts)
    seg_tot_days = np.maximum(ends - starts, 0).astype(float)
    seg_tot_cum = np.full(n_seg, np.nan)
    for k in range(n_seg):
        s = int(starts[k])
        e = int(ends[k])
        if e <= s:
            continue
        base = close[s - 1] if s > 0 else close[s]
        if base and base > 0:
            seg_tot_cum[k] = (close[e - 1] / base - 1.0) * 100.0
    seg_tot_speed = np.where(
        seg_tot_days > 0,
        (np.clip(1.0 + seg_tot_cum / 100.0, 1e-9, None) ** (1.0 / np.maximum(seg_tot_days, 1)) - 1.0) * 100.0,
        np.nan,
    )
    seg_id = np.searchsorted(starts, np.arange(n), side="right") - 1
    for lag in (3, 4, 5):
        src = seg_id - lag
        ok = src >= 0
        idx = np.clip(src, 0, n_seg - 1)
        variant = f"prev{lag}_seg"
        feat[f"{variant}_days"] = np.where(ok, seg_tot_days[idx], np.nan)
        feat[f"{variant}_cum_pct"] = np.where(ok, seg_tot_cum[idx], np.nan)
        feat[f"{variant}_speed_pct"] = np.where(ok, seg_tot_speed[idx], np.nan)


def add_shape_features(feat: pd.DataFrame) -> None:
    """현재 구간 내부 경로 모양(곡률/중점편차/경로효율/고점위치/기울기변화)을 인과적으로 추가.

    구간 시작부터 해당 봉까지의 prefix만 본다(미래 봉 누수 방지). 곡률은 prefix에 대한
    2차 회귀계수 a에 경과 길이의 제곱을 곱한 정규화값(구간 전체의 휘어짐, log 단위)이고,
    중점편차는 prefix 중점의 실제값에서 양끝을 잇는 직선까지의 거리(위/아래 볼록 부호 포함).
    """
    close = feat["close"].to_numpy(dtype=float)
    seg_days = feat["seg_days"].to_numpy(dtype=float)
    n = len(close)
    out = {name: np.full(n, np.nan) for name in SHAPE_COLUMNS}
    starts = np.flatnonzero(seg_days == 1.0)
    if len(starts):
        logc = np.log(np.maximum(close, 1e-9))
        ends = np.append(starts[1:], n)
        for s_raw, e_raw in zip(starts, ends, strict=False):
            s = int(s_raw)
            e = int(e_raw)
            m = e - s
            if m <= 0:
                continue
            y = logc[s:e]
            idx = np.arange(m, dtype=float)
            # --- prefix 2차 회귀 곡률 (i>=2) ---
            if m >= 3:
                s1 = idx * (idx + 1.0) / 2.0
                s2 = idx * (idx + 1.0) * (2.0 * idx + 1.0) / 6.0
                s3 = s1 * s1
                s4 = idx * (idx + 1.0) * (2.0 * idx + 1.0) * (3.0 * idx * idx + 3.0 * idx - 1.0) / 30.0
                yy = np.cumsum(y)
                ty = np.cumsum(idx * y)
                t2y = np.cumsum(idx * idx * y)
                sub = np.arange(2, m)
                mat = np.empty((len(sub), 3, 3))
                mat[:, 0, 0] = s4[sub]
                mat[:, 0, 1] = s3[sub]
                mat[:, 0, 2] = s2[sub]
                mat[:, 1, 0] = s3[sub]
                mat[:, 1, 1] = s2[sub]
                mat[:, 1, 2] = s1[sub]
                mat[:, 2, 0] = s2[sub]
                mat[:, 2, 1] = s1[sub]
                mat[:, 2, 2] = idx[sub] + 1.0
                rhs = np.stack([t2y[sub], ty[sub], yy[sub]], axis=1)
                try:
                    sol = np.linalg.solve(mat, rhs[:, :, None])[:, :, 0]
                    out["seg_curv_norm"][s + sub] = sol[:, 0] * idx[sub] ** 2
                except np.linalg.LinAlgError:
                    pass
            # --- 중점편차 / 기울기 변화 (i>=1) ---
            if m >= 2:
                ii = np.arange(1, m)
                mid = ii // 2
                y_mid = y[mid]
                dev = y_mid - (y[0] * (ii - mid) + y[ii] * mid) / ii
                out["seg_mid_dev_pct"][s + ii] = dev * 100.0
                ok = (mid > 0) & (ii > mid)
                first_slope = np.where(mid > 0, (y_mid - y[0]) / np.where(mid == 0, 1.0, mid), np.nan)
                second_slope = np.where(ii > mid, (y[ii] - y_mid) / np.where(ii - mid == 0, 1.0, ii - mid), np.nan)
                out["seg_slope_accel"][s + ii] = np.where(ok, second_slope - first_slope, np.nan)
    for name in SHAPE_COLUMNS:
        feat[name] = out[name]


def build_dataset(data_dir: Path, max_symbols: int, out_path: Path) -> pd.DataFrame:
    benchmark = pd.read_parquet(data_dir / "spy_daily.parquet") if (data_dir / "spy_daily.parquet").exists() else None
    frames = load_frames(data_dir, max_symbols)
    print(f"프레임 {len(frames)}종목", flush=True)
    sampled_rows: list[pd.DataFrame] = []
    started = time.time()
    for _symbol, group in frames.items():
        feat = build_features(group, benchmark=benchmark)
        if feat.empty or len(feat) < 400:
            continue
        add_v3_features(feat)
        add_deep_segments(feat)
        add_shape_features(feat)
        sampled = feat.iloc[240::5].copy()
        sampled = sampled.dropna(subset=["fut_ret_20d_net"])
        keep = ["date", "fut_ret_20d_net", "label_profit_20d", "fut_ret_5d", *KEEP_COLUMNS]
        sampled_rows.append(sampled[[c for c in keep if c in sampled.columns]])
    del frames
    dataset = pd.concat(sampled_rows, ignore_index=True)
    dataset["date"] = pd.to_datetime(dataset["date"])
    dataset.to_parquet(out_path, index=False)
    print(f"데이터셋 {len(dataset)}행 저장 ({time.time() - started:.0f}s): {out_path}", flush=True)
    return dataset


def clean_metrics(y: np.ndarray, fut20: np.ndarray, prob: np.ndarray) -> dict:
    from sklearn.metrics import roc_auc_score

    out = {"auc20": round(float(roc_auc_score(y, prob)), 4) if len(np.unique(y)) > 1 else None}
    for q, tag in ((0.8, "top20"), (0.9, "top10")):
        sel = prob >= float(np.quantile(prob, q))
        vals = fut20[sel]
        out[f"{tag}_mean_pct"] = round(float(np.mean(vals)) * 100, 3) if len(vals) else None
        out[f"{tag}_median_pct"] = round(float(np.median(vals)) * 100, 3) if len(vals) else None
        out[f"{tag}_win_pct"] = round(float(np.mean(vals > 0)) * 100, 2) if len(vals) else None
    return out


def train_predict(train: pd.DataFrame, test: pd.DataFrame, cols: list[str], params: dict, seed: int):
    import lightgbm as lgb

    clf = lgb.LGBMClassifier(random_state=seed, n_jobs=-1, verbose=-1, **params)
    clf.fit(train[cols], train["label_profit_20d"].astype(int))
    return clf.predict_proba(test[cols])[:, 1]


def train_predict_earlystop(train: pd.DataFrame, test: pd.DataFrame, cols: list[str], seed: int):
    import lightgbm as lgb

    valid_days = 180
    split_date = train["date"].max() - pd.Timedelta(days=valid_days)
    fit_part = train[train["date"] < split_date]
    valid_part = train[train["date"] >= split_date]
    clf = lgb.LGBMClassifier(
        n_estimators=3000, learning_rate=0.03, num_leaves=63,
        subsample=0.85, subsample_freq=1, colsample_bytree=0.85,
        random_state=seed, n_jobs=-1, verbose=-1,
    )
    clf.fit(
        fit_part[cols], fit_part["label_profit_20d"].astype(int),
        eval_X=valid_part[cols], eval_y=valid_part["label_profit_20d"].astype(int),
        callbacks=[lgb.early_stopping(100, verbose=False)],
    )
    return clf.predict_proba(test[cols])[:, 1], int(clf.best_iteration_ or 0)


def sweep(dataset: pd.DataFrame, data_dir: Path, seed: int) -> dict:
    meta = json.loads((data_dir / "model" / "model_meta.json").read_text(encoding="utf-8"))
    cutoff = str(meta.get("metrics", {}).get("cutoff", "2023-11-19"))
    train = dataset[dataset["date"] < cutoff].copy()
    test_all = dataset[dataset["date"] >= cutoff].copy()
    fut20_all = test_all["fut_ret_20d_net"].to_numpy(dtype=float)
    fut5_all = (1.0 + test_all["fut_ret_5d"].to_numpy(dtype=float)) * (1.0 - 0.0105) - 1.0
    clean = (np.abs(fut20_all) <= 5.0) & (np.abs(fut5_all) <= 2.0)
    test = test_all[clean]
    y = test["label_profit_20d"].astype(int).to_numpy()
    fut20 = test["fut_ret_20d_net"].to_numpy(dtype=float)
    print(f"학습 {len(train)}행 테스트(정제) {len(test)}행 cutoff={cutoff}", flush=True)

    no_vol = [c for c in OLD_COLUMNS if c not in ("volume_ratio_20", "log_volume")]
    feature_sets = {
        "OLD31": OLD_COLUMNS,
        "OLD31+RS": OLD_COLUMNS + RS_COLUMNS,
        "OLD31+V3": OLD_COLUMNS + V3_NEW,
        "OLD31+V3+RS": OLD_COLUMNS + V3_NEW + RS_COLUMNS,
        "OLD31+DEEP": OLD_COLUMNS + DEEP_COLUMNS,
        "OLD31+V3+DEEP": OLD_COLUMNS + V3_NEW + DEEP_COLUMNS,
        "OLD31-noVol": no_vol,
    }
    if all(c in dataset.columns for c in SHAPE_COLUMNS):
        feature_sets["OLD31+SHAPE"] = OLD_COLUMNS + SHAPE_COLUMNS
        feature_sets["OLD31+V3+SHAPE"] = OLD_COLUMNS + V3_NEW + SHAPE_COLUMNS
        feature_sets["OLD31+V3+RS+SHAPE"] = OLD_COLUMNS + V3_NEW + RS_COLUMNS + SHAPE_COLUMNS
    param_variants = {
        "base": BASE_PARAMS,
        "leaves31": {**BASE_PARAMS, "num_leaves": 31},
        "leaves127": {**BASE_PARAMS, "num_leaves": 127},
        "lr03_est1000": {**BASE_PARAMS, "learning_rate": 0.03, "n_estimators": 1000},
        "lr08_est400": {**BASE_PARAMS, "learning_rate": 0.08, "n_estimators": 400},
        "lambda5": {**BASE_PARAMS, "reg_lambda": 5.0},
        "minchild200": {**BASE_PARAMS, "min_child_samples": 200},
        "subcol70_freq1": {**BASE_PARAMS, "subsample": 0.7, "subsample_freq": 1, "colsample_bytree": 0.7},
    }

    results: dict = {"cutoff": cutoff, "train_rows": int(len(train)), "test_rows_clean": int(len(test)), "variants": {}}

    def record(name: str, cols: list[str], tag: str, prob: np.ndarray) -> None:
        m = clean_metrics(y, fut20, prob)
        m.update({"n_features": len(cols), "tag": tag})
        results["variants"][name] = m
        print(
            f"[{name}] {tag} nfeat={len(cols)} AUC={m['auc20']} "
            f"top20 mean={m['top20_mean_pct']}% med={m['top20_median_pct']}% win={m['top20_win_pct']}% "
            f"top10mean={m['top10_mean_pct']}%",
            flush=True,
        )

    for name, cols in feature_sets.items():
        prob = train_predict(train, test, cols, BASE_PARAMS, seed)
        record(f"FEAT:{name}", cols, "base_params", prob)

    for name, params in param_variants.items():
        if name == "base":
            continue
        prob = train_predict(train, test, OLD_COLUMNS, params, seed)
        record(f"HP:{name}", OLD_COLUMNS, "OLD31", prob)

    prob_es, best_iter = train_predict_earlystop(train, test, OLD_COLUMNS, seed)
    record("HP:earlystop_lr03", OLD_COLUMNS, f"OLD31 best_iter={best_iter}", prob_es)
    results["variants"]["HP:earlystop_lr03"]["best_iteration"] = best_iter

    probs = [train_predict(train, test, OLD_COLUMNS, BASE_PARAMS, s) for s in (seed, 7, 123)]
    record("HP:seedEns3", OLD_COLUMNS, "OLD31 seeds42/7/123 mean", np.mean(probs, axis=0))
    return results


CONFIRM_CANDIDATES = {
    "V5_OLD": OLD_COLUMNS,
    "V5_V3RS": OLD_COLUMNS + V3_NEW + RS_COLUMNS,
}
CONFIRM_POLICY = "R2G_exponly_minseg3"


def train_confirm_models(train: pd.DataFrame, seed: int):
    import lightgbm as lgb

    models = {}
    for name, cols in CONFIRM_CANDIDATES.items():
        clf = lgb.LGBMClassifier(random_state=seed, n_jobs=-1, verbose=-1, **BASE_PARAMS)
        clf.fit(train[cols], train["label_profit_20d"].astype(int))
        models[name] = (clf, cols)
    reg = lgb.LGBMRegressor(random_state=seed, n_jobs=-1, verbose=-1, **BASE_PARAMS)
    reg.fit(train[OLD_COLUMNS], train["fut_ret_20d_net"].clip(-0.6, 1.5))
    return models, reg


def build_confirm_cache(data_dir: Path, max_symbols: int, models: dict, reg, cache_path: Path) -> dict:
    import pickle

    benchmark = pd.read_parquet(data_dir / "spy_daily.parquet") if (data_dir / "spy_daily.parquet").exists() else None
    frames = load_frames(data_dir, max_symbols)
    print(f"확정 캐시 빌드 시작: 프레임 {len(frames)}종목", flush=True)
    cache: dict[str, dict] = {}
    started = time.time()
    for symbol, group in frames.items():
        feat = build_features(group, benchmark=benchmark)
        if feat.empty or len(feat) < 400:
            continue
        add_v3_features(feat)
        probs = {}
        for name, (clf, cols) in models.items():
            mat = feat[cols].to_numpy(dtype=np.float32)
            probs[name] = clf.booster_.predict(mat).astype(np.float32)
        exp_pred = reg.booster_.predict(feat[OLD_COLUMNS].to_numpy(dtype=np.float32)).astype(np.float32)
        closes = feat["close"].to_numpy(dtype=float)
        daily = np.zeros(len(closes))
        if len(closes) > 1:
            daily[1:] = closes[1:] / closes[:-1] - 1.0
        cache[str(symbol)] = {
            "days": feat["date"].to_numpy(dtype="datetime64[D]").astype(np.int32),
            "closes": closes.astype(np.float32),
            "seg_dir": feat["seg_direction"].to_numpy(dtype=np.int8),
            "seg_days": feat["seg_days"].to_numpy(dtype=np.int16),
            "probs": probs,
            "exp": exp_pred,
            "exp_new": exp_pred,
            "bad": np.abs(daily) > 1.0,
        }
    del frames
    with cache_path.open("wb") as fh:
        pickle.dump({"cache": cache}, fh, protocol=4)
    print(f"확정 캐시 저장 {len(cache)}종목 ({time.time() - started:.0f}s): {cache_path}", flush=True)
    return cache


def run_confirm(dataset: pd.DataFrame, data_dir: Path, args) -> dict:
    import pickle

    meta = json.loads((data_dir / "model" / "model_meta.json").read_text(encoding="utf-8"))
    cutoff = str(meta.get("metrics", {}).get("cutoff", "2023-11-19"))
    train = dataset[dataset["date"] < cutoff].copy()
    models, reg = train_confirm_models(train, args.seed)

    thresholds: dict[str, dict] = {}
    for name, (clf, cols) in models.items():
        p_train = clf.predict_proba(train[cols])[:, 1]
        thresholds[name] = {f"q{int(q * 100)}": float(np.quantile(p_train, q)) for q in (0.70, 0.80, 0.85)}
    print(f"[confirm] 학습 {len(train)}행 임계값 {thresholds}", flush=True)

    cache_path = data_dir / "model" / f"v5_cache_{args.max_symbols}.pkl"
    if args.rebuild_cache or not cache_path.exists():
        cache = build_confirm_cache(data_dir, args.max_symbols, models, reg, cache_path)
    else:
        with cache_path.open("rb") as fh:
            cache = pickle.load(fh)["cache"]
        print(f"[confirm] 기존 캐시 로드 {len(cache)}종목", flush=True)

    benchmark = pd.read_parquet(data_dir / "spy_daily.parquet")
    spy = {str(d)[:10]: float(c) for d, c in zip(benchmark["date"].astype(str), benchmark["close"], strict=False)}
    symbols = sorted(cache.keys())
    cfg = POLICIES2[CONFIRM_POLICY]
    out: dict = {
        "cutoff": cutoff,
        "policy": CONFIRM_POLICY,
        "cfg": cfg,
        "thresholds": thresholds,
        "symbols_n": len(symbols),
        "confirm_seeds": args.confirm_seeds,
        "full": {},
        "late": {},
    }
    for name in CONFIRM_CANDIDATES:
        thr = thresholds[name]["q80"]
        full = run_challenge(cache, spy, name, CONFIRM_POLICY, thr, symbols, args.confirm_seeds, cutoff, cfg=cfg, seed_offset=5000)
        out["full"][name] = full
        print(
            f"[confirm:full {name}] mean={full['mean_final_capital_x']}x median={full['median_final_capital_x']}x "
            f"alpha_win={full['alpha_win_rate']} trades={full['mean_trades']}",
            flush=True,
        )
        late = run_challenge(
            cache, spy, name, CONFIRM_POLICY, thr, symbols, args.confirm_seeds, cutoff,
            eval_start="2025-06-01", cfg=cfg, seed_offset=6000,
        )
        out["late"][name] = late
        print(
            f"[confirm:late {name}] mean={late['mean_final_capital_x']}x median={late['median_final_capital_x']}x "
            f"alpha_win={late['alpha_win_rate']} trades={late['mean_trades']}",
            flush=True,
        )
    out_path = data_dir / "model" / "iterate_v5_confirm.json"
    out_path.write_text(json.dumps(out, indent=2, ensure_ascii=False), encoding="utf-8")
    print(f"[confirm] 결과 저장: {out_path}", flush=True)
    return out


def main() -> int:
    warnings.filterwarnings("ignore", category=RuntimeWarning)
    parser = argparse.ArgumentParser(description="v5 하이퍼파라미터+피처그룹 스윕/확정")
    parser.add_argument("--stage", choices=["screen", "confirm", "all"], default="all")
    parser.add_argument("--data-dir", default="data/timing_model")
    parser.add_argument("--max-symbols", type=int, default=4000)
    parser.add_argument("--seed", type=int, default=42)
    parser.add_argument("--confirm-seeds", type=int, default=30)
    parser.add_argument("--rebuild", action="store_true")
    parser.add_argument("--rebuild-cache", action="store_true")
    args = parser.parse_args()

    data_dir = Path(args.data_dir)
    model_dir = data_dir / "model"
    dataset_path = model_dir / "v5_dataset.parquet"
    out_path = model_dir / "iterate_v5.json"
    started = time.time()

    if args.rebuild or not dataset_path.exists():
        dataset = build_dataset(data_dir, args.max_symbols, dataset_path)
    else:
        dataset = pd.read_parquet(dataset_path)
        dataset["date"] = pd.to_datetime(dataset["date"])
        print(f"기존 데이터셋 로드 {len(dataset)}행", flush=True)

    if args.stage in ("screen", "all"):
        results = sweep(dataset, data_dir, args.seed)
        results["elapsed_s"] = round(time.time() - started, 1)
        results["max_symbols"] = args.max_symbols
        out_path.write_text(json.dumps(results, indent=2, ensure_ascii=False), encoding="utf-8")
        ranked = sorted(results["variants"].items(), key=lambda kv: kv[1]["auc20"] or 0, reverse=True)
        print("\n=== AUC 순위 ===", flush=True)
        for name, m in ranked:
            print(f"{name:24s} AUC={m['auc20']} top20mean={m['top20_mean_pct']}% top20med={m['top20_median_pct']}%", flush=True)
        print(f"결과 저장: {out_path}", flush=True)

    if args.stage in ("confirm", "all"):
        run_confirm(dataset, data_dir, args)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
