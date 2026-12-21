"""타이밍 게임 챌린지 시뮬레이터 (reportist-analyzer `rl_env.RoundEnv`/`iterate_v3.play_seed` 규칙 이식).

독립 패키지가 analyzer 코드를 import하지 않고도 동일한 정책 게임을 재현하도록
필수 로직만 경량화했다. 슬리피지 +0.5%/-0.5%, 120봉 판정 창, 5봉 후 패스,
-8% 손절/+25% 익절/60봉 만료, 3봉 약세 매도 등 규칙은 원본과 동일하다.
"""

from __future__ import annotations

import math
from collections.abc import Iterator, Mapping, Sequence
from dataclasses import dataclass
from typing import Any

import numpy as np

from persistent_lab.types import EvaluationError

ROUNDTRIP_COST = 0.0105
EPISODE_BARS = 120
CONTEXT_BARS = 240
SLIPPAGE = 0.005
STOP_LOSS_PCT = -8.0
TAKE_PROFIT_PCT = 25.0
MAX_HOLD_BARS = 60
PASS_AFTER_BARS = 5
WEAK_EXP_THRESHOLD = -0.02
DEFAULT_SELL_THR = 0.42
DEFAULT_TARGET_DAYS = 2500
DEFAULT_MAX_GUARD = 5000
DEFAULT_BASE_RNG = 1000


@dataclass
class PolicySeries:
    symbol: str
    days: np.ndarray  # int64 days since epoch
    day_strings: list[str]  # Precomputed YYYY-MM-DD for episode dates
    closes: np.ndarray  # float64
    prob: np.ndarray  # float64
    exp: np.ndarray  # float64
    seg_dir: np.ndarray
    seg_days: np.ndarray
    bad: np.ndarray


def _day_to_string(day: int) -> str:
    return str(np.datetime64(int(day), "D"))[:10]


def coerce_days(raw: Any) -> np.ndarray:
    arr = np.asarray(raw)
    if np.issubdtype(arr.dtype, np.datetime64):
        return arr.astype("datetime64[D]").astype(np.int64)
    return arr.astype(np.int64)


def build_policy_series(
    cache: Mapping[str, Mapping[str, Any]],
    model_key: str,
    symbols: Sequence[str] | None = None,
) -> list[PolicySeries]:
    chosen = list(symbols) if symbols is not None else sorted(cache.keys())
    series_list: list[PolicySeries] = []
    for symbol in chosen:
        entry = cache.get(symbol)
        if entry is None:
            continue
        probs = entry.get("probs") or {}
        if model_key not in probs:
            raise EvaluationError(f"캐시에 모델 키 {model_key!r}가 없습니다 (symbol={symbol})")
        days = coerce_days(entry["days"])
        closes = np.asarray(entry["closes"], dtype=np.float64)
        prob = np.asarray(probs[model_key], dtype=np.float64)
        if model_key.startswith("NEW2") and "exp_new" in entry:
            exp = np.asarray(entry["exp_new"], dtype=np.float64)
        else:
            exp = np.asarray(entry["exp"], dtype=np.float64)
        if len(closes) != len(days) or len(prob) != len(closes) or len(exp) != len(closes):
            raise EvaluationError(f"캐시 배열 길이가 일치하지 않습니다 (symbol={symbol})")
        day_strings = [_day_to_string(day) for day in days.tolist()]
        series_list.append(
            PolicySeries(
                symbol=str(symbol),
                days=days,
                day_strings=day_strings,
                closes=closes,
                prob=prob,
                exp=exp,
                seg_dir=np.asarray(entry["seg_dir"], dtype=np.float64),
                seg_days=np.asarray(entry["seg_days"], dtype=np.float64),
                bad=np.asarray(entry["bad"], dtype=bool),
            )
        )
    return series_list


def _valid_range(series: PolicySeries, eval_start_day: int | None) -> tuple[int, int]:
    lo = CONTEXT_BARS
    hi = len(series.closes) - EPISODE_BARS - 1
    if eval_start_day is not None:
        lo = max(lo, int(np.searchsorted(series.days, eval_start_day, side="left")))
    return lo, hi


