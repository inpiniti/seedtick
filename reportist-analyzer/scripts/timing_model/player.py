"""AI 플레이어 — 학습 모델로 timing-drill 라운드를 플레이한다.

추후 timing-drill 연동 지점:
  analyzer의 TimingService가 라운드 진행 중(predict_action 호출 시점) 보이는 봉만으로
  이 모듈의 predict_action(bars)을 호출하면 매수/매도/패스 결정을 받을 수 있다.
  bars는 [{date, open, high, low, close, volume}, ...] 형태의 dict 리스트 또는 DataFrame.

정책(고정 규칙, 학습 대상 아님):
- 무포지션: prob(20일 비용차감 플러스 확률) >= buy_threshold 이고 기대수익률 > 0 이면 매수
- 보유 중: prob < sell_prob(0.42) 이 연속 3일, 또는 기대수익률 < -2%, 또는 -8% 손절, 또는 +25% 익절, 또는 60일 보유 만료 시 매도
- 체결가는 게임과 동일하게 매수 +0.5% / 매도 -0.5% 슬리피지를 적용한다.

사용:
  # 오프라인 라운드 시뮬레이션 (게임 규칙 모사: 랜덤 종목/시점, 미래 480봉 이상 보장)
  python scripts/timing_model/player.py --data-dir data/timing_model --rounds 200 --seed 7
"""
from __future__ import annotations

import argparse
import json
import pickle
import random
import sys
from dataclasses import dataclass
from pathlib import Path

import numpy as np
import pandas as pd

sys.path.insert(0, str(Path(__file__).resolve().parent))

from features import build_features  # noqa: E402

SLIPPAGE = 0.005
DECISION_WINDOW_BARS = 120  # 게임의 replay 구간(120봉) - 이 안에서만 매매 판단
MAX_HOLD_BARS = 60
STOP_LOSS_PCT = -8.0
TAKE_PROFIT_PCT = 25.0


@dataclass
class ModelBundle:
    classifier: object
    regressor: object
    feature_columns: list[str]
    buy_prob_threshold: float


def load_model(data_dir: Path) -> ModelBundle:
    path = data_dir / "model" / "timing_lgbm.pkl"
    with path.open("rb") as fh:
        artifact = pickle.load(fh)
    return ModelBundle(
        classifier=artifact["classifier"],
        regressor=artifact["regressor"],
        feature_columns=list(artifact["feature_columns"]),
        buy_prob_threshold=float(artifact.get("buy_prob_threshold", 0.55)),
    )


def predict_scores(model: ModelBundle, bars: pd.DataFrame) -> tuple[float, float]:
    """bars 전체를 피처 변환해 마지막 봉 기준 (확률, 기대 순수익률20)을 반환."""
    feat = build_features(bars)
    if feat.empty:
        return float("nan"), float("nan")
    row = feat.iloc[[-1]]
    x = row.reindex(columns=model.feature_columns, fill_value=np.nan)
    prob = float(model.classifier.predict_proba(x)[0, 1])  # type: ignore[attr-defined]
    exp_ret = float(model.regressor.predict(x)[0])  # type: ignore[attr-defined]
    return prob, exp_ret


def predict_action(model: ModelBundle, bars: pd.DataFrame | list[dict], holding: bool = False) -> dict:
    """timing-drill 연동용 단일 결정 함수. holding=True면 매도/보유만 판단한다."""
    frame = bars if isinstance(bars, pd.DataFrame) else pd.DataFrame(bars)
    prob, exp_ret = predict_scores(model, frame)
    if np.isnan(prob):
        return {"action": "pass", "prob_profit_20d": None, "expected_ret_20d_net": None}
    if holding:
        action = "sell" if prob < 0.42 or exp_ret < -0.02 else "hold"
    else:
        action = "buy" if prob >= model.buy_prob_threshold else "pass"
    return {"action": action, "prob_profit_20d": prob, "expected_ret_20d_net": exp_ret}


def _scores_at(model: ModelBundle, feat_row: pd.DataFrame) -> tuple[float, float]:
    x = feat_row.reindex(columns=model.feature_columns, fill_value=np.nan)
    prob = float(model.classifier.predict_proba(x)[0, 1])  # type: ignore[attr-defined]
    exp_ret = float(model.regressor.predict(x)[0])  # type: ignore[attr-defined]
    return prob, exp_ret


