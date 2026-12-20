"""모델 반복 개선 실험 v8 — 흐름 꺾임 청산(트레일링/추세이탈/이익보호) 검증.

사용자 불만: AI가 상승 흐름이 꺾여도 계속 들고 있다가 손실로 청산한다.
현행 R2G 정책은 20일 확률/기대수익이 약해질 때만(3봉 연속, 최소 5봉 보유)
매도하고, 그 사이 고점 대비 이익 반납이나 단기 추세 이탈을 전혀 보지 않는다.

이 실험은 v3_cache.pkl의 OLD20 예측(서버 OLD31과 동일 계열)을 그대로 두고
청산 규칙만 바꿔 10년 챌린지(다수 시드)와 거래별 통계(승률, 평균 손실,
고점 반납폭, 청산 사유 분포)를 함께 비교한다.

평가 규율은 v3와 동일:
- 스크리닝은 부분집합(기본 2500종목, 10시드), 확정은 전체 종목·새 시드(오프셋 5000).
- 후반기(eval_start=2025-06-01)에서도 유지되는지 확인한다.
- 청산 규칙은 보이는 봉(시점 t 이하)만 사용한다(미래 누수 없음).

사용:
  python scripts/timing_model/iterate_v8_exit.py --data-dir data/timing_model --stage sweep
  python scripts/timing_model/iterate_v8_exit.py --data-dir data/timing_model --stage confirm
"""
from __future__ import annotations

import argparse
import json
import sys
import time
import warnings
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

from iterate_v3 import compute_quantiles, load_cache, make_series, subset_symbols  # noqa: E402
from rl_env import EPISODE_BARS, RoundEnv  # noqa: E402

STOP_LOSS_PCT = -8.0
TAKE_PROFIT_PCT = 25.0
MAX_HOLD_BARS = 60

# 공통 매수/기본 매도 규칙(R2G). 청산 실험은 여기에 flow_* 규칙만 추가한다.
BASE_CFG = {
    "sell_streak": 3,
    "min_hold": 5,
    "exp_gate": True,
    "exp_min": 0.0,
    "momentum_only": False,
    "min_seg_days": 3,
    "q": 0.80,
    "sell_thr": None,  # quantiles OLD20 q40로 채운다
}

