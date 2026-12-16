"""피처 v2 + 라벨 변형 실험.

비교 대상:
- OLD31: 기존 31개 피처, 20일 라벨 (현재 배포 모델과 동일 스펙)
- V2_20D: v2 지표 추가, 20일 라벨
- V2_60D: v2 지표 추가, 60일 라벨

평가: 홀드아웃 구간 AUC / 상위 20% 선택 시 실현 수익(20일·60일) / 10년 챌린지 시뮬레이션(teacher 정책).
챌린지에서 이기는 변형만 전체 재학습(train_model.py)으로 승격한다.

사용:
  python scripts/timing_model/experiment_v2.py --data-dir data/timing_model [--max-symbols 12000]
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
sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

from features import FEATURE_COLUMNS, build_features  # noqa: E402
from rl_env import Series  # noqa: E402
from rl_train import evaluate_challenge  # noqa: E402

OLD_COLUMNS = FEATURE_COLUMNS[:31]


def load_frames(data_dir: Path, max_symbols: int) -> dict:
    import lightgbm as lgb  # noqa: F401

    raw_dir = data_dir / "raw"
    frames: dict[str, object] = {}
    counts: dict[str, int] = {}
    market_dirs = [p for p in sorted(raw_dir.iterdir()) if p.is_dir()]
    for market_dir in market_dirs:
        files = sorted(market_dir.glob("batch_*.parquet"))
        if files:
            syms = set()
            for f in files:
                syms.update(pd.read_parquet(f, columns=["symbol"])["symbol"].unique().tolist())
            counts[market_dir.name] = len(syms)
    total = sum(counts.values()) or 1
    for market_dir in market_dirs:
        files = sorted(market_dir.glob("batch_*.parquet"))
        if not files:
            continue
        market = market_dir.name
        take = max(10, int(max_symbols * counts[market] / total))
        syms = set()
        for f in files:
            syms.update(pd.read_parquet(f, columns=["symbol"])["symbol"].unique().tolist())
        syms = sorted(syms)
        idx = np.linspace(0, len(syms) - 1, min(take, len(syms))).astype(int)
        chosen = {syms[i] for i in idx.tolist()}
        for f in files:
            part = pd.read_parquet(f)
            part = part[part["symbol"].isin(chosen)]
            for symbol, grp in part.groupby("symbol", sort=False):
                if len(grp) >= 400:
                    frames[str(symbol)] = grp
            del part
        print(f"[{market}] 로드 누적 {len(frames)}", flush=True)
    return frames


def main() -> int:
    parser = argparse.ArgumentParser(description="피처 v2/라벨 실험")
    parser.add_argument("--data-dir", default="data/timing_model")
    parser.add_argument("--max-symbols", type=int, default=12000)
    parser.add_argument("--stride", type=int, default=5)
    parser.add_argument("--eval-seeds", type=int, default=10)
    parser.add_argument("--seed", type=int, default=42)
    args = parser.parse_args()

    import lightgbm as lgb
    from sklearn.metrics import roc_auc_score

    data_dir = Path(args.data_dir)
    started = time.time()
    spy_path = data_dir / "spy_daily.parquet"
    benchmark = pd.read_parquet(spy_path) if spy_path.exists() else None
    spy = {}
    if benchmark is not None:
        spy = {str(d)[:10]: float(c) for d, c in zip(benchmark["date"].astype(str), benchmark["close"], strict=False)}

    frames = load_frames(data_dir, args.max_symbols)
    print(f"프레임 {len(frames)}종목 ({time.time() - started:.0f}s)", flush=True)

    per_symbol: dict[str, pd.DataFrame] = {}
    sampled_rows: list[pd.DataFrame] = []
    for symbol, group in frames.items():
        feat = build_features(group, benchmark=benchmark)
        if feat.empty or len(feat) < 400:
            continue
        per_symbol[str(symbol)] = feat
        sampled = feat.iloc[240 :: args.stride].copy()
        sampled = sampled.dropna(subset=["fut_ret_20d_net", "fut_ret_60d_net"])
        sampled_rows.append(sampled)
    dataset = pd.concat(sampled_rows, ignore_index=True)
    dataset["date"] = pd.to_datetime(dataset["date"])
    meta = json.loads((data_dir / "model" / "model_meta.json").read_text(encoding="utf-8"))
    cutoff = str(meta.get("metrics", {}).get("cutoff", "2023-11-19"))
    buy_threshold = float(meta.get("buy_prob_threshold", 0.4755))
    train = dataset[dataset["date"] < cutoff]
    test = dataset[dataset["date"] >= cutoff]
    print(f"데이터셋 {len(dataset)}행 학습 {len(train)} 테스트 {len(test)} ({time.time() - started:.0f}s)", flush=True)

    def train_clf(cols, label_col):
        clf = lgb.LGBMClassifier(
            n_estimators=600, learning_rate=0.05, num_leaves=63,
            subsample=0.85, colsample_bytree=0.85, random_state=args.seed, n_jobs=-1, verbose=-1,
        )
        clf.fit(train[cols], train[label_col].astype(int))
        return clf

    variants = {
        "OLD31_20D": (train_clf(OLD_COLUMNS, "label_profit_20d"), OLD_COLUMNS),
        "V2_20D": (train_clf(FEATURE_COLUMNS, "label_profit_20d"), FEATURE_COLUMNS),
        "V2_60D": (train_clf(FEATURE_COLUMNS, "label_profit_60d"), FEATURE_COLUMNS),
    }
    reg = lgb.LGBMRegressor(
        n_estimators=600, learning_rate=0.05, num_leaves=63,
        subsample=0.85, colsample_bytree=0.85, random_state=args.seed, n_jobs=-1, verbose=-1,
    )
    reg.fit(train[FEATURE_COLUMNS], train["fut_ret_20d_net"].clip(-0.6, 1.5))

    report: dict = {}
    variant_series: dict[str, list[Series]] = {}
    for name, (clf, cols) in variants.items():
        prob = clf.predict_proba(test[cols])[:, 1]
        auc20 = float(roc_auc_score(test["label_profit_20d"].astype(int), prob))
        thr = float(np.quantile(prob, 0.8))
        sel = prob >= thr
        report[name] = {
            "auc_20d": round(auc20, 4),
            "top20_mean_net20": round(float(test.loc[sel, "fut_ret_20d_net"].mean()) * 100, 3),
            "top20_mean_net60": round(float(test.loc[sel, "fut_ret_60d_net"].mean()) * 100, 3),
            "top20_winrate20": round(float((test.loc[sel, "fut_ret_20d_net"] > 0).mean()) * 100, 2),
            "threshold_top20": round(thr, 4),
        }
        # 챌린지 평가용 시리즈 (variant 확률로 교체)
        series_list: list[Series] = []
        for symbol, feat in per_symbol.items():
            x = feat[cols].to_numpy(dtype=float)
            p = clf.predict_proba(x)[:, 1]
            e = reg.predict(feat[FEATURE_COLUMNS].to_numpy(dtype=float))
            closes = feat["close"].to_numpy(dtype=float)
            daily = np.zeros(len(closes))
            daily[1:] = closes[1:] / closes[:-1] - 1.0
            series_list.append(
                Series(
                    symbol=str(symbol),
                    dates=feat["date"].to_numpy(dtype="datetime64[D]"),
                    closes=closes,
                    features=x.astype(np.float32),
                    prob=np.asarray(p, dtype=np.float64),
                    exp_ret=np.asarray(e, dtype=np.float64),
                    bad=np.abs(daily) > 1.0,
                )
            )
        variant_series[name] = series_list
        print(f"[{name}] {report[name]}", flush=True)

    for name, (_clf, cols) in variants.items():
        mean = np.zeros(len(cols))
        std = np.ones(len(cols))
        ev = evaluate_challenge("teacher", None, variant_series[name], spy, mean, std, cutoff, buy_threshold, seeds=args.eval_seeds)
        report[name]["challenge"] = {
            "mean_final_capital_x": ev["mean_final_capital_x"],
            "median_final_capital_x": ev["median_final_capital_x"],
            "mean_return_pct": ev["mean_return_pct"],
            "seeds": ev["seeds"],
        }
        print(f"[{name}] 챌린지 평균 {ev['mean_final_capital_x']}x 중앙값 {ev['median_final_capital_x']}x", flush=True)

    out = data_dir / "model" / "experiment_v2.json"
    out.write_text(json.dumps({"cutoff": cutoff, "report": report}, indent=2, ensure_ascii=False), encoding="utf-8")
    print(f"저장: {out} ({time.time() - started:.0f}s)", flush=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
