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


def market_sample_weights(df: pd.DataFrame) -> np.ndarray:
    """시장별 샘플 가중치 w_m ∝ N_m^-0.5 (평균 1 정규화). market 컬럼이 없으면 전부 1.

    대형 시장(미국 등) 쏠림을 완화한다 (TickSSM v2의 시장 균형 가중).
    """
    if "market" not in df.columns or df["market"].isna().all():
        return np.ones(len(df))
    counts = df["market"].value_counts()
    w_map = {m: float(c) ** -0.5 for m, c in counts.items()}
    w = df["market"].map(w_map).fillna(1.0).to_numpy(dtype=float)
    mean = w.mean()
    return w / mean if mean > 0 else w


def fit_isotonic_oof(x: pd.DataFrame, y: pd.Series, dates, make_clf, n_folds: int = 2):
    """연도순 expanding OOF 확률로 isotonic 캘리브레이터를 맞춘다 (Brier 우선, FBPA Table 4).

    반환: (보정기, 전체 행 기준 OOF 확률 배열(NaN 포함), OOF가 있는 행 마스크).
    캘리브레이터는 학습 구간 내부 OOF로만 맞춰 테스트 누수가 없다.
    """
    from sklearn.isotonic import IsotonicRegression

    n = len(x)
    order = np.argsort(pd.to_datetime(np.asarray(dates)).astype("datetime64[ns]"))
    oof = np.full(n, np.nan)
    for k in range(n_folds):
        train_end = int(n * (k + 1) / (n_folds + 1))
        eval_end = int(n * (k + 2) / (n_folds + 1)) if k + 1 < n_folds else n
        if train_end <= 0 or eval_end <= train_end:
            continue
        tr_idx, ev_idx = order[:train_end], order[train_end:eval_end]
        clf = make_clf()
        clf.fit(x.iloc[tr_idx], y.iloc[tr_idx])
        oof[ev_idx] = clf.predict_proba(x.iloc[ev_idx])[:, 1]
    mask = ~np.isnan(oof)
    iso = IsotonicRegression(out_of_bounds="clip")
    iso.fit(oof[mask], y.to_numpy(dtype=float)[mask])
    return iso, oof, mask


def calibration_breakpoints(iso) -> dict:
    """isotonic 보정기를 서빙용 breakpoints(x/y 임계값)로 직렬화한다."""
    return {
        "x_thresholds": [float(v) for v in iso.X_thresholds_],
        "y_thresholds": [float(v) for v in iso.y_thresholds_],
    }


def apply_calibration(prob: np.ndarray, breakpoints: dict) -> np.ndarray:
    """breakpoints 선형보간으로 확률을 보정한다 (서빙 ai_player와 동일 로직)."""
    xs = np.asarray(breakpoints["x_thresholds"], dtype=float)
    ys = np.asarray(breakpoints["y_thresholds"], dtype=float)
    return np.clip(np.interp(prob, xs, ys), 0.0, 1.0)


def brier_score(y: np.ndarray, p: np.ndarray) -> float:
    return float(np.mean((np.asarray(y, dtype=float) - np.asarray(p, dtype=float)) ** 2))


CS_RANK_SOURCES = ("ret_20d", "rsi14", "seg_cum_pct")
CS_RANK_COLUMNS = [f"cs_rank_{c}" for c in CS_RANK_SOURCES]


def add_cs_rank_columns(dataset: pd.DataFrame) -> pd.DataFrame:
    """날짜별 횡단면 백분위 랭크 피처를 추가한다 (livepaper 전용 cs_rank 모델용)."""
    out = dataset.copy()
    for src in CS_RANK_SOURCES:
        if src in out.columns:
            out[f"cs_rank_{src}"] = out.groupby("date")[src].rank(pct=True)
    return out


def load_dataset(
    data_dir: Path,
    stride: int,
    max_symbols: int,
    markets: list[str] | None = None,
    cs_rank: bool = False,
) -> pd.DataFrame:
    raw_dir = data_dir / "raw"
    benchmark = load_benchmark(data_dir)
    frames: list[pd.DataFrame] = []
    consumed = 0
    market_dirs = sorted(p for p in raw_dir.iterdir() if p.is_dir())
    if markets:
        wanted = {m.strip().upper() for m in markets}
        market_dirs = [p for p in market_dirs if p.name.upper() in wanted]
    for market_dir in market_dirs:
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
    dataset = pd.concat(frames, ignore_index=True)
    return add_cs_rank_columns(dataset) if cs_rank else dataset


