"""턴별 플레이 + 차트 해부 실험 (숫자만 보지 않고 한 판씩 뜯어본다).

배경: experiment_v2의 전체 집계(AUC 등)만으로는 "왜 이 매수가 틀렸는가"가 안 보인다.
이 스크립트는 게임 규칙 그대로(RoundEnv, 120봉 에피소드, teacher 정책) 라운드를
한 판씩 플레이해 트랜스크립트를 남기고, 사후 실현 경로로 분류한다
(가짜 반등 매수, 고점 반납, 일찍 판 케이스, 패스 잘함/놓침 등).

동시에 차트 자체를 뜯어보는 통계표를 만든다:
- 구간 지속/반전 위험률: 현재 구간 일수·누적% 버킷별로 내일 구간이 유지될 확률
  (원래 아이디어의 "상승진행중 (6일, +15%)가 이어질까 끝날까"에 대한 실측 답)
- 진입형 해부: 얕은 조정 후 반등 vs 깊은 하락 후 첫 반등(가짜 반등 후보)의 실현 차이
- 확률 디사일 × 호라이즌(1/3/5/20일): 신호가 단타(수일)용인지 스윙(20일)용인지
- 가격대별: 종가 가격대에 따라 신호 품질이 달라지는가

사용:
  python scripts/timing_model/dissect.py --data-dir data/timing_model --max-symbols 800 --rounds 80
산출물: data/timing_model/dissect_report.md, dissect_rounds.csv
"""
from __future__ import annotations

import argparse
import json
import sys
import time
import warnings
from collections import Counter
from pathlib import Path

import numpy as np
import pandas as pd

sys.path.insert(0, str(Path(__file__).resolve().parent))
sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

from experiment_v2 import OLD_COLUMNS, load_frames  # noqa: E402
from features import FEATURE_COLUMNS, ROUNDTRIP_COST, build_features  # noqa: E402
from rl_env import (  # noqa: E402
    ACTION_BUY,
    ACTION_PASS,
    ACTION_SELL,
    ACTION_WAIT,
    EPISODE_BARS,
    SLIPPAGE,
    RoundEnv,
    Series,
    teacher_action,
)

ACTION_NAMES = {ACTION_BUY: "BUY", ACTION_WAIT: "WAIT", ACTION_SELL: "SELL", ACTION_PASS: "PASS"}
BLOCKS = "▁▂▃▄▅▆▇█"
SEG_DAY_BUCKETS = [(1, 1), (2, 2), (3, 3), (4, 5), (6, 8), (9, 12), (13, 20), (21, 10_000)]


def sparkline(values: np.ndarray) -> str:
    v = np.asarray(values, dtype=float)
    v = v[~np.isnan(v)]
    if len(v) == 0:
        return ""
    lo, hi = float(v.min()), float(v.max())
    if hi <= lo:
        return BLOCKS[0] * len(v)
    idx = np.clip(((v - lo) / (hi - lo) * (len(BLOCKS) - 1)).astype(int), 0, len(BLOCKS) - 1)
    return "".join(BLOCKS[i] for i in idx)


def seg_text(direction: float, days: float, cum_pct: float, speed_pct: float, last_day_pct: float) -> str:
    word = "상승" if direction > 0 else "하락" if direction < 0 else "보합"
    return f"{word} {days:.0f}일 {cum_pct:+.1f}% (속도 {speed_pct:+.2f}%/일, 마지막일 {last_day_pct:+.2f}%)"


def md_table(headers: list[str], rows: list[list[str]]) -> str:
    out = ["| " + " | ".join(headers) + " |", "|" + "---|" * len(headers)]
    out += ["| " + " | ".join(str(c) for c in r) + " |" for r in rows]
    return "\n".join(out)


def pct(x: float, digits: int = 1) -> str:
    return "NA" if pd.isna(x) else f"{x * 100:.{digits}f}%"


def pct_raw(x: float, digits: int = 1) -> str:
    return "NA" if pd.isna(x) else f"{x:.{digits}f}%"


def day_bucket(days: float) -> str:
    for lo, hi in SEG_DAY_BUCKETS:
        if lo <= days <= hi:
            return f"{lo}" if lo == hi else f"{lo}-{hi if hi < 10_000 else '+'}"
    return "?"


def cum_bucket(abs_cum: float) -> str:
    edges = [(0, 2, "0-2%"), (2, 5, "2-5%"), (5, 10, "5-10%"), (10, 20, "10-20%"), (20, 40, "20-40%"), (40, np.inf, "40%+")]
    for lo, hi, label in edges:
        if lo <= abs_cum < hi:
            return label
    return "?"


def depth_bucket(prev_cum_pct: float) -> str:
    if pd.isna(prev_cum_pct):
        return "직전구간없음"
    if prev_cum_pct > -3:
        return "얕음(>-3%)"
    if prev_cum_pct > -8:
        return "보통(-3~-8%)"
    if prev_cum_pct > -15:
        return "깊음(-8~-15%)"
    return "매우깊음(<-15%)"