FLOW_POLICIES: dict[str, dict] = {
    "R2G_baseline": {},
    # 0) 약신호가 이익 구간에서 나오면 즉시 이익 실현
    "F_weak_profit_now": {"profit_weak_immediate": True},
    # 1) 항상 트레일링(진입 직후부터 고점 대비 trail%)
    "F_trail3": {"trail_pct": 0.03},
    "F_trail5": {"trail_pct": 0.05},
    "F_trail8": {"trail_pct": 0.08},
    "F_trail10": {"trail_pct": 0.10},
    # 2) 이익이 활성화된 뒤에만 트레일링(고점 수익률이 activate 이상일 때)
    "F_trail_a3_3": {"trail_activate_pct": 3.0, "trail_pct": 0.03},
    "F_trail_a5_3": {"trail_activate_pct": 5.0, "trail_pct": 0.03},
    "F_trail_a5_5": {"trail_activate_pct": 5.0, "trail_pct": 0.05},
    "F_trail_a8_4": {"trail_activate_pct": 8.0, "trail_pct": 0.04},
    "F_trail_a8_5": {"trail_activate_pct": 8.0, "trail_pct": 0.05},
    "F_trail_a10_5": {"trail_activate_pct": 10.0, "trail_pct": 0.05},
    "F_trail_a10_7": {"trail_activate_pct": 10.0, "trail_pct": 0.07},
    # 3) 이익 본전 보호: 고점 +activate% 달성 후 본전/비용 아래로 떨어지면 청산
    "F_breakeven_a5": {"breakeven_activate_pct": 5.0},
    "F_breakeven_a8": {"breakeven_activate_pct": 8.0},
    "F_breakeven_a10": {"breakeven_activate_pct": 10.0},
    # 4) 단기 추세 이탈: 종가가 MA5/10/20을 하향 이탈(교차)하면 청산
    "F_ma5_cross": {"ma_break": 5, "ma_trigger": "cross"},
    "F_ma10_cross": {"ma_break": 10, "ma_trigger": "cross"},
    "F_ma20_cross": {"ma_break": 20, "ma_trigger": "cross"},
    "F_ma5_cross_profit": {"ma_break": 5, "ma_trigger": "cross", "ma_min_profit_pct": 0.0},
    "F_ma10_cross_profit": {"ma_break": 10, "ma_trigger": "cross", "ma_min_profit_pct": 0.0},
    # 5) 하락 구간 전환: 종가 하락일이 k일 연속(구간 방향 -)이면 청산
    "F_downseg1": {"down_seg_days": 1, "down_seg_min_profit_pct": 0.0},
    "F_downseg2": {"down_seg_days": 2, "down_seg_min_profit_pct": 0.0},
    "F_downseg1_any": {"down_seg_days": 1, "down_seg_min_profit_pct": None},
    # 6) 결합: 트레일 + 이익 중 약신호 즉시
    "F_trail5_weakprofit": {"trail_pct": 0.05, "profit_weak_immediate": True},
    "F_trail_a8_5_weakprofit": {"trail_activate_pct": 8.0, "trail_pct": 0.05, "profit_weak_immediate": True},
    "F_trail_a8_5_ma10": {"trail_activate_pct": 8.0, "trail_pct": 0.05, "ma_break": 10, "ma_trigger": "cross"},
    # 7) 2차 정제: 이익 중 약신호 즉시 + 고점 활성 트레일/본전 보호, 고수익 구간 이익잠금
    "F_weak_profit_hold2": {"profit_weak_immediate": True, "profit_weak_min_hold": 2},
    "F_weak_profit_hold3": {"profit_weak_immediate": True, "profit_weak_min_hold": 3},
    "F_weak_profit_p2": {"profit_weak_immediate": True, "profit_weak_min_pct": 2.0},
    "F_weak_profit_p5": {"profit_weak_immediate": True, "profit_weak_min_pct": 5.0},
    "F_weak_profit_hold2_p2": {"profit_weak_immediate": True, "profit_weak_min_hold": 2, "profit_weak_min_pct": 2.0},
    "F_weak_profit_hold2_p5": {"profit_weak_immediate": True, "profit_weak_min_hold": 2, "profit_weak_min_pct": 5.0},
    "F_weak_profit_hold3_p5": {"profit_weak_immediate": True, "profit_weak_min_hold": 3, "profit_weak_min_pct": 5.0},
    "F_weak_profit_q50": {"profit_weak_immediate": True, "profit_weak_q": 50},
    "F_weak_profit_q60": {"profit_weak_immediate": True, "profit_weak_q": 60},
    "F_weak_profit_be_a8": {"profit_weak_immediate": True, "breakeven_activate_pct": 8.0},
    "F_weak_profit_be_a10": {"profit_weak_immediate": True, "breakeven_activate_pct": 10.0},
    "F_weak_profit_be_a12": {"profit_weak_immediate": True, "breakeven_activate_pct": 12.0},
    "F_weak_profit_trail_a10_5": {"profit_weak_immediate": True, "trail_activate_pct": 10.0, "trail_pct": 0.05},
    "F_weak_profit_trail_a12_4": {"profit_weak_immediate": True, "trail_activate_pct": 12.0, "trail_pct": 0.04},
    "F_weak_profit_trail_a12_6": {"profit_weak_immediate": True, "trail_activate_pct": 12.0, "trail_pct": 0.06},
    "F_weak_profit_trail_a15_5": {"profit_weak_immediate": True, "trail_activate_pct": 15.0, "trail_pct": 0.05},
    "F_weak_profit_trail_a20_5": {"profit_weak_immediate": True, "trail_activate_pct": 20.0, "trail_pct": 0.05},
    "F_trail_a12_5": {"trail_activate_pct": 12.0, "trail_pct": 0.05},
    "F_trail_a15_5": {"trail_activate_pct": 15.0, "trail_pct": 0.05},
    "F_trail_a15_8": {"trail_activate_pct": 15.0, "trail_pct": 0.08},
    "F_trail_a18_6": {"trail_activate_pct": 18.0, "trail_pct": 0.06},
    "F_trail_a20_5": {"trail_activate_pct": 20.0, "trail_pct": 0.05},
    "F_breakeven_a12": {"breakeven_activate_pct": 12.0},
    "F_breakeven_a15": {"breakeven_activate_pct": 15.0},
    "F_ma5_cross_p5": {"ma_break": 5, "ma_trigger": "cross", "ma_min_profit_pct": 5.0},
    "F_ma5_cross_p10": {"ma_break": 5, "ma_trigger": "cross", "ma_min_profit_pct": 10.0},
    "F_ma10_cross_p5": {"ma_break": 10, "ma_trigger": "cross", "ma_min_profit_pct": 5.0},
    "F_ma10_cross_p10": {"ma_break": 10, "ma_trigger": "cross", "ma_min_profit_pct": 10.0},
}