def main() -> int:
    parser = argparse.ArgumentParser(description="타이밍 모델 학습")
    parser.add_argument("--data-dir", default="data/timing_model")
    parser.add_argument("--stride", type=int, default=5, help="학습 샘플 간격(거래일)")
    parser.add_argument("--cutoff-days-ago", type=int, default=3 * 365, help="테스트 시작을 오늘(data max)보다 몇 일 앞당길지")
    parser.add_argument("--max-symbols", type=int, default=0)
    parser.add_argument("--seed", type=int, default=42)
    parser.add_argument("--calib-folds", type=int, default=2, help="Brier isotonic 캘리브레이션 OOF 폴드 수 (0=캘리브레이션 생략)")
    parser.add_argument("--cs-rank", action="store_true", help="횡단면 랭크 피처 추가 (livepaper 전용 모델)")
    parser.add_argument("--markets", default="", help="쉼표 구분 시장 필터 (예: US)")
    parser.add_argument("--model-subdir", default="model", help="모델 출력 서브디렉토리 (기본 model; cs 모델은 model_us_cs 권장)")
    args = parser.parse_args()

    import lightgbm as lgb

    data_dir = Path(args.data_dir)
    markets = [m for m in args.markets.split(",") if m.strip()] or None
    print("데이터셋 로드 중...", flush=True)
    dataset = load_dataset(data_dir, args.stride, args.max_symbols, markets=markets, cs_rank=args.cs_rank)
    dataset["date"] = pd.to_datetime(dataset["date"])
    max_date = dataset["date"].max()
    cutoff = max_date - pd.Timedelta(days=args.cutoff_days_ago)
    train = dataset[dataset["date"] < cutoff]
    test = dataset[dataset["date"] >= cutoff]
    print(f"전체 {len(dataset)}행 학습 {len(train)} 테스트 {len(test)} (cutoff={cutoff.date()})")

    feature_cols = [c for c in FEATURE_COLUMNS if c in dataset.columns]
    if args.cs_rank:
        feature_cols = feature_cols + [c for c in CS_RANK_COLUMNS if c in dataset.columns]
    x_train, y_train = train[feature_cols], train["label_profit_20d"].astype(int)
    x_test, y_test = test[feature_cols], test["label_profit_20d"].astype(int)
    reg_train = train["fut_ret_20d_net"].clip(-0.6, 1.5)

    def make_clf():
        return lgb.LGBMClassifier(
            n_estimators=600, learning_rate=0.05, num_leaves=63,
            subsample=0.85, colsample_bytree=0.85, random_state=args.seed, n_jobs=-1, verbose=-1,
        )

    sample_weight = market_sample_weights(train)
    clf = make_clf()
    clf.fit(x_train, y_train, sample_weight=sample_weight)
    reg = lgb.LGBMRegressor(
        n_estimators=600, learning_rate=0.05, num_leaves=63,
        subsample=0.85, colsample_bytree=0.85, random_state=args.seed, n_jobs=-1, verbose=-1,
    )
    reg.fit(x_train, reg_train, sample_weight=sample_weight)

    # Brier 캘리브레이션: 학습 내부 OOF로만 isotonic을 맞춰 테스트 누수 없이 보정한다.
    calib_bp = None
    if args.calib_folds > 0:
        iso, _oof, oof_mask = fit_isotonic_oof(x_train, y_train, train["date"], make_clf, n_folds=args.calib_folds)
        calib_bp = calibration_breakpoints(iso)
        print(f"캘리브레이션 OOF 행 {int(oof_mask.sum())}개로 isotonic 맞춤 완료", flush=True)
    elif args.calib_folds < 0:
        raise SystemExit("--calib-folds는 0 이상이어야 합니다.")

    prob_raw = clf.predict_proba(x_test)[:, 1]
    prob = apply_calibration(prob_raw, calib_bp) if calib_bp else prob_raw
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
        "test_brier_raw": brier_score(y_test.to_numpy(dtype=float), prob_raw),
        "test_brier_calibrated": brier_score(y_test.to_numpy(dtype=float), prob),
        "calibration": (
            {"method": "isotonic_oof", "folds": args.calib_folds} if calib_bp else None
        ),
        "cs_rank": bool(args.cs_rank),
        "markets": markets,
    }
    model_dir = data_dir / Path(args.model_subdir).name
    model_dir.mkdir(parents=True, exist_ok=True)
    artifact = {
        "classifier": clf,
        "regressor": reg,
        "feature_columns": feature_cols,
        "metrics": metrics,
        "buy_prob_threshold": threshold,
        "calibration": calib_bp,
    }
    with (model_dir / "timing_lgbm.pkl").open("wb") as fh:
        pickle.dump(artifact, fh)
    # 배포용 네이티브 부스터 파일: pickle은 sklearn/lightgbm 버전이 바뀌면 깨지기 쉬워
    # HF 서버(app/domains/timing/ai_player.py)는 이쪽을 우선 로드한다.
    clf.booster_.save_model(model_dir / "clf_model.txt")
    reg.booster_.save_model(model_dir / "reg_model.txt")
    # model_meta.json의 calibration breakpoints가 있으면 서빙(ai_player)이 확률을 보정한다.
    (model_dir / "model_meta.json").write_text(
        json.dumps(
            {
                "feature_columns": feature_cols,
                "buy_prob_threshold": threshold,
                "metrics": metrics,
                "calibration": calib_bp,
            },
            indent=2,
            ensure_ascii=False,
        ),
        encoding="utf-8",
    )
    if calib_bp:
        (model_dir / "calibration.json").write_text(
            json.dumps(calib_bp, indent=2, ensure_ascii=False), encoding="utf-8"
        )
    (model_dir / "metrics.json").write_text(json.dumps(metrics, indent=2, ensure_ascii=False), encoding="utf-8")
    print(json.dumps(metrics, indent=2, ensure_ascii=False))
    print(f"모델 저장: {model_dir / 'timing_lgbm.pkl'}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