def build_series_list(per_symbol: dict, probs: dict, exp_ret: dict, cols: list[str]) -> list[Series]:
    out: list[Series] = []
    for symbol, feat in per_symbol.items():
        closes = feat["close"].to_numpy(dtype=float)
        daily = np.zeros(len(closes))
        daily[1:] = closes[1:] / closes[:-1] - 1.0
        out.append(
            Series(
                symbol=str(symbol),
                dates=feat["date"].to_numpy(dtype="datetime64[D]"),
                closes=closes,
                features=feat[cols].to_numpy(dtype=np.float32),
                prob=np.asarray(probs[symbol], dtype=np.float64),
                exp_ret=np.asarray(exp_ret[symbol], dtype=np.float64),
                bad=np.abs(daily) > 1.0,
            )
        )
    return out


def play_rounds(
    variant: str,
    series_list: list[Series],
    feat_arrays: dict,
    series_by_symbol: dict,
    spy: dict,
    threshold: float,
    rounds: int,
    seed: int,
    cutoff: str,
) -> list[dict]:
    rng = np.random.default_rng(seed)
    env = RoundEnv(series_list, spy, rng, eval_start=cutoff)
    dim = int(series_list[0].features.shape[1])
    env.set_standardizer(np.zeros(dim), np.ones(dim))
    records: list[dict] = []
    for _ in range(rounds):
        _, env_info = env.reset()
        symbol = str(env_info["symbol"])
        start = int(env.start)
        arr = feat_arrays[symbol]
        closes = env.series.closes
        events: list[dict] = []
        bought = False
        entry_t: int | None = None
        exit_t: int | None = None
        passed_t: int | None = None
        for _step in range(EPISODE_BARS + 2):
            t = int(env.t)
            pnl = (float(closes[t]) / env.entry_price - 1.0) * 100.0 if env.holding and env.entry_price > 0 else None
            action = teacher_action(
                float(env.series.prob[t]), float(env.series.exp_ret[t]),
                env.holding, pnl, env.held, env.elapsed, threshold,
            )
            _, _, done, e_info = env.step(action)
            if e_info.get("bought"):
                bought = True
                entry_t = t
            if e_info.get("sold") or e_info.get("force_sold"):
                exit_t = t
            if e_info.get("passed"):
                passed_t = t
            if e_info.get("bought") or e_info.get("sold") or e_info.get("passed") or e_info.get("force_sold"):
                events.append(
                    {
                        "t": t,
                        "action": "FORCE_SELL" if e_info.get("force_sold") else ACTION_NAMES[action],
                        "prob": float(env.series.prob[t]),
                        "exp_ret": float(env.series.exp_ret[t]),
                    }
                )
            if done:
                if exit_t is None:
                    exit_t = t
                break
        rec: dict = {
            "variant": variant,
            "symbol": symbol,
            "start_date": str(env.series.dates[start])[:10],
            "start_t": start,
            "bought": bought,
            "entry_t": entry_t,
            "exit_t": exit_t,
            "passed_t": passed_t,
            "return_pct": float((env.equity - 1.0) * 100.0),
            "events": events,
            "series": series_by_symbol[symbol],
        }
        if entry_t is not None and exit_t is not None and exit_t >= entry_t:
            entry_price = float(closes[entry_t]) * (1.0 + SLIPPAGE)
            path = closes[entry_t : exit_t + 1] / entry_price - 1.0
            rec["held_bars"] = int(exit_t - entry_t)
            rec["mfe_pct"] = float(path.max() * 100.0) if len(path) else 0.0
            rec["mae_pct"] = float(path.min() * 100.0) if len(path) else 0.0
            rec["entry_price"] = entry_price
            rec["entry_seg_dir"] = float(arr["seg_direction"][entry_t])
            rec["entry_seg_days"] = float(arr["seg_days"][entry_t])
            rec["entry_seg_cum_pct"] = float(arr["seg_cum_pct"][entry_t])
            rec["entry_prev_cum_pct"] = float(arr["prev_seg_cum_pct"][entry_t])
            rec["entry_prev_days"] = float(arr["prev_seg_days"][entry_t])
            entry_dir = rec["entry_seg_dir"]
            rec["reversed_within_5"] = any(
                float(arr["seg_days"][tt]) == 1.0 and float(arr["seg_direction"][tt]) != entry_dir
                for tt in range(entry_t + 1, min(entry_t + 6, len(closes)))
            )
            # 종료 후 20봉 실현 (일찍 팔았는지 사후 판정용)
            rec["post_exit_20d_pct"] = (
                float((closes[exit_t + 20] / closes[exit_t] - 1.0) * 100.0) if exit_t + 20 < len(closes) else np.nan
            )
        if not bought and passed_t is not None:
            rec["post_pass_20d_pct"] = (
                float((closes[passed_t + 20] / closes[passed_t] - 1.0) * 100.0) if passed_t + 20 < len(closes) else np.nan
            )
        records.append(rec)
    return records