def add_ma_arrays(entry: dict, windows: tuple[int, ...] = (5, 10, 20)) -> None:
    """청산 규칙용 이동평균을 종목 캐시에 1회 계산해 붙인다."""
    if "ma" in entry:
        return
    closes = entry["closes"].astype(np.float64)
    out: dict[int, np.ndarray] = {}
    for w in windows:
        ma = np.full(len(closes), np.nan, dtype=np.float64)
        if len(closes) >= w:
            csum = np.cumsum(np.insert(closes, 0, 0.0))
            ma[w - 1 :] = (csum[w:] - csum[:-w]) / w
        out[w] = ma
    entry["ma"] = out


def _weak_now(prob: float, exp: float, sell_thr: float) -> bool:
    return prob < sell_thr or exp < -0.02


def play_seed_flow(env: RoundEnv, entry: dict, cfg: dict, thr: float, stats: dict | None = None) -> dict:
    """R2G + flow 청산 규칙으로 에피소드 1개를 플레이한다."""
    s = env.series
    sell_thr = float(cfg.get("sell_thr", 0.42))
    trail_pct = cfg.get("trail_pct")
    trail_activate = cfg.get("trail_activate_pct", 0.0)
    breakeven_activate = cfg.get("breakeven_activate_pct")
    ma_break = cfg.get("ma_break")
    ma_trigger = cfg.get("ma_trigger", "cross")
    ma_min_profit = cfg.get("ma_min_profit_pct", None)
    down_seg_days = cfg.get("down_seg_days")
    down_seg_min_profit = cfg.get("down_seg_min_profit_pct", 0.0)
    profit_weak_immediate = bool(cfg.get("profit_weak_immediate", False))
    profit_weak_min_pct = float(cfg.get("profit_weak_min_pct", 0.0))
    profit_weak_min_hold = int(cfg.get("profit_weak_min_hold", 0))
    profit_weak_prob_thr = float(cfg.get("profit_weak_prob_thr", sell_thr))
    ma_arr = entry["ma"].get(ma_break) if ma_break else None
    seg_dir = entry["seg_dir"]
    seg_days_arr = entry["seg_days"]

    weak_streak = 0
    bought = False
    steps = 0
    held_bars = 0
    peak_close = 0.0
    exit_reason = None
    trade_ret = 0.0
    peak_ret = 0.0
    for _ in range(EPISODE_BARS + 2):
        t = int(env.t)
        prob = float(s.prob[t])
        exp = float(s.exp_ret[t])
        close_t = float(s.closes[t])
        holding = env.holding
        if holding:
            if close_t > peak_close:
                peak_close = close_t
            pnl = (close_t / env.entry_price - 1.0) * 100.0
            peak_ret = max(peak_ret, (peak_close / env.entry_price - 1.0) * 100.0)
            peak_pnl = (peak_close / env.entry_price - 1.0) * 100.0
            weak = _weak_now(prob, exp, sell_thr)
            weak_streak = weak_streak + 1 if weak else 0
            hard_sell = (
                pnl <= STOP_LOSS_PCT
                or pnl >= TAKE_PROFIT_PCT
                or env.held >= MAX_HOLD_BARS
            )
            signal_sell = env.held >= cfg["min_hold"] and weak_streak >= cfg["sell_streak"]
            flow_sell = False
            if (
                profit_weak_immediate
                and env.held >= profit_weak_min_hold
                and (prob < profit_weak_prob_thr or exp < -0.02)
                and pnl > profit_weak_min_pct
            ):
                flow_sell = True
                exit_reason = "profit_weak"
            if not flow_sell and trail_pct is not None and peak_close > 0:
                if peak_pnl >= float(trail_activate) and close_t <= peak_close * (1.0 - float(trail_pct)):
                    flow_sell = True
                    exit_reason = "trail"
            if not flow_sell and breakeven_activate is not None:
                if peak_pnl >= float(breakeven_activate) and pnl <= 0.0:
                    flow_sell = True
                    exit_reason = "breakeven"
            if not flow_sell and ma_break:
                ma_ok = t > 0 and not np.isnan(ma_arr[t]) and not np.isnan(ma_arr[t - 1])
                if ma_ok and (ma_min_profit is None or pnl >= float(ma_min_profit)):
                    if ma_trigger == "below":
                        broke = close_t < ma_arr[t]
                    else:
                        broke = close_t < ma_arr[t] and float(s.closes[t - 1]) >= ma_arr[t - 1]
                    if broke:
                        flow_sell = True
                        exit_reason = "ma_break"
            if not flow_sell and down_seg_days:
                if (
                    int(seg_dir[t]) < 0
                    and int(seg_days_arr[t]) >= int(down_seg_days)
                    and (down_seg_min_profit is None or pnl >= float(down_seg_min_profit))
                ):
                    flow_sell = True
                    exit_reason = "down_seg"
            if hard_sell:
                if pnl <= STOP_LOSS_PCT:
                    reason = "stop_loss"
                elif pnl >= TAKE_PROFIT_PCT:
                    reason = "take_profit"
                else:
                    reason = "max_hold"
                # 하드 규칙이 최우선 사유로 남도록 덮어쓴다(동시 충족 시).
                exit_reason = reason
            elif not flow_sell and signal_sell:
                exit_reason = "weak_signal"
            action = 2 if (hard_sell or signal_sell or flow_sell) else 1
            if flow_sell and not hard_sell and exit_reason is None:
                exit_reason = "flow"
        else:
            weak_streak = 0
            seg_d = int(seg_dir[t])
            ok = prob >= thr
            if ok and cfg.get("exp_gate") and exp <= float(cfg.get("exp_min", 0.0)):
                ok = False
            if ok and cfg.get("momentum_only") and seg_d <= 0:
                ok = False
            if ok and int(entry["seg_days"][t]) < int(cfg.get("min_seg_days", 0)):
                ok = False
            if ok:
                action = 0
                bought = True
                peak_close = close_t
                peak_ret = 0.0
            elif env.elapsed >= 5:
                action = 3
            else:
                action = 1
        _, _, done, info = env.step(action)
        steps += 1
        if info.get("bought"):
            held_bars = 0
        if env.holding:
            held_bars += 1
        if done and bought:
            trade_ret = float(env.equity - 1.0) * 100.0
            held_bars = int(env.held) if "sold" in info or "force_sold" in info else held_bars
            if exit_reason is None:
                exit_reason = "force_sold" if info.get("force_sold") else ("sell" if info.get("sold") else "other")
            if stats is not None:
                stats["trades"].append(
                    {
                        "ret_pct": trade_ret,
                        "peak_ret_pct": peak_ret,
                        "giveback_pct": peak_ret - trade_ret,
                        "held_bars": int(env.held) if not env.holding else held_bars,
                        "reason": exit_reason,
                    }
                )
        if done:
            break
    return {"steps": steps, "bought": bought}