def _play_episode(
    series: PolicySeries,
    start: int,
    *,
    cfg: Mapping[str, Any],
    threshold: float,
    record_path: bool = False,
) -> dict[str, Any]:
    closes = series.closes
    probs = series.prob
    exps = series.exp
    seg_dirs = series.seg_dir
    seg_days_arr = series.seg_days
    sell_thr = float(cfg.get("sell_thr", DEFAULT_SELL_THR))
    sell_streak_need = int(cfg["sell_streak"])
    min_hold = int(cfg["min_hold"])
    exp_gate = bool(cfg.get("exp_gate", False))
    exp_min = float(cfg.get("exp_min", 0.0))
    momentum_only = bool(cfg.get("momentum_only", False))
    min_seg_days = int(cfg.get("min_seg_days", 0))
    trail_raw = cfg.get("trail_pct")
    trail_pct = float(trail_raw) if trail_raw is not None else None

    t = start
    elapsed = 0
    holding = False
    entry_price = 0.0
    units = 0.0
    cash = 1.0
    equity = 1.0
    held = 0
    weak_streak = 0
    bought = False
    steps = 0
    peak = 0.0
    entry_index: int | None = None
    trade_path: list[dict[str, Any]] = []

    for _ in range(EPISODE_BARS + 2):
        prob_t = float(probs[t])
        exp_t = float(exps[t])
        close_t = float(closes[t])
        pnl = (
            (close_t / entry_price - 1.0) * 100.0
            if holding and entry_price > 0
            else None
        )

        if holding:
            if close_t > peak:
                peak = close_t
            trail_sell = (
                trail_pct is not None
                and peak > 0
                and close_t <= peak * (1.0 - trail_pct)
            )
            hard_sell = (
                (pnl is not None and pnl <= STOP_LOSS_PCT)
                or (pnl is not None and pnl >= TAKE_PROFIT_PCT)
                or held >= MAX_HOLD_BARS - 1
                or trail_sell
            )
            weak = prob_t < sell_thr or exp_t < WEAK_EXP_THRESHOLD
            weak_streak = weak_streak + 1 if weak else 0
            signal_sell = held >= min_hold and weak_streak >= sell_streak_need
            action = 2 if (hard_sell or signal_sell) else 1
        else:
            weak_streak = 0
            peak = 0.0
            seg_dir = int(seg_dirs[t])
            ok = prob_t >= threshold
            if ok and exp_gate and exp_t <= exp_min:
                ok = False
            if ok and momentum_only and seg_dir <= 0:
                ok = False
            if ok and int(seg_days_arr[t]) < min_seg_days:
                ok = False
            if ok:
                action = 0
                bought = True
                entry_index = t
                peak = close_t
            elif elapsed >= PASS_AFTER_BARS:
                action = 3
            else:
                action = 1

        # env.step(action)
        price = close_t
        sold = False
        passed = False
        if action == 0 and not holding:
            entry_price = price * (1.0 + SLIPPAGE)
            units = cash / entry_price
            cash = 0.0
            holding = True
            held = 0
        elif action == 2 and holding:
            cash = units * price * (1.0 - SLIPPAGE)
            units = 0.0
            holding = False
            sold = True
        elif action == 3 and not holding:
            passed = True
        equity = units * price * (1.0 - SLIPPAGE) if holding else cash
        elapsed += 1
        if holding or sold:
            held += 1
        window_done = elapsed >= EPISODE_BARS
        done = passed or sold or window_done
        if window_done and holding and not sold:
            cash = units * price * (1.0 - SLIPPAGE)
            units = 0.0
            holding = False
            equity = cash
            sold = True
        if record_path and bought:
            trade_path.append(
                {
                    "day": series.day_strings[t],
                    "elapsed_days": int(held),
                    "unrealized_return": float(equity - 1.0),
                }
            )
        steps += 1
        if done:
            result = {
                "steps": steps,
                "bought": bought,
                "equity": float(equity),
                "end_index": min(t, len(closes) - 1),
            }
            if record_path and bought and entry_index is not None:
                result["trade"] = {
                    "symbol": series.symbol,
                    "entry_day": series.day_strings[entry_index],
                    "exit_day": series.day_strings[min(t, len(closes) - 1)],
                    "holding_days": int(held),
                    "net_return": float(equity - 1.0),
                    "path": trade_path,
                }
            return result
        t += 1

    result = {
        "steps": steps,
        "bought": bought,
        "equity": float(equity),
        "end_index": min(t, len(closes) - 1),
    }
    if record_path and bought and entry_index is not None:
        result["trade"] = {
            "symbol": series.symbol,
            "entry_day": series.day_strings[entry_index],
            "exit_day": series.day_strings[min(t, len(closes) - 1)],
            "holding_days": int(held),
            "net_return": float(equity - 1.0),
            "path": trade_path,
        }
    return result


def collect_chronological_trades(
    series_list: Sequence[PolicySeries],
    *,
    cfg: Mapping[str, Any],
    threshold: float,
) -> list[dict[str, Any]]:
    """고정 정책을 종목별 과거 데이터에 순차 적용해 완료 거래를 만든다."""
    return [
        trade
        for series in series_list
        for trade in iter_chronological_trades(series, cfg=cfg, threshold=threshold)
    ]


def iter_chronological_trades(
    series: PolicySeries,
    *,
    cfg: Mapping[str, Any],
    threshold: float,
) -> Iterator[dict[str, Any]]:
    """한 종목의 고정 정책 거래를 시간순으로 생성해 메모리에 쌓지 않는다."""
    index = CONTEXT_BARS
    last_start = len(series.closes) - EPISODE_BARS - 1
    while index < last_start:
        if series.bad[index : index + EPISODE_BARS].any():
            index += 1
            continue
        episode = _play_episode(
            series,
            index,
            cfg=cfg,
            threshold=threshold,
            record_path=True,
        )
        trade = episode.get("trade")
        if isinstance(trade, dict):
            yield trade
        index = max(index + 1, int(episode["end_index"]) + 1)