def simulate_round(model: ModelBundle, frame: pd.DataFrame, start_idx: int) -> dict:
    """한 라운드를 게임 규칙으로 시뮬레이션한다. frame은 종목 전체 일봉.

    피처는 종목 전체에서 한 번만 계산한다(인과적이므로
    라운드 시작 이후 미래 봉을 미리 계산해도 시점별 피처는 오염되지 않는다).
    """
    frame = frame.sort_values("date").reset_index(drop=True)
    price_col = "adj_close" if "adj_close" in frame.columns and frame["adj_close"].notna().any() else "close"
    feat = build_features(frame)
    # build_features는 앞쪽 무효 가격 행을 제거할 수 있으므로 가격축은 feat에 맞춘다.
    closes = feat["close"].astype(float).to_numpy() if not feat.empty else frame[price_col].astype(float).to_numpy()

    entry_idx: int | None = None
    entry_price = 0.0
    weak_streak = 0
    result: dict = {
        "symbol": str(frame["symbol"].iloc[0]) if "symbol" in frame.columns else "?",
        "entry_idx": None,
        "exit_idx": None,
        "return_pct": 0.0,
        "held_bars": 0,
        "outcome": "pass",
    }
    window_end = min(start_idx + DECISION_WINDOW_BARS, len(feat) - 1)
    for idx in range(start_idx, window_end + 1):
        if idx >= len(feat):
            break
        prob, exp_ret = _scores_at(model, feat.iloc[[idx]])
        if entry_idx is None:
            if prob >= model.buy_prob_threshold:
                entry_idx = idx
                entry_price = closes[idx] * (1.0 + SLIPPAGE)
                result["entry_idx"] = int(idx)
                continue
            # 서버 정책과 동일: 오래 기다려도 신호가 약하면 일찍 패스한다.
            if idx - start_idx >= 60 and prob < 0.45:
                return result
            continue
        held = idx - entry_idx
        pnl_pct = (closes[idx] / entry_price - 1.0) * 100.0
        weak_streak = weak_streak + 1 if prob < 0.42 else 0
        should_sell = (
            weak_streak >= 3
            or pnl_pct <= STOP_LOSS_PCT
            or pnl_pct >= TAKE_PROFIT_PCT
            or held >= MAX_HOLD_BARS
            or idx == window_end  # 게임 구간 종료 시 강제 청산
        )
        if should_sell:
            exit_price = closes[idx] * (1.0 - SLIPPAGE)
            result["exit_idx"] = int(idx)
            result["held_bars"] = held
            result["return_pct"] = float((exit_price / entry_price - 1.0) * 100.0)
            result["outcome"] = "win" if result["return_pct"] > 0 else "loss"
            return result
    if entry_idx is not None:
        result["outcome"] = "open"
    return result


def load_raw(data_dir: Path) -> dict[str, pd.DataFrame]:
    raw_dir = data_dir / "raw"
    symbols: dict[str, pd.DataFrame] = {}
    for market_dir in sorted(p for p in raw_dir.iterdir() if p.is_dir()):
        files = sorted(market_dir.glob("batch_*.parquet"))
        if not files:
            continue
        raw = pd.concat([pd.read_parquet(p) for p in files], ignore_index=True)
        for symbol, group in raw.groupby("symbol", sort=False):
            symbols[str(symbol)] = group.sort_values("date").reset_index(drop=True)
    return symbols


def main() -> int:
    parser = argparse.ArgumentParser(description="AI 플레이어 오프라인 시뮬레이션")
    parser.add_argument("--data-dir", default="data/timing_model")
    parser.add_argument("--rounds", type=int, default=100)
    parser.add_argument("--seed", type=int, default=7)
    parser.add_argument("--output", default="", help="라운드 결과 CSV 경로(비우면 data-dir 아래)")
    args = parser.parse_args()

    data_dir = Path(args.data_dir)
    model = load_model(data_dir)
    symbols = load_raw(data_dir)
    rng = random.Random(args.seed)
    # 게임 MIN_DAILY_FUTURE_BARS=480, 컨텍스트 240 + 52주 조건을 모사한다.
    eligible = {s: f for s, f in symbols.items() if len(f) >= 240 + 480}
    if not eligible:
        raise SystemExit("라운드 가능한 종목이 없습니다(봉 720개 이상 필요).")
    keys = sorted(eligible)
    rows = []
    for _ in range(args.rounds):
        symbol = rng.choice(keys)
        frame = eligible[symbol]
        start_idx = rng.randrange(240, len(frame) - 480)
        rows.append(simulate_round(model, frame, start_idx))
    results = pd.DataFrame(rows)
    traded = results[results["outcome"].isin(["win", "loss"])]
    # Yahoo adj_close 이상치(예: 하루 +9,800%)가 평균을 지배하므로 이상치를 분리해 보고한다.
    sane = traded[traded["return_pct"].abs() <= 200] if len(traded) else traded
    summary = {
        "rounds": int(len(results)),
        "traded": int(len(traded)),
        "pass": int((results["outcome"] == "pass").sum()),
        "win_rate_traded": float((traded["outcome"] == "win").mean()) if len(traded) else None,
        "mean_return_pct_traded": float(traded["return_pct"].mean()) if len(traded) else None,
        "mean_return_pct_traded_excl_anomaly": float(sane["return_pct"].mean()) if len(sane) else None,
        "anomaly_trades_abs_gt_200pct": int(len(traded) - len(sane)),
        "median_return_pct_traded": float(traded["return_pct"].median()) if len(traded) else None,
        "compounded_return_pct_traded_only": float((np.prod(1 + traded["return_pct"] / 100.0) - 1) * 100) if len(traded) else None,
    }
    out_path = Path(args.output) if args.output else data_dir / "model" / "simulation_rounds.csv"
    results.to_csv(out_path, index=False)
    print(json.dumps(summary, indent=2, ensure_ascii=False))
    print(f"라운드 결과: {out_path}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