def classify_round(rec: dict) -> tuple[str, list[str]]:
    tags: list[str] = []
    if rec["bought"]:
        ret = rec["return_pct"]
        young_after_deep = (
            rec.get("entry_seg_dir", 0) > 0
            and rec.get("entry_seg_days", 99) <= 3
            and (rec.get("entry_prev_cum_pct") or 0) < -12
        )
        if young_after_deep and ret < 0:
            tags.append("깊은 하락 직후의 어린 반등구간에서 매수해 손실 (가짜 반등 전형)")
            return "가짜반등 손실", tags
        if ret <= -7.0:
            tags.append(f"손절성 손실 {ret:.1f}% (MAE {rec.get('mae_pct', 0):.1f}%)")
            return "손실 청산", tags
        if ret > 0 and rec.get("mfe_pct", 0) >= 15 and ret < rec["mfe_pct"] * 0.5:
            tags.append(f"고점에서 {rec['mfe_pct']:.1f}%까지 갔다가 {ret:.1f}%로 반납")
            return "고점 반납", tags
        if not pd.isna(rec.get("post_exit_20d_pct", np.nan)) and rec["post_exit_20d_pct"] >= 10 and ret < 3:
            tags.append(f"매도 후 20일 {rec['post_exit_20d_pct']:+.1f}% 더 상승 — 일찍 판 후보")
            return "일찍 판 케이스", tags
        if ret > 0:
            tags.append(f"수익 청산 {ret:+.1f}% (보유 {rec.get('held_bars', 0)}봉, MFE {rec.get('mfe_pct', 0):.1f}%)")
            return "수익 청산", tags
        tags.append(f"소폭 손실 {ret:.1f}%")
        return "소폭 손실", tags
    fut = rec.get("post_pass_20d_pct", np.nan)
    if not pd.isna(fut) and fut >= 10:
        tags.append(f"패스했는데 20일 {fut:+.1f}% 상승 — 놓친 랠리")
        return "패스 놓침", tags
    if not pd.isna(fut) and fut <= -5:
        tags.append(f"패스하길 잘함 — 이후 20일 {fut:+.1f}% 하락 지속")
        return "패스 잘함", tags
    tags.append("패스 후 방향성 약함")
    return "패스 무난", tags


def render_transcript(rec: dict, arr: dict, max_event_lines: int = 40) -> str:
    series = rec["series"]
    closes = series.closes
    start = rec["start_t"]
    end = rec["exit_t"] if rec["exit_t"] is not None else min(start + EPISODE_BARS - 1, len(closes) - 1)
    end = int(end)
    window = closes[start : end + 1]
    label, tags = classify_round(rec)
    lines = [
        f"### {rec['symbol']} {rec['start_date']} — {label} ({rec['return_pct']:+.2f}%)",
        f"종가 흐름({len(window)}봉): `{sparkline(window)}`",
    ]
    # 매수/매도/패스 마커 행
    marker = [" "] * len(window)
    for ev in rec["events"]:
        pos = int(ev["t"]) - start
        if 0 <= pos < len(marker):
            marker[pos] = {"BUY": "B", "SELL": "S", "FORCE_SELL": "F", "PASS": "P"}.get(ev["action"], "*")
    marker_str = "".join(marker)
    lines.append(f"마커(B매수/S매도/P패스): `{marker_str}`")
    if rec["bought"]:
        lines.append(
            "진입 당시 구간: "
            + seg_text(
                rec["entry_seg_dir"], rec["entry_seg_days"], rec["entry_seg_cum_pct"],
                float(arr["seg_speed_pct"][rec["entry_t"]]), float(arr["seg_last_day_pct"][rec["entry_t"]]),
            )
            + f" | 직전 구간 {rec.get('entry_prev_days', float('nan')):.0f}일 {rec.get('entry_prev_cum_pct', float('nan')):+.1f}%"
            + f" | 진입후 5봉내 반전 {'예' if rec.get('reversed_within_5') else '아니오'}"
            + f" | MFE {rec.get('mfe_pct', 0):+.1f}% MAE {rec.get('mae_pct', 0):+.1f}% 보유 {rec.get('held_bars', 0)}봉"
        )
    event_ts = {int(ev["t"]): ev for ev in rec["events"]}
    shown = 0
    for t in range(start, end + 1):
        is_seg_change = t > start and arr["seg_direction"][t] != arr["seg_direction"][t - 1]
        is_event = t in event_ts
        holding_tick = (
            rec["bought"] and rec["entry_t"] is not None and rec["entry_t"] < t < end and (t - rec["entry_t"]) % 15 == 0
        )
        if not (is_seg_change or is_event or holding_tick):
            continue
        ev = event_ts.get(t)
        act_txt = f" → {ev['action']} (prob {ev['prob']:.3f}, exp {ev['exp_ret']:+.1%})" if ev else ""
        kind = "구간전환" if is_seg_change else "보유중" if holding_tick else "결정"
        lines.append(
            f"- [{kind}] t+{t - start} {str(series.dates[t])[:10]} 종가 {closes[t]:.2f} "
            + seg_text(
                float(arr["seg_direction"][t]), float(arr["seg_days"][t]), float(arr["seg_cum_pct"][t]),
                float(arr["seg_speed_pct"][t]), float(arr["seg_last_day_pct"][t]),
            )
            + act_txt
        )
        shown += 1
        if shown >= max_event_lines:
            lines.append("- ...(이하 생략)")
            break
    lines += [f"해설: {tag}" for tag in tags]
    return "\n".join(lines)


