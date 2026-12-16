"""타이밍 모델 학습 (LightGBM 분류+회귀).

라벨: 20거래일 뒤 순수익률(게임 슬리피지 왕복 약 1.05% 차감)과 그 부호.
이진 분류기는 "지금 매수하면 20일 뒤 비용 차감 후 플러스일 확률"을,
회귀기는 기대 순수익률을 낸다. timing-drill AI 플레이어는 이 확률/기대값으로
매수·매도·패스를 정한다(player.py 참조).

검증은 시간 분할(time-based split)이다. 학습 구간 이후 날짜만 테스트로 쓴다
(무작위 분할은 미래를 학습해 누수되므로 금지). 테스트 윈도우는 게임 규칙처럼
미래 봉이 충분히 남는 구간에서만 라운드 형태로 시뮬레이션한다(player.py --simulate-rounds).

사용:
  python scripts/timing_model/train_model.py [--data-dir data/timing_model]
      [--stride 5] [--cutoff-days-ago 1095] [--max-symbols N]
"""
from __future__ import annotations

import argparse
import json
import pickle
import sys
from pathlib import Path

import numpy as np
import pandas as pd
from sklearn.metrics import roc_auc_score

sys.path.insert(0, str(Path(__file__).resolve().parent))

from features import FEATURE_COLUMNS, build_features  # noqa: E402


def load_benchmark(data_dir: Path):
    path = data_dir / "spy_daily.parquet"
    return pd.read_parquet(path) if path.exists() else None


def load_dataset(data_dir: Path, stride: int, max_symbols: int) -> pd.DataFrame:
    raw_dir = data_dir / "raw"
    benchmark = load_benchmark(data_dir)
    frames: list[pd.DataFrame] = []
    consumed = 0
    for market_dir in sorted(p for p in raw_dir.iterdir() if p.is_dir()):
        batch_files = sorted(market_dir.glob("batch_*.parquet"))
        if not batch_files:
            continue
        raw = pd.concat([pd.read_parquet(p) for p in batch_files], ignore_index=True)
        for _, group in raw.groupby("symbol", sort=False):
            consumed += 1
            if max_symbols and consumed > max_symbols:
                break
            feat = build_features(group, benchmark=benchmark)
            if feat.empty:
                continue
            # 게임은 최소 240봉 컨텍스트 + 52주 히스토리를 요구한다.
            sampled = feat.iloc[240::stride].copy()
            sampled = sampled.dropna(subset=["fut_ret_20d_net", *FEATURE_COLUMNS[:8]])
            frames.append(sampled)
        if max_symbols and consumed > max_symbols:
            break
    if not frames:
        raise SystemExit("학습 데이터가 없습니다. download_history.py를 먼저 실행하세요.")
    return pd.concat(frames, ignore_index=True)


def main() -> int:
    parser = argparse.ArgumentParser(description="타이밍 모델 학습")
    parser.add_argument("--data-dir", default="data/timing_model")
    parser.add_argument("--stride", type=int, default=5, help="학습 샘플 간격(거래일)")
    parser.add_argument("--cutoff-days-ago", type=int, default=3 * 365, help="테스트 시작을 오늘(data max)보다 몇 일 앞당길지")
    parser.add_argument("--max-symbols", type=int, default=0)
    parser.add_argument("--seed", type=int, default=42)
    args = parser.parse_args()

    import lightgbm as lgb

    data_dir = Path(args.data_dir)
    print("데이터셋 로드 중...", flush=True)
    dataset = load_dataset(data_dir, args.stride, args.max_symbols)
    dataset["date"] = pd.to_datetime(dataset["date"])
    max_date = dataset["date"].max()
    cutoff = max_date - pd.Timedelta(days=args.cutoff_days_ago)
    train = dataset[dataset["date"] < cutoff]
    test = dataset[dataset["date"] >= cutoff]
    print(f"전체 {len(dataset)}행 학습 {len(train)} 테스트 {len(test)} (cutoff={cutoff.date()})")

    feature_cols = [c for c in FEATURE_COLUMNS if c in dataset.columns]
    x_train, y_train = train[feature_cols], train["label_profit_20d"].astype(int)
    x_test, y_test = test[feature_cols], test["label_profit_20d"].astype(int)
    reg_train = train["fut_ret_20d_net"].clip(-0.6, 1.5)

    clf = lgb.LGBMClassifier(
        n_estimators=600, learning_rate=0.05, num_leaves=63,
        subsample=0.85, colsample_bytree=0.85, random_state=args.seed, n_jobs=-1, verbose=-1,
    )
    clf.fit(x_train, y_train)
    reg = lgb.LGBMRegressor(
        n_estimators=600, learning_rate=0.05, num_leaves=63,
        subsample=0.85, colsample_bytree=0.85, random_state=args.seed, n_jobs=-1, verbose=-1,
    )
    reg.fit(x_train, reg_train)

    prob = clf.predict_proba(x_test)[:, 1]
    reg.predict(x_test)  # 회귀기도 테스트 구간 추론이 도는지 확인
    auc = float(roc_auc_score(y_test, prob)) if y_test.nunique() > 1 else float("nan")
    base_rate = float(y_test.mean())
    # prob 상위 20% 매수 시뮬레이션(라벨 실현값 기준)
    threshold = float(np.quantile(prob, 0.8))
    selected = prob >= threshold
    sel_mean_net = float(test.loc[selected, "fut_ret_20d_net"].mean()) if selected.any() else float("nan")
    all_mean_net = float(test["fut_ret_20d_net"].mean())
    # 단순 베이스라인: 120일선 위에서만 매수
    ma_rule = test["ma120_gap"] > 0
    ma_mean_net = float(test.loc[ma_rule, "fut_ret_20d_net"].mean()) if ma_rule.any() else float("nan")

    metrics = {
        "train_rows": int(len(train)),
        "test_rows": int(len(test)),
        "cutoff": str(cutoff.date()),
        "test_base_profit_rate": base_rate,
        "test_auc": auc,
        "top20pct_selected_mean_net_ret20": sel_mean_net,
        "ma120_above_mean_net_ret20": ma_mean_net,
        "all_mean_net_ret20": all_mean_net,
        "buy_prob_threshold_top20": threshold,
        "feature_columns": feature_cols,
    }
    model_dir = data_dir / "model"
    model_dir.mkdir(parents=True, exist_ok=True)
    artifact = {
        "classifier": clf,
        "regressor": reg,
        "feature_columns": feature_cols,
        "metrics": metrics,
        "buy_prob_threshold": threshold,
    }
    with (model_dir / "timing_lgbm.pkl").open("wb") as fh:
        pickle.dump(artifact, fh)
    # 배포용 네이티브 부스터 파일: pickle은 sklearn/lightgbm 버전이 바뀌면 깨지기 쉬워
    # HF 서버(app/domains/timing/ai_player.py)는 이쪽을 우선 로드한다.
    clf.booster_.save_model(model_dir / "clf_model.txt")
    reg.booster_.save_model(model_dir / "reg_model.txt")
    (model_dir / "model_meta.json").write_text(
        json.dumps(
            {
                "feature_columns": feature_cols,
                "buy_prob_threshold": threshold,
                "metrics": metrics,
            },
            indent=2,
            ensure_ascii=False,
        ),
        encoding="utf-8",
    )
    (model_dir / "metrics.json").write_text(json.dumps(metrics, indent=2, ensure_ascii=False), encoding="utf-8")
    print(json.dumps(metrics, indent=2, ensure_ascii=False))
    print(f"모델 저장: {model_dir / 'timing_lgbm.pkl'}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