def _pick_episode(
    series_list: Sequence[PolicySeries],
    ranges: Sequence[tuple[int, int]],
    rng: np.random.Generator,
) -> tuple[PolicySeries, int]:
    n_series = len(series_list)
    for _ in range(200):
        idx = int(rng.integers(0, n_series))
        series = series_list[idx]
        lo, hi = ranges[idx]
        if hi <= lo:
            continue
        start = int(rng.integers(lo, hi))
        if series.bad[start : start + EPISODE_BARS].any():
            continue
        return series, start
    raise EvaluationError("유효한 에피소드를 찾지 못했습니다")


def simulate_seed(
    series_list: Sequence[PolicySeries],
    *,
    cfg: Mapping[str, Any],
    threshold: float,
    seed: int,
    spy: Mapping[str, float] | None = None,
    eval_start_day: int | None = None,
    target_days: int = DEFAULT_TARGET_DAYS,
    max_guard: int = DEFAULT_MAX_GUARD,
    base_rng: int = DEFAULT_BASE_RNG,
    seed_offset: int = 0,
) -> dict[str, Any]:
    if not series_list:
        raise EvaluationError("시뮬레이션할 시리즈가 없습니다")
    rng = np.random.default_rng(base_rng + seed_offset + seed)
    ranges = [_valid_range(series, eval_start_day) for series in series_list]
    # analyzer `RoundEnv.__init__`이 생성 직후 reset()을 한 번 호출하므로 동일하게
    # 첫 에피소드 선택 난수를 소비한다 (이후 루프의 reset과 같은 시퀀스 유지).
    _pick_episode(series_list, ranges, rng)
    capital = 1.0
    days = 0
    trades = 0
    wins = 0
    first_date: str | None = None
    last_date: str | None = None
    guard = 0

    while days < target_days and guard < max_guard:
        guard += 1
        series, start = _pick_episode(series_list, ranges, rng)
        if first_date is None:
            first_date = series.day_strings[start]
        played = _play_episode(series, start, cfg=cfg, threshold=threshold)
        capital *= float(played["equity"])
        days += int(played["steps"])
        last_date = series.day_strings[int(played["end_index"])]
        if played["bought"]:
            trades += 1
            if float(played["equity"]) > 1.0:
                wins += 1

    spy_growth = 1.0
    if spy and first_date in spy and last_date in spy and spy[first_date] > 0:
        spy_growth = float(spy[last_date]) / float(spy[first_date])
    alpha_pct = (capital / spy_growth - 1.0) * 100.0
    final_capital_x = round(capital, 4)
    alpha_rounded = round(alpha_pct, 2)
    return {
        "seed": int(seed),
        "final_capital_x": final_capital_x,
        "alpha_pct_vs_spy_span": alpha_rounded,
        "trades": int(trades),
        "win_rate": round(wins / trades, 3) if trades else 0.0,
        "days": int(days),
        "first_date": first_date,
        "last_date": last_date,
        "spy_growth": spy_growth,
    }


def simulate_challenge(
    series_list: Sequence[PolicySeries],
    *,
    cfg: Mapping[str, Any],
    threshold: float,
    seeds: int,
    spy: Mapping[str, float] | None = None,
    eval_start: str | None = None,
    target_days: int = DEFAULT_TARGET_DAYS,
    max_guard: int = DEFAULT_MAX_GUARD,
    base_rng: int = DEFAULT_BASE_RNG,
    seed_offset: int = 0,
) -> dict[str, Any]:
    if seeds < 1:
        raise EvaluationError("seeds는 1 이상이어야 합니다")
    eval_start_day = (
        int(np.datetime64(eval_start, "D").astype(np.int64)) if eval_start else None
    )
    seed_results = [
        simulate_seed(
            series_list,
            cfg=cfg,
            threshold=threshold,
            seed=seed,
            spy=spy,
            eval_start_day=eval_start_day,
            target_days=target_days,
            max_guard=max_guard,
            base_rng=base_rng,
            seed_offset=seed_offset,
        )
        for seed in range(seeds)
    ]
    finals = np.asarray([r["final_capital_x"] for r in seed_results], dtype=float)
    alphas = np.asarray([r["alpha_pct_vs_spy_span"] for r in seed_results], dtype=float)
    trades = np.asarray([r["trades"] for r in seed_results], dtype=float)
    win_rates = np.asarray([r["win_rate"] for r in seed_results], dtype=float)
    return {
        "seeds_n": int(seeds),
        "mean_final_capital_x": _safe_round(float(finals.mean()), 4),
        "median_final_capital_x": _safe_round(float(np.median(finals)), 4),
        "mean_alpha_pct": _safe_round(float(alphas.mean()), 2),
        "median_alpha_pct": _safe_round(float(np.median(alphas)), 2),
        "alpha_win_rate": _safe_round(float(np.mean(alphas > 0)), 3),
        "mean_trades": _safe_round(float(trades.mean()), 1),
        "mean_trade_win_rate": _safe_round(float(win_rates.mean()), 4),
        "seed_results": seed_results,
    }


def _safe_round(value: float, digits: int) -> float:
    if not math.isfinite(value):
        return float("nan")
    return float(round(value, digits))