def main() -> int:
    warnings.filterwarnings("ignore", category=RuntimeWarning)
    parser = argparse.ArgumentParser(description="턴별 플레이 + 차트 해부")
    parser.add_argument("--data-dir", default="data/timing_model")
    parser.add_argument("--max-symbols", type=int, default=800)
    parser.add_argument("--rounds", type=int, default=80)
    parser.add_argument("--showcase-per-class", type=int, default=2)
    parser.add_argument("--seed", type=int, default=42)
    parser.add_argument("--stride", type=int, default=3, help="해부 통계 행 샘플링 간격")
    parser.add_argument("--n-estimators", type=int, default=400)
    args = parser.parse_args()

    import lightgbm as lgb
    from sklearn.metrics import roc_auc_score

    started = time.time()
    data_dir = Path(args.data_dir)
    benchmark = pd.read_parquet(data_dir / "spy_daily.parquet") if (data_dir / "spy_daily.parquet").exists() else None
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
        sampled = feat.iloc[240::5].copy()
        sampled = sampled.dropna(subset=["fut_ret_20d_net"])
        sampled_rows.append(sampled)
    del frames
    dataset = pd.concat(sampled_rows, ignore_index=True)
    dataset["date"] = pd.to_datetime(dataset["date"])
    meta = json.loads((data_dir / "model" / "model_meta.json").read_text(encoding="utf-8"))
    cutoff = str(meta.get("metrics", {}).get("cutoff", "2023-11-19"))
    train = dataset[dataset["date"] < cutoff]
    test = dataset[dataset["date"] >= cutoff]
    print(f"종목 {len(per_symbol)} 학습 {len(train)} 테스트 {len(test)} ({time.time() - started:.0f}s)", flush=True)

    def train_clf(cols):
        clf = lgb.LGBMClassifier(
            n_estimators=args.n_estimators, learning_rate=0.05, num_leaves=63,
            subsample=0.85, colsample_bytree=0.85, random_state=args.seed, n_jobs=-1, verbose=-1,
        )
        clf.fit(train[cols], train["label_profit_20d"].astype(int))
        return clf

    clf_old = train_clf(OLD_COLUMNS)
    clf_v2 = train_clf(FEATURE_COLUMNS)
    reg = lgb.LGBMRegressor(
        n_estimators=args.n_estimators, learning_rate=0.05, num_leaves=63,
        subsample=0.85, colsample_bytree=0.85, random_state=args.seed, n_jobs=-1, verbose=-1,
    )
    reg.fit(train[FEATURE_COLUMNS], train["fut_ret_20d_net"].clip(-0.6, 1.5))

    # 종목별 확률/기대수익 배열 + 해부용 배열
    prob_v2: dict[str, np.ndarray] = {}
    prob_old: dict[str, np.ndarray] = {}
    exp_ret_arr: dict[str, np.ndarray] = {}
    feat_arrays: dict[str, dict[str, np.ndarray]] = {}
    train_probs_v2: list[np.ndarray] = []
    train_probs_old: list[np.ndarray] = []
    cut_np = np.datetime64(cutoff)
    for symbol, feat in per_symbol.items():
        pv = clf_v2.predict_proba(feat[FEATURE_COLUMNS])[:, 1]
        po = clf_old.predict_proba(feat[OLD_COLUMNS])[:, 1]
        prob_v2[symbol] = pv
        prob_old[symbol] = po
        exp_ret_arr[symbol] = reg.predict(feat[FEATURE_COLUMNS])
        is_train = feat["date"].to_numpy(dtype="datetime64[D]") < cut_np
        train_probs_v2.append(pv[is_train][::5])
        train_probs_old.append(po[is_train][::5])
        feat_arrays[symbol] = {
            c: feat[c].to_numpy(dtype=float)
            for c in (
                "seg_direction", "seg_days", "seg_cum_pct", "seg_speed_pct", "seg_last_day_pct",
                "prev_seg_days", "prev_seg_cum_pct", "prev_seg_speed_pct",
            )
        }
    thr_v2 = float(np.quantile(np.concatenate(train_probs_v2), 0.8))
    thr_old = float(np.quantile(np.concatenate(train_probs_old), 0.8))
    print(f"학습기간 상위20% 임계 V2={thr_v2:.4f} OLD={thr_old:.4f} ({time.time() - started:.0f}s)", flush=True)

    # --- 해부용 행 데이터 (구간 통계 + 모델 캘리브레이션 공용) ---
    rows: list[pd.DataFrame] = []
    for symbol, feat in per_symbol.items():
        closes = feat["close"].to_numpy(dtype=float)
        n = len(closes)
        fut1 = np.full(n, np.nan)
        fut1[:-1] = closes[1:] / closes[:-1] - 1.0
        fut3 = np.full(n, np.nan)
        fut3[:-3] = closes[3:] / closes[:-3] - 1.0
        fut5 = feat["fut_ret_5d"].to_numpy(dtype=float)
        part = pd.DataFrame(
            {
                "symbol": symbol,
                "market": str(feat["market"].iloc[0]) if "market" in feat.columns and len(feat) else "?",
                "date": feat["date"].to_numpy(),
                "close": closes,
                "seg_direction": feat_arrays[symbol]["seg_direction"],
                "seg_days": feat_arrays[symbol]["seg_days"],
                "seg_cum_pct": feat_arrays[symbol]["seg_cum_pct"],
                "seg_speed_pct": feat_arrays[symbol]["seg_speed_pct"],
                "prev_seg_days": feat_arrays[symbol]["prev_seg_days"],
                "prev_seg_cum_pct": feat_arrays[symbol]["prev_seg_cum_pct"],
                "prob_v2": prob_v2[symbol],
                "prob_old": prob_old[symbol],
                "fut1_net": (1 + fut1) * (1 - ROUNDTRIP_COST) - 1,
                "fut3_net": (1 + fut3) * (1 - ROUNDTRIP_COST) - 1,
                "fut5_net": (1 + fut5) * (1 - ROUNDTRIP_COST) - 1,
                "fut20_net": feat["fut_ret_20d_net"].to_numpy(dtype=float),
                "next_ret": fut1,
            }
        )
        rows.append(part.iloc[240:: args.stride])
    bars = pd.concat(rows, ignore_index=True)
    bars["date"] = pd.to_datetime(bars["date"])
    bars["in_test"] = bars["date"] >= pd.Timestamp(cutoff)
    bars["next_sign"] = np.sign(bars["next_ret"])
    bars["cont"] = np.where(bars["next_sign"] == bars["seg_direction"], 1.0, np.where(bars["next_sign"] == 0, np.nan, 0.0))
    bars["win20"] = (bars["fut20_net"] > 0).astype(float)
    bars.loc[bars["fut20_net"].isna(), "win20"] = np.nan
    # Yahoo 이상봉(|일간| >100% 등, 예: +9,800% 오류봉) 오염 제거.
    # 구간 통계의 평균은 이런 봉 하나로 왜곡되므로 표시용 행에서 제외한다.
    clean_mask = (bars["next_ret"].abs() <= 1.0) & (bars["fut20_net"].abs() <= 5.0)
    disp = bars[clean_mask].copy()
    print(f"해부 행 {len(bars)} (오염제외 {len(disp)}) ({time.time() - started:.0f}s)", flush=True)

    def agg_table(df: pd.DataFrame, group_cols: list[str]) -> pd.DataFrame:
        g = df.groupby(group_cols, dropna=False)
        out = g.agg(
            n=("cont", "size"),
            cont_rate=("cont", "mean"),
            fut5=("fut5_net", "mean"),
            fut20=("fut20_net", "mean"),
            med20=("fut20_net", "median"),
            win20=("win20", "mean"),
        ).reset_index()
        return out

    report: list[str] = []
    report.append(f"# 차트 해부 + 턴별 플레이 리포트 (종목 {len(per_symbol)}, cutoff {cutoff}, {time.strftime('%Y-%m-%d')})")
    report.append("")
    report.append("모델: OLD31 vs V2(43피처) 20일 라벨, LightGBM n_estimators=" + str(args.n_estimators) + " (해부용 축소 학습).")
    report.append("구간 통계는 전체 기간, 모델 품질표는 홀드아웃(테스트 기간)만 쓴다. Yahoo 이상봉(|일간|>100% 또는 20일|>500%)은 표시 행에서 제외했다.")
    report.append("")

    # 1) 구간 지속 위험률
    disp["day_b"] = disp["seg_days"].apply(day_bucket)
    disp["dir_b"] = np.where(disp["seg_direction"] > 0, "상승", "하락")
    t1 = agg_table(disp, ["dir_b", "day_b"])
    order = {day_bucket(lo): i for i, (lo, _) in enumerate(SEG_DAY_BUCKETS)}
    t1["ord"] = t1["day_b"].map(order)
    t1 = t1.sort_values(["dir_b", "ord"])
    report.append("## 1. 구간 지속 위험률 — '이 구간이 내일도 이어질까?' (전체 기간)")
    report.append(md_table(
        ["방향", "현재 구간 일수", "n", "내일 지속%", "평균 fut5%", "평균 fut20%(순)", "fut20 중앙값%", "20일 플러스율"],
        [[r.dir_b, r.day_b, f"{int(r.n):,}", pct(r.cont_rate), pct_raw(r.fut5 * 100), pct_raw(r.fut20 * 100), pct_raw(r.med20 * 100), pct(r.win20)] for r in t1.itertuples()],
    ))
    report.append("")

    # 2) 누적폭 버킷
    disp["cum_b"] = disp["seg_cum_pct"].abs().apply(cum_bucket)
    t2 = agg_table(disp, ["dir_b", "cum_b"])
    cum_order = {"0-2%": 0, "2-5%": 1, "5-10%": 2, "10-20%": 3, "20-40%": 4, "40%+": 5}
    t2["ord"] = t2["cum_b"].map(cum_order)
    t2 = t2.sort_values(["dir_b", "ord"])
    report.append("## 2. 누적폭별 지속률 (전체 기간)")
    report.append(md_table(
        ["방향", "|누적%| 구간", "n", "내일 지속%", "평균 fut5%", "평균 fut20%(순)", "fut20 중앙값%", "20일 플러스율"],
        [[r.dir_b, r.cum_b, f"{int(r.n):,}", pct(r.cont_rate), pct_raw(r.fut5 * 100), pct_raw(r.fut20 * 100), pct_raw(r.med20 * 100), pct(r.win20)] for r in t2.itertuples()],
    ))
    report.append("")

    # 3) 진입형: 상승 구간만, 직전 하락 깊이 × 현재 구간 나이 (가짜 반등 해부)
    up = disp[disp["seg_direction"] > 0].copy()
    up["depth_b"] = up["prev_seg_cum_pct"].apply(depth_bucket)
    t3 = agg_table(up, ["depth_b", "day_b"])
    t3["ord"] = t3["day_b"].map(order)
    depth_order = {"얕음(>-3%)": 0, "보통(-3~-8%)": 1, "깊음(-8~-15%)": 2, "매우깊음(<-15%)": 3, "직전구간없음": 4}
    t3["dord"] = t3["depth_b"].map(depth_order)
    t3 = t3.sort_values(["dord", "ord"])
    report.append("## 3. 진입형 해부 — 직전 하락 깊이 × 현재 상승구간 나이 (상승 구간만, 전체 기간)")
    report.append("가짜 반등 패턴은 '깊음/매우깊음 × 1-3일' 행에서 드러난다.")
    report.append(md_table(
        ["직전 하락 깊이", "현재 상승구간 일수", "n", "내일 지속%", "평균 fut5%", "평균 fut20%(순)", "fut20 중앙값%", "20일 플러스율"],
        [[r.depth_b, r.day_b, f"{int(r.n):,}", pct(r.cont_rate), pct_raw(r.fut5 * 100), pct_raw(r.fut20 * 100), pct_raw(r.med20 * 100), pct(r.win20)] for r in t3.itertuples()],
    ))
    report.append("")

    # 4) 하락 구간 반등 확률: 일수 × 누적폭(큼/작음)
    down = disp[disp["seg_direction"] < 0].copy()
    down["cum_big"] = np.where(down["seg_cum_pct"].abs() >= 10, "|누적|>=10%", "|누적|<10%")
    t4 = agg_table(down, ["day_b", "cum_big"])
    t4["ord"] = t4["day_b"].map(order)
    t4 = t4.sort_values(["ord", "cum_big"])
    report.append("## 4. 하락 구간에서 버티면 반등하나 — 하락 일수 × 낙폭 (전체 기간, fut20 = 반등 실현)")
    report.append(md_table(
        ["하락구간 일수", "낙폭", "n", "내일 지속%(하락계속)", "평균 fut5%", "평균 fut20%(순)", "fut20 중앙값%", "20일 플러스율"],
        [[r.day_b, r.cum_big, f"{int(r.n):,}", pct(r.cont_rate), pct_raw(r.fut5 * 100), pct_raw(r.fut20 * 100), pct_raw(r.med20 * 100), pct(r.win20)] for r in t4.itertuples()],
    ))
    report.append("")

    # 5) 디사일 캘리브레이션 + 호라이즌별 AUC (테스트 기간)
    tb = disp[disp["in_test"]].dropna(subset=["fut20_net"]).copy()
    auc_rows = []
    for name, col in (("V2(43)", "prob_v2"), ("OLD31", "prob_old")):
        r = {"variant": name}
        for h, fc in (("1일", "fut1_net"), ("3일", "fut3_net"), ("5일", "fut5_net"), ("20일", "fut20_net")):
            sub = tb.dropna(subset=[fc])
            r[h] = roc_auc_score((sub[fc] > 0).astype(int), sub[col]) if sub[col].nunique() > 2 else np.nan
        auc_rows.append([name] + [f"{r[h]:.4f}" for h in ("1일", "3일", "5일", "20일")])
    report.append("## 5. 호라이즌별 AUC — 신호는 단타용인가 스윙용인가 (테스트 기간)")
    report.append(md_table(["변형", "AUC 1일", "AUC 3일", "AUC 5일", "AUC 20일"], auc_rows))
    report.append("")
    tb["decile"] = pd.qcut(tb["prob_v2"], 10, duplicates="drop")
    dec = tb.groupby("decile", observed=True).agg(
        p_lo=("prob_v2", "min"), p_hi=("prob_v2", "max"), n=("prob_v2", "size"),
        f1=("fut1_net", "mean"), f3=("fut3_net", "mean"), f5=("fut5_net", "mean"),
        f20=("fut20_net", "mean"), w20=("win20", "mean"),
    ).reset_index()
    report.append("### V2 확률 디사일별 실현 수익 (테스트 기간)")
    report.append(md_table(
        ["디사일", "prob 범위", "n", "fut1%", "fut3%", "fut5%", "fut20%(순)", "플러스율20"],
        [
            [f"{i + 1}", f"{r.p_lo:.2f}-{r.p_hi:.2f}", f"{int(r.n):,}", pct_raw(r.f1 * 100), pct_raw(r.f3 * 100), pct_raw(r.f5 * 100), pct_raw(r.f20 * 100), pct(r.w20)]
            for i, r in enumerate(dec.itertuples())
        ],
    ))
    report.append("")

    # 6) 가격대별
    def price_bucket(c: float) -> str:
        if c < 5:
            return "<$5"
        if c < 20:
            return "$5-20"
        if c < 100:
            return "$20-100"
        return "$100+"

    tb["price_b"] = tb["close"].apply(price_bucket)
    price_order = {"<$5": 0, "$5-20": 1, "$20-100": 2, "$100+": 3}
    price_rows = []
    def _bucket_auc(sub: pd.DataFrame, col: str) -> float:
        yv = (sub["fut20_net"] > 0).astype(int)
        if len(sub) <= 200 or yv.nunique() != 2:
            return np.nan
        return float(roc_auc_score(yv, sub[col]))

    for name, sub in tb.groupby("price_b"):
        y = (sub["fut20_net"] > 0).astype(int)
        thr = float(sub["prob_v2"].quantile(0.8))
        top = sub[sub["prob_v2"] >= thr]
        price_rows.append(
            [name, f"{len(sub):,}", pct(y.mean()), f"{_bucket_auc(sub, 'prob_v2'):.4f}", f"{_bucket_auc(sub, 'prob_old'):.4f}",
             pct_raw(float(top["fut20_net"].mean()) * 100), f"{float(sub['seg_days'].mean()):.1f}", pct(float(sub["cont"].mean()))]
        )
    price_rows.sort(key=lambda r: price_order[r[0]])
    report.append("## 6. 가격대별 신호 품질 (테스트 기간)")
    report.append("주의: 종가는 현지통화 단위라 전시장 가격대는 통화/시장 구성과 섞인다. US 전용표를 함께 본다.")
    report.append(md_table(
        ["가격대", "n", "베이스 플러스율20", "V2 AUC20", "OLD AUC20", "V2 상위20% 평균 fut20%(순)", "평균 구간일수", "내일 지속%"],
        price_rows,
    ))
    us = tb[tb["market"] == "US"]
    if len(us) > 1000:
        us_rows = []
        for name, sub in us.groupby("price_b"):
            yv = (sub["fut20_net"] > 0).astype(int)
            thr_u = float(sub["prob_v2"].quantile(0.8))
            top_u = sub[sub["prob_v2"] >= thr_u]
            us_rows.append(
                [name, f"{len(sub):,}", pct(yv.mean()), f"{_bucket_auc(sub, 'prob_v2'):.4f}", f"{_bucket_auc(sub, 'prob_old'):.4f}",
                 pct_raw(float(top_u["fut20_net"].mean()) * 100), f"{float(sub['seg_days'].mean()):.1f}", pct(float(sub["cont"].mean()))]
            )
        us_rows.sort(key=lambda r: price_order[r[0]])
        report.append("### US 전용 가격대")
        report.append(md_table(
            ["가격대", "n", "베이스 플러스율20", "V2 AUC20", "OLD AUC20", "V2 상위20% 평균 fut20%(순)", "평균 구간일수", "내일 지속%"],
            us_rows,
        ))
    report.append("")

    # --- 턴별 플레이 ---
    series_by_symbol: dict[str, Series] = {}
    rounds_all: list[dict] = []
    for variant, cols, probs, thr in (
        ("V2", FEATURE_COLUMNS, prob_v2, thr_v2),
        ("OLD31", OLD_COLUMNS, prob_old, thr_old),
    ):
        slist = build_series_list(per_symbol, probs, exp_ret_arr, cols)
        for s in slist:
            series_by_symbol[s.symbol] = s
        recs = play_rounds(variant, slist, feat_arrays, series_by_symbol, spy, thr, args.rounds, args.seed + (0 if variant == "V2" else 1000), cutoff)
        rounds_all += recs
        print(f"플레이 완료 {variant} {len(recs)}라운드 ({time.time() - started:.0f}s)", flush=True)

    for rec in rounds_all:
        rec["class"], rec["tags"] = classify_round(rec)
    flat_rows = [
        {
            "variant": r["variant"], "symbol": r["symbol"], "start_date": r["start_date"],
            "class": r["class"], "bought": r["bought"], "return_pct": round(r["return_pct"], 2),
            "held_bars": r.get("held_bars"), "mfe_pct": r.get("mfe_pct"), "mae_pct": r.get("mae_pct"),
            "entry_seg_days": r.get("entry_seg_days"), "entry_seg_cum_pct": r.get("entry_seg_cum_pct"),
            "entry_prev_cum_pct": r.get("entry_prev_cum_pct"),
            "post_exit_20d_pct": r.get("post_exit_20d_pct"), "post_pass_20d_pct": r.get("post_pass_20d_pct"),
        }
        for r in rounds_all
    ]
    rounds_df = pd.DataFrame(flat_rows)
    rounds_path = data_dir / "dissect_rounds.csv"
    rounds_df.to_csv(rounds_path, index=False)

    report.append("## 7. 게임 한 판씩 플레이한 결과 집계 (라운드 " + str(args.rounds) + "판 × 2변형, teacher 정책)")
    for variant in ("V2", "OLD31"):
        sub = rounds_df[rounds_df["variant"] == variant]
        traded = sub[sub["bought"]]
        counts = Counter(sub["class"])
        report.append(
            f"- {variant}: 매수 {int(sub['bought'].sum())}/{len(sub)}판, 거래 평균 {traded['return_pct'].mean() if len(traded) else float('nan'):+.2f}%, "
            f"중앙값 {traded['return_pct'].median() if len(traded) else float('nan'):+.2f}%, "
            f"승률 {(traded['return_pct'] > 0).mean() if len(traded) else float('nan'):.1%} | 분류: " + ", ".join(f"{k} {v}" for k, v in counts.most_common())
        )
    report.append("")
    # 진입형 × 실현 (V2 매수만)
    buys = rounds_df[(rounds_df["variant"] == "V2") & (rounds_df["bought"])].copy()
    if len(buys):
        buys["depth_b"] = buys["entry_prev_cum_pct"].apply(depth_bucket)
        buys["day_b"] = buys["entry_seg_days"].apply(day_bucket)
        bg = buys.groupby(["depth_b", "day_b"]).agg(n=("return_pct", "size"), mean_ret=("return_pct", "mean"), win=("return_pct", lambda s: float((s > 0).mean()))).reset_index()
        report.append("### V2 매수 진입형 × 실현 (표본 작으니 경향만)")
        report.append(md_table(
            ["직전 하락 깊이", "진입 시 상승구간 일수", "n", "평균 수익%", "승률"],
            [[r.depth_b, r.day_b, f"{int(r.n)}", pct_raw(r.mean_ret), pct(r.win)] for r in bg.itertuples()],
        ))
        report.append("")

    report.append("## 8. 턴별 트랜스크립트 (실제 플레이 복기)")
    report.append("모델이 왜 샀고/팔았고/패스했는지, 그 직후 차트가 실제로 어떻게 움직였는지를 한 판씩 기록한다.")
    report.append("")
    v2_recs = [r for r in rounds_all if r["variant"] == "V2"]
    class_order = ["가짜반등 손실", "손실 청산", "고점 반납", "일찍 판 케이스", "수익 청산", "소폭 손실", "패스 놓침", "패스 잘함", "패스 무난"]
    shown_classes: Counter = Counter()
    transcripts: list[str] = []
    for wanted in class_order:
        for rec in v2_recs:
            if rec["class"] != wanted or shown_classes[wanted] >= args.showcase_per_class:
                continue
            transcripts.append(render_transcript(rec, feat_arrays[rec["symbol"]]))
            shown_classes[wanted] += 1
    report.append("\n\n".join(transcripts))
    report.append("")

    # --- 종합 해석 (실측값으로 자동 생성) ---
    def cell(df: pd.DataFrame, **kw) -> pd.Series | None:
        sub = df
        for k, v in kw.items():
            sub = sub[sub[k] == v]
        return sub.iloc[0] if len(sub) else None

    findings: list[str] = []
    up_best = t1[t1["dir_b"] == "상승"].sort_values("cont_rate", ascending=False)
    if len(up_best):
        r = up_best.iloc[0]
        findings.append(f"상승 구간 내일 지속률은 '{r.day_b}일' 버킷이 최고 {r.cont_rate:.1%}(20일 플러스율 {r.win20:.1%})다. 1-8일 버킷은 48% 안팎 동전던지기 수준이라 구간 나이 자체는 약한 신호이고, 오래 이어진 런은 내일은 이어져도 20일 승률은 낮아지는 점(표 1)을 함께 본다.")
    trap = cell(t3, depth_b="깊음(-8~-15%)", day_b="1")
    trap2 = cell(t3, depth_b="매우깊음(<-15%)", day_b="1")
    shallow_long = cell(t3, depth_b="얕음(>-3%)", day_b="6-8")
    for nm, c in (("깊음×1일", trap), ("매우깊음×1일", trap2)):
        if c is not None:
            findings.append(f"가짜 반등 후보({nm}): n={int(c.n):,} 내일 지속 {c.cont_rate:.1%}, 20일 플러스율 {c.win20:.1%}, 평균 fut20 {c.fut20 * 100:+.2f}%.")
    if shallow_long is not None:
        findings.append(f"대조군 얕은 조정×6-8일: 내일 지속 {shallow_long.cont_rate:.1%}, 20일 플러스율 {shallow_long.win20:.1%}, 평균 fut20 {shallow_long.fut20 * 100:+.2f}%. 얕은 조정 후 자리 잡은 상승이 깊게 떨어진 뒤 첫 반등보다 계속될 확률이 높은지 표 3에서 직접 확인한다.")
    if len(dec) >= 2:
        mono5 = bool((np.diff(dec["f5"].to_numpy()) >= -0.002).mean() >= 0.7)
        findings.append(
            f"확률 디사일: fut20 단조성 {'점검필요' if dec['f20'].iloc[-1] <= dec['f20'].iloc[0] else '양호'}, fut5 기준으로는 {'대체로 단조 증가' if mono5 else '단조성 약함'}. "
            f"최상위 디사일 평균 fut1 {dec['f1'].iloc[-1] * 100:+.2f}%, fut3 {dec['f3'].iloc[-1] * 100:+.2f}%, fut5 {dec['f5'].iloc[-1] * 100:+.2f}%, fut20 {dec['f20'].iloc[-1] * 100:+.2f}%(순비용차감)."
        )
    report.append("## 9. 종합 — 차트 해부에서 뽑은 가설과 다음 수정안")
    for f in findings:
        report.append(f"- {f}")
    report.append("- 수정안 후보(다음 실험에서 검증): ① 딥 구매(dip buy) 후 1-4봉 만에 단일봉 약신호로 파는 패턴은 왕복비용을 못 넘는다 — 매도 신호 연속성(예: 3봉 연속 약세)과 최소 보유를 정책에 반영해 검증, ② 20일 라벨과 별개로 3-5일 라벨 단타 모델 분리(디사일 fut1은 음수, fut5부터 양수), ③ 가격대별 임계는 현지통화/유동성 혼재를 분리한 뒤(US 등 시장 내) 판단, ④ 깊은 하락 직후 첫 반등은 승률보다 분산이 큰 복권형이므로 진입 차단보다 손절/베팅 크기로 다루기.")
    report.append("- 주의: 본 리포트는 표본(종목 " + str(len(per_symbol)) + ") 축소 학습 결과다. 승격 판단은 experiment_v2 전체 결과와 함께 본다.")
    report.append("")

    out = data_dir / "dissect_report.md"
    out.write_text("\n".join(report), encoding="utf-8")
    print(f"저장: {out} / {rounds_path} ({time.time() - started:.0f}s)", flush=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