def run_challenge_flow(
    cache: dict,
    series_list: list,
    spy: dict,
    model_name: str,
    policy_name: str,
    cfg: dict,
    thr: float,
    symbols: list[str],
    seeds: int,
    eval_start: str | None,
    seed_offset: int = 0,
) -> dict:
    entry_by_symbol = {s: cache[s] for s in symbols}
    for s in symbols:
        add_ma_arrays(entry_by_symbol[s])
    results = []
    all_stats: dict = {"trades": []}
    for seed in range(seeds):
        rng = np.random.default_rng(1000 + seed_offset + seed)
        env = RoundEnv(series_list, spy, rng, eval_start=eval_start or "2023-11-19")
        env.set_standardizer(np.zeros(1), np.ones(1))
        capital = 1.0
        days = 0
        trades = 0
        wins = 0
        first_date = None
        last_date = None
        guard = 0
        seed_stats: dict = {"trades": []}
        while days < 2500 and guard < 5000:
            guard += 1
            _obs, info = env.reset()
            if first_date is None:
                first_date = str(env.series.dates[env.start])[:10]
            entry = entry_by_symbol[str(env.series.symbol)]
            played = play_seed_flow(env, entry, cfg, thr, seed_stats)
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
        all_stats["trades"].extend(seed_stats["trades"])
    finals = np.array([r["final_capital_x"] for r in results], dtype=float)
    alphas = np.array([r["alpha_pct_vs_spy_span"] for r in results], dtype=float)
    tr = all_stats["trades"]
    rets = np.array([x["ret_pct"] for x in tr], dtype=float)
    peaks = np.array([x["peak_ret_pct"] for x in tr], dtype=float)
    gb = np.array([x["giveback_pct"] for x in tr], dtype=float)
    holds = np.array([x["held_bars"] for x in tr], dtype=float)
    reasons: dict[str, int] = {}
    for x in tr:
        reasons[x["reason"]] = reasons.get(x["reason"], 0) + 1
    losses = rets[rets <= 0]
    trade_summary = {
        "n": int(len(rets)),
        "win_rate": round(float(np.mean(rets > 0)), 4) if len(rets) else 0.0,
        "mean_ret_pct": round(float(rets.mean()), 3) if len(rets) else 0.0,
        "median_ret_pct": round(float(np.median(rets)), 3) if len(rets) else 0.0,
        "mean_loss_pct": round(float(losses.mean()), 3) if len(losses) else 0.0,
        "worst_ret_pct": round(float(rets.min()), 3) if len(rets) else 0.0,
        "mean_peak_pct": round(float(peaks.mean()), 3) if len(peaks) else 0.0,
        "mean_giveback_pct": round(float(gb.mean()), 3) if len(gb) else 0.0,
        "median_giveback_pct": round(float(np.median(gb)), 3) if len(gb) else 0.0,
        "mean_hold_bars": round(float(holds.mean()), 2) if len(holds) else 0.0,
        "exit_reasons": dict(sorted(reasons.items(), key=lambda kv: -kv[1])),
    }
    return {
        "model": model_name,
        "policy": policy_name,
        "threshold": thr,
        "cfg": cfg,
        "seeds_n": seeds,
        "eval_start": eval_start,
        "seed_offset": seed_offset,
        "symbols_n": len(symbols),
        "mean_final_capital_x": round(float(finals.mean()), 4),
        "median_final_capital_x": round(float(np.median(finals)), 4),
        "mean_alpha_pct": round(float(alphas.mean()), 2),
        "median_alpha_pct": round(float(np.median(alphas)), 2),
        "alpha_win_rate": round(float(np.mean(alphas > 0)), 3),
        "mean_trades": round(float(np.mean([r["trades"] for r in results])), 1),
        "trade_summary": trade_summary,
        "results": results,
    }


def main() -> int:
    warnings.filterwarnings("ignore", category=RuntimeWarning)
    parser = argparse.ArgumentParser(description="v8 흐름 꺾임 청산 정책 실험")
    parser.add_argument("--data-dir", default="data/timing_model")
    parser.add_argument("--stage", choices=["sweep", "confirm", "all"], default="sweep")
    parser.add_argument("--symbols", type=int, default=2500)
    parser.add_argument("--seeds", type=int, default=10)
    parser.add_argument("--confirm-seeds", type=int, default=100)
    parser.add_argument("--late-seeds", type=int, default=50)
    parser.add_argument("--only", default="", help="쉼표 구분 정책 이름만 실행")
    parser.add_argument("--out", default="", help="결과 JSON(기본 data-dir/model/iterate_v8_exit.json)")
    args = parser.parse_args()

    started = time.time()
    data_dir = Path(args.data_dir)
    out_path = Path(args.out) if args.out else data_dir / "model" / "iterate_v8_exit.json"
    cache_path = data_dir / "model" / "v3_cache.pkl"
    payload = load_cache(argparse.Namespace(cache=str(cache_path)), data_dir)
    cache = payload["cache"]
    cutoff = str(payload["cutoff"])
    import pandas as pd

    benchmark = pd.read_parquet(data_dir / "spy_daily.parquet")
    spy = {str(d)[:10]: float(c) for d, c in zip(benchmark["date"].astype(str), benchmark["close"], strict=False)}
    all_symbols = sorted(cache.keys())
    quantiles = compute_quantiles(cache, cutoff)
    base_cfg = dict(BASE_CFG)
    base_cfg["sell_thr"] = float(quantiles["OLD20"]["q40"])
    thr = float(quantiles["OLD20"]["q80"])
    print(f"로드 완료 {len(all_symbols)}종목 ({time.time() - started:.0f}s) thr={thr:.5f} sell_thr={base_cfg['sell_thr']:.5f}", flush=True)

    selected_names = [x.strip() for x in args.only.split(",") if x.strip()] or list(FLOW_POLICIES.keys())
    report: dict = {}
    if out_path.exists():
        try:
            report = json.loads(out_path.read_text(encoding="utf-8"))
        except Exception:
            report = {}
    report.setdefault("cutoff", cutoff)
    report.setdefault("threshold", thr)
    report.setdefault("sell_threshold", base_cfg["sell_thr"])

    if args.stage in ("sweep", "all"):
        sweep_symbols = subset_symbols(all_symbols, args.symbols)
        series_list = make_series(cache, "OLD20", sweep_symbols)
        sweep_by_name = {r["policy"]: r for r in report.get("sweep", [])}
        for name in selected_names:
            cfg = dict(base_cfg)
            cfg.update(FLOW_POLICIES[name])
            if "profit_weak_q" in cfg:
                q = int(cfg.pop("profit_weak_q"))
                cfg["profit_weak_prob_thr"] = float(quantiles["OLD20"][f"q{q}"])
            res = run_challenge_flow(
                cache, series_list, spy, "OLD20", name, cfg, thr, sweep_symbols,
                args.seeds, cutoff,
            )
            sweep_by_name[name] = res
            ts = res["trade_summary"]
            print(
                f"[sweep] {name:26s} mean {res['mean_final_capital_x']:.3f}x med {res['median_final_capital_x']:.3f}x "
                f"alpha_win {res['alpha_win_rate']:.3f} trades {res['mean_trades']:.1f} | "
                f"win {ts['win_rate']:.3f} avg {ts['mean_ret_pct']:.2f}% avgLoss {ts['mean_loss_pct']:.2f}% "
                f"giveback {ts['mean_giveback_pct']:.2f}% hold {ts['mean_hold_bars']:.1f} reasons {ts['exit_reasons']} "
                f"({time.time() - started:.0f}s)",
                flush=True,
            )
            ordered = [sweep_by_name[k] for k in FLOW_POLICIES if k in sweep_by_name]
            report["sweep"] = ordered
            out_path.write_text(json.dumps(report, indent=2, ensure_ascii=False), encoding="utf-8")

    if args.stage in ("confirm", "all"):
        confirm_symbols = all_symbols
        series_list = make_series(cache, "OLD20", confirm_symbols)
        confirm_by_key = {(r["policy"], r.get("eval_start")): r for r in report.get("confirm", [])}
        names = selected_names
        for name in names:
            cfg = dict(base_cfg)
            cfg.update(FLOW_POLICIES[name])
            if "profit_weak_q" in cfg:
                q = int(cfg.pop("profit_weak_q"))
                cfg["profit_weak_prob_thr"] = float(quantiles["OLD20"][f"q{q}"])
            full = run_challenge_flow(
                cache, series_list, spy, "OLD20", name, cfg, thr, confirm_symbols,
                args.confirm_seeds, cutoff, seed_offset=5000,
            )
            confirm_by_key[(name, cutoff)] = full
            ts = full["trade_summary"]
            print(
                f"[confirm-full] {name:26s} mean {full['mean_final_capital_x']:.3f}x med {full['median_final_capital_x']:.3f}x "
                f"alpha_win {full['alpha_win_rate']:.3f} trades {full['mean_trades']:.1f} | "
                f"win {ts['win_rate']:.3f} avg {ts['mean_ret_pct']:.2f}% avgLoss {ts['mean_loss_pct']:.2f}% "
                f"giveback {ts['mean_giveback_pct']:.2f}% hold {ts['mean_hold_bars']:.1f} reasons {ts['exit_reasons']}",
                flush=True,
            )
            late = run_challenge_flow(
                cache, series_list, spy, "OLD20", name, cfg, thr, confirm_symbols,
                args.late_seeds, "2025-06-01", seed_offset=5000,
            )
            late["eval_start"] = "2025-06-01"
            confirm_by_key[(name, "2025-06-01")] = late
            ts = late["trade_summary"]
            print(
                f"[confirm-late] {name:26s} mean {late['mean_final_capital_x']:.3f}x med {late['median_final_capital_x']:.3f}x "
                f"alpha_win {late['alpha_win_rate']:.3f} trades {late['mean_trades']:.1f} | "
                f"win {ts['win_rate']:.3f} avg {ts['mean_ret_pct']:.2f}% avgLoss {ts['mean_loss_pct']:.2f}% "
                f"giveback {ts['mean_giveback_pct']:.2f}% hold {ts['mean_hold_bars']:.1f} reasons {ts['exit_reasons']}",
                flush=True,
            )
            report["confirm"] = list(confirm_by_key.values())
            out_path.write_text(json.dumps(report, indent=2, ensure_ascii=False), encoding="utf-8")
    print(f"저장: {out_path} ({time.time() - started:.0f}s)", flush=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
