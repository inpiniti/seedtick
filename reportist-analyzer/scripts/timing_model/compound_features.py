"""복리·트레일링 전용 피처 및 타깃 빌더 (compound_lgbm).

설계 원칙:
1. 인과성(Zero Leakage): 모든 피처는 시점 t 이하의 OHLCV만으로 계산한다.
2. 라이브 일치(240봉 컨텍스트 패리티): 최대 룩백은 120봉(EWM14 포함 200봉 내 수렴)으로
   제한해 timing-drill 라이브(CONTEXT_BARS=240)와 오프라인 학습 값이 일치한다.
3. 통화·가격 스케일 불변: 주가 절대 단위를 쓰지 않고 비율·수익률·변동성만 사용한다.
4. 게임 규칙 직결 타깃: 진입(+0.5% 슬리피지) 후 손절(-8%) / 트레일링(-10%, 익절 상한 없음)
   / 최대 보유(119봉)로 청산했을 때 계좌에 찍히는 실현 복리 로그수익률(%)과 순승률(net > 0).
5. 경계 엠바고용 `horizon_end_date`를 함께 반환해 학습/검증 경계 누수를 원천 차단한다.
"""

from __future__ import annotations

import numpy as np
import pandas as pd
from numpy.lib.stride_tricks import sliding_window_view

RATIO_WINDOWS = (5, 20, 60, 120)
MAX_LOOKBACK = 120
MIN_BARS_FOR_INFERENCE = 125  # 120봉 + 1일 수익률 여유
DEFAULT_MAX_HOLD = 119  # REPLAY_BARS=120에서 decision_idx+1 진입 시 남은 최대 봉 수
DEFAULT_SLIPPAGE = 0.005  # 매수 +0.5%, 매도 -0.5%
DEFAULT_STOP_LOSS = 0.08  # -8% 하드 손절
DEFAULT_TRAIL_STOP = 0.10  # 고점 대비 -10% 트레일링 스탑
DEFAULT_MAX_ABS_DAILY_RET = 1.0  # |일간 수익률| > 100% Yahoo 이상봉 제외
DEFAULT_MAX_HORIZON_CALENDAR_DAYS = 240  # 119거래일이 240달력일(거래정지) 넘으면 제외

RATIO_20_COLUMNS: list[str] = [
    f"w{w}_{k}"
    for w in RATIO_WINDOWS
    for k in ("start", "cur", "min", "max_time", "min_time")
]

CORE_28_COLUMNS: list[str] = [
    # 수익률 & 이평선 정배열 (10)
    "ret_1d",
    "ret_5d",
    "ret_20d",
    "ret_60d",
    "ret_120d",
    "ma20_gap",
    "ma60_gap",
    "ma120_gap",
    "ma20_over_60",
    "ma60_over_120",
    # 변동성 · 하방 리스크 · 추세 품질 (10)
    "vol_5d",
    "vol_20d",
    "vol_60d",
    "down_vol_20d",
    "down_vol_60d",
    "mdd_60d",
    "mdd_120d",
    "pos_days_20d",
    "pos_days_60d",
    "trend_eff_60d",
    # 모멘텀 · 장중 봉 · 유동성 · 파동 (8)
    "rsi14",
    "natr_14",
    "close_loc_5d",
    "gap_abs_20d",
    "log_volume_20d",
    "volume_ratio_20",
    "zero_vol_rate_60d",
    "signed_run_days",
]

FEATURE_COLUMNS: list[str] = [*RATIO_20_COLUMNS, *CORE_28_COLUMNS]

FEATURE_SETS: dict[str, list[str]] = {
    "ratio20": RATIO_20_COLUMNS,
    "core28": CORE_28_COLUMNS,
    "unified48": FEATURE_COLUMNS,
}


def _rsi_windowed(close: np.ndarray, period: int = 14) -> np.ndarray:
    """인과적 Wilder RSI (0~100). 240봉 컨텍스트에서 1e-6 내 수렴."""
    n = len(close)
    out = np.full(n, np.nan, dtype=np.float64)
    if n <= period:
        return out
    delta = np.diff(close, prepend=close[0])
    gain = np.where(delta > 0.0, delta, 0.0)
    loss = np.where(delta < 0.0, -delta, 0.0)
    # 유한 SMA 초기값 대신 고정 지수평활(alpha=1/period) — 120봉 뒤 초기값 영향 < 1e-4
    avg_g = pd.Series(gain).ewm(alpha=1.0 / period, adjust=False, min_periods=period).mean().to_numpy()
    avg_l = pd.Series(loss).ewm(alpha=1.0 / period, adjust=False, min_periods=period).mean().to_numpy()
    rs = np.divide(avg_g, avg_l, out=np.full_like(avg_g, np.nan), where=avg_l > 0.0)
    rsi = 100.0 - 100.0 / (1.0 + rs)
    rsi = np.where((avg_l == 0.0) & (avg_g > 0.0), 100.0, rsi)
    rsi = np.where((avg_l == 0.0) & (avg_g == 0.0), 50.0, rsi)
    rsi[:period] = np.nan
    return rsi


def _signed_run_days(daily_ret: np.ndarray) -> np.ndarray:
    """부호 포함 연속 상승/하락 일수 (0%일은 직전 부호 유지, [-30, 30] 클리핑)."""
    n = len(daily_ret)
    if n == 0:
        return np.empty(0, dtype=np.float64)
    sign = np.sign(daily_ret).astype(np.int64)
    nz_pos = np.maximum.accumulate(np.where(sign != 0, np.arange(n), 0))
    filled = sign[nz_pos]
    starts = np.zeros(n, dtype=bool)
    starts[1:] = filled[1:] != filled[:-1]
    start_pos = np.maximum.accumulate(np.where(starts, np.arange(n), 0))
    run_len = np.arange(n) - start_pos + 1
    run_len[0] = 0
    return np.clip(run_len * filled, -30, 30).astype(np.float64)


def _rolling_mdd(close: np.ndarray, window: int) -> np.ndarray:
    """각 시점 t에서 최근 window봉 내부의 최대 낙폭(음수 비율, 예: -0.15)."""
    n = len(close)
    out = np.full(n, np.nan, dtype=np.float64)
    if n < window:
        return out
    sw = sliding_window_view(close, window)  # (n - window + 1, window)
    running_max = np.maximum.accumulate(sw, axis=1)
    dd = sw / np.where(running_max > 0.0, running_max, 1.0) - 1.0
    out[window - 1 :] = dd.min(axis=1)
    return out


def _rolling_std(arr: np.ndarray, window: int) -> np.ndarray:
    n = len(arr)
    out = np.full(n, np.nan, dtype=np.float64)
    if n < window:
        return out
    sw = sliding_window_view(arr, window)
    out[window - 1 :] = sw.std(axis=1, ddof=0)
    return out


def _rolling_downside_vol(arr: np.ndarray, window: int) -> np.ndarray:
    """최근 window봉 하방 반표준편차 sqrt(mean(min(r, 0)^2))."""
    n = len(arr)
    out = np.full(n, np.nan, dtype=np.float64)
    if n < window:
        return out
    neg = np.minimum(arr, 0.0)
    sw = sliding_window_view(neg * neg, window)
    out[window - 1 :] = np.sqrt(sw.mean(axis=1))
    return out


def _rolling_mean(arr: np.ndarray, window: int) -> np.ndarray:
    n = len(arr)
    out = np.full(n, np.nan, dtype=np.float64)
    if n < window:
        return out
    cs = np.empty(n + 1, dtype=np.float64)
    cs[0] = 0.0
    np.cumsum(arr, out=cs[1:])
    out[window - 1 :] = (cs[window:] - cs[:-window]) / window
    return out


def _compute_feature_matrix(
    close: np.ndarray,
    open_: np.ndarray,
    high: np.ndarray,
    low: np.ndarray,
    volume: np.ndarray,
    indices: np.ndarray,
) -> dict[str, np.ndarray]:
    """정제된 OHLCV 배열에서 지정 인덱스(indices)의 48개 피처를 계산한다."""
    n = len(close)
    daily_ret = np.zeros(n, dtype=np.float64)
    if n > 1:
        prev = np.where(close[:-1] > 0.0, close[:-1], 1.0)
        daily_ret[1:] = close[1:] / prev - 1.0

    data: dict[str, np.ndarray] = {}

    # 1. 비율 캔들 20피처
    for w in RATIO_WINDOWS:
        sw = sliding_window_view(close, w)[indices - (w - 1)]
        w_max = sw.max(axis=1)
        w_min = sw.min(axis=1)
        denom = np.where(w_max > 0.0, w_max, 1.0)
        data[f"w{w}_start"] = sw[:, 0] / denom * 100.0
        data[f"w{w}_cur"] = sw[:, -1] / denom * 100.0
        data[f"w{w}_min"] = w_min / denom * 100.0
        data[f"w{w}_max_time"] = np.argmax(sw, axis=1) / (w - 1) * 100.0
        data[f"w{w}_min_time"] = np.argmin(sw, axis=1) / (w - 1) * 100.0

    # 2. 기간별 수익률 & 이동평균 정배열
    data["ret_1d"] = daily_ret[indices]
    for w in (5, 20, 60, 120):
        base = close[indices - w]
        data[f"ret_{w}d"] = close[indices] / np.where(base > 0.0, base, 1.0) - 1.0

    ma20 = _rolling_mean(close, 20)
    ma60 = _rolling_mean(close, 60)
    ma120 = _rolling_mean(close, 120)
    data["ma20_gap"] = close[indices] / np.where(ma20[indices] > 0.0, ma20[indices], 1.0) - 1.0
    data["ma60_gap"] = close[indices] / np.where(ma60[indices] > 0.0, ma60[indices], 1.0) - 1.0
    data["ma120_gap"] = close[indices] / np.where(ma120[indices] > 0.0, ma120[indices], 1.0) - 1.0
    data["ma20_over_60"] = ma20[indices] / np.where(ma60[indices] > 0.0, ma60[indices], 1.0) - 1.0
    data["ma60_over_120"] = ma60[indices] / np.where(ma120[indices] > 0.0, ma120[indices], 1.0) - 1.0

    # 3. 변동성 · 하방 리스크 · 추세 일관성
    data["vol_5d"] = _rolling_std(daily_ret, 5)[indices]
    data["vol_20d"] = _rolling_std(daily_ret, 20)[indices]
    data["vol_60d"] = _rolling_std(daily_ret, 60)[indices]
    data["down_vol_20d"] = _rolling_downside_vol(daily_ret, 20)[indices]
    data["down_vol_60d"] = _rolling_downside_vol(daily_ret, 60)[indices]
    data["mdd_60d"] = _rolling_mdd(close, 60)[indices]
    data["mdd_120d"] = _rolling_mdd(close, 120)[indices]

    pos_flag = (daily_ret > 0.0).astype(np.float64)
    data["pos_days_20d"] = _rolling_mean(pos_flag, 20)[indices]
    data["pos_days_60d"] = _rolling_mean(pos_flag, 60)[indices]

    abs_diff = np.zeros(n, dtype=np.float64)
    if n > 1:
        abs_diff[1:] = np.abs(close[1:] - close[:-1])
    path_60 = _rolling_mean(abs_diff, 60) * 60.0
    net_60 = np.abs(close[indices] - close[indices - 60])
    denom_eff = path_60[indices]
    data["trend_eff_60d"] = np.where(denom_eff > 0.0, net_60 / np.where(denom_eff > 0.0, denom_eff, 1.0), 0.0)

    # 4. 모멘텀 · 장중 봉 · 유동성 · 파동
    data["rsi14"] = _rsi_windowed(close, 14)[indices]

    prev_close = np.empty(n, dtype=np.float64)
    prev_close[0] = close[0]
    if n > 1:
        prev_close[1:] = close[:-1]
    tr = np.maximum(
        high - low,
        np.maximum(np.abs(high - prev_close), np.abs(low - prev_close)),
    )
    atr14 = _rolling_mean(tr, 14)
    data["natr_14"] = atr14[indices] / np.where(close[indices] > 0.0, close[indices], 1.0)

    bar_range = high - low
    close_loc = np.where(
        bar_range > 0.0,
        np.clip((close - low) / np.where(bar_range > 0.0, bar_range, 1.0), 0.0, 1.0),
        0.5,
    )
    data["close_loc_5d"] = _rolling_mean(close_loc, 5)[indices]

    gap_abs = np.abs(open_ / np.where(prev_close > 0.0, prev_close, 1.0) - 1.0)
    gap_abs[0] = 0.0
    data["gap_abs_20d"] = _rolling_mean(gap_abs, 20)[indices]

    vol_clean = np.where(np.isfinite(volume) & (volume >= 0.0), volume, 0.0)
    vol_mean_20 = _rolling_mean(vol_clean, 20)
    data["log_volume_20d"] = np.log1p(np.maximum(vol_mean_20[indices], 0.0))
    data["volume_ratio_20"] = np.where(
        vol_mean_20[indices] > 0.0,
        np.clip(vol_clean[indices] / np.where(vol_mean_20[indices] > 0.0, vol_mean_20[indices], 1.0), 0.0, 20.0),
        1.0,
    )
    flat_or_zero = ((vol_clean <= 0.0) | (np.abs(daily_ret) == 0.0)).astype(np.float64)
    data["zero_vol_rate_60d"] = _rolling_mean(flat_or_zero, 60)[indices]

    data["signed_run_days"] = _signed_run_days(daily_ret)[indices]
    return data


def simulate_trailing_targets(
    close: np.ndarray,
    indices: np.ndarray,
    *,
    max_hold: int = DEFAULT_MAX_HOLD,
    stop_loss: float = DEFAULT_STOP_LOSS,
    trail_stop: float = DEFAULT_TRAIL_STOP,
    slippage: float = DEFAULT_SLIPPAGE,
) -> tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray]:
    """지정 진입 시점들에서 손절/트레일링 스탑 실현 타깃을 벡터화 계산한다.

    반환: (net_ret_pct, log_ret_pct, held_bars, exit_indices)
    - 매수 체결: close[t] * (1 + slippage)
    - 매도 체결: close[exit_j] * (1 - slippage)
    - 손절: close[j] / close[t] - 1 <= -stop_loss
    - 트레일링: close[j] / peak_close - 1 <= -trail_stop
    """
    m = len(indices)
    if m == 0:
        empty_f = np.empty(0, dtype=np.float64)
        empty_i = np.empty(0, dtype=np.int64)
        return empty_f, empty_f, empty_i, empty_i

    # future_paths: shape (m, max_hold), j = 1..max_hold
    offsets = np.arange(1, max_hold + 1, dtype=np.int64)[None, :]
    fut = close[indices[:, None] + offsets]  # (m, max_hold)
    entry = close[indices][:, None]  # (m, 1)

    # 누적 고점(진입가 포함)
    cum_peak = np.maximum(entry, np.maximum.accumulate(fut, axis=1))
    hit_sl = (fut / entry - 1.0) <= -stop_loss
    hit_trail = (fut / cum_peak - 1.0) <= -trail_stop
    hit_any = hit_sl | hit_trail

    has_hit = hit_any.any(axis=1)
    first_hit = np.argmax(hit_any, axis=1)  # 0-based -> held = first_hit + 1
    held = np.where(has_hit, first_hit + 1, max_hold).astype(np.int64)
    exit_indices = indices + held

    exit_close = close[exit_indices]
    entry_fill = close[indices] * (1.0 + slippage)
    exit_fill = exit_close * (1.0 - slippage)
    net_ret = exit_fill / entry_fill - 1.0
    net_ret_pct = net_ret * 100.0
    log_ret_pct = np.log(np.maximum(1.0 + net_ret, 0.05)) * 100.0
    return net_ret_pct, log_ret_pct, held, exit_indices


def _extract_aligned_ohlcv(df: pd.DataFrame) -> tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray, np.ndarray, np.ndarray]:
    """수정주가 기준으로 OHLCV를 동일 스케일로 맞춘다."""
    dates_s = pd.to_datetime(df["date"])
    if not dates_s.is_monotonic_increasing:
        order = np.argsort(dates_s.to_numpy(dtype="datetime64[ns]"), kind="mergesort")
        dates = dates_s.to_numpy(dtype="datetime64[ns]")[order]
        work = df.iloc[order]
    else:
        dates = dates_s.to_numpy(dtype="datetime64[ns]")
        work = df

    raw_close = pd.to_numeric(work["close"], errors="coerce").to_numpy(dtype=np.float64, copy=False)
    if "adj_close" in work.columns and work["adj_close"].notna().any():
        close = pd.to_numeric(work["adj_close"], errors="coerce").to_numpy(dtype=np.float64, copy=False)
        scale = np.where(
            np.isfinite(raw_close) & (raw_close > 0.0) & np.isfinite(close) & (close > 0.0),
            close / np.where(raw_close > 0.0, raw_close, 1.0),
            1.0,
        )
    else:
        close = raw_close
        scale = np.ones(len(close), dtype=np.float64)

    def _scaled(col: str) -> np.ndarray:
        if col not in work.columns:
            return close.copy()
        arr = pd.to_numeric(work[col], errors="coerce").to_numpy(dtype=np.float64, copy=False) * scale
        return np.where(np.isfinite(arr) & (arr > 0.0), arr, close)

    open_ = _scaled("open")
    high = np.maximum(_scaled("high"), np.maximum(open_, close))
    low = np.minimum(_scaled("low"), np.minimum(open_, close))
    if "volume" in work.columns:
        volume = pd.to_numeric(work["volume"], errors="coerce").to_numpy(dtype=np.float64, copy=False)
    else:
        volume = np.zeros(len(close), dtype=np.float64)
    return dates, close, open_, high, low, volume


def _empty_frame() -> pd.DataFrame:
    cols = [
        "date",
        "exit_date",
        "horizon_end_date",
        *FEATURE_COLUMNS,
        "trail_net_ret_pct",
        "trail_log_ret_pct",
        "trail_win",
        "trail_held_bars",
    ]
    return pd.DataFrame(columns=cols)


def build_compound_features(
    df: pd.DataFrame,
    *,
    stride: int = 5,
    max_hold: int = DEFAULT_MAX_HOLD,
    stop_loss: float = DEFAULT_STOP_LOSS,
    trail_stop: float = DEFAULT_TRAIL_STOP,
    slippage: float = DEFAULT_SLIPPAGE,
    max_abs_daily_ret: float | None = DEFAULT_MAX_ABS_DAILY_RET,
    max_horizon_calendar_days: int | None = DEFAULT_MAX_HORIZON_CALENDAR_DAYS,
    include_targets: bool = True,
) -> pd.DataFrame:
    """한 종목 일봉에서 48개 복리·트레일링 피처 (+ 실현 타깃) DataFrame을 생성한다."""
    if stride < 1:
        raise ValueError("stride는 1 이상이어야 해요.")
    min_needed = MIN_BARS_FOR_INFERENCE + (max_hold if include_targets else 0)
    if len(df) < min_needed:
        return _empty_frame()

    dates, close, open_, high, low, volume = _extract_aligned_ohlcv(df)
    n = len(close)

    valid_price = np.isfinite(close) & (close > 0.0)
    bad_price_csum = np.empty(n + 1, dtype=np.int64)
    bad_price_csum[0] = 0
    np.cumsum(~valid_price, out=bad_price_csum[1:])

    bad_ret = np.zeros(n, dtype=np.int64)
    if max_abs_daily_ret is not None and n > 1:
        both = valid_price[1:] & valid_price[:-1]
        r = np.zeros(n - 1, dtype=np.float64)
        np.divide(close[1:], close[:-1], out=r, where=both)
        r -= 1.0
        bad_ret[1:] = both & (np.abs(r) > max_abs_daily_ret)
    bad_ret_csum = np.empty(n + 1, dtype=np.int64)
    bad_ret_csum[0] = 0
    np.cumsum(bad_ret, out=bad_ret_csum[1:])

    end_limit = n - max_hold if include_targets else n
    sampled = np.arange(MIN_BARS_FOR_INFERENCE - 1, end_limit, stride, dtype=np.int64)
    if len(sampled) == 0:
        return _empty_frame()

    lo = sampled - (MAX_LOOKBACK)
    hi = sampled + (max_hold if include_targets else 0)
    keep = (bad_price_csum[hi + 1] - bad_price_csum[lo] == 0) & (
        bad_ret_csum[hi + 1] - bad_ret_csum[lo] == 0
    )
    if include_targets and max_horizon_calendar_days is not None:
        max_delta = np.timedelta64(max_horizon_calendar_days, "D")
        keep &= (dates[hi] - dates[sampled]) <= max_delta

    valid_idx = sampled[keep]
    if len(valid_idx) == 0:
        return _empty_frame()

    # 피처 계산 시 결측 가격에 따른 NaN 전파를 막기 위해 안전한 사본에 ffill/bfill 적용
    safe_close = pd.Series(np.where(valid_price, close, np.nan)).ffill().bfill().to_numpy(dtype=np.float64)
    safe_open = np.where(np.isfinite(open_) & (open_ > 0.0), open_, safe_close)
    safe_high = np.maximum(np.where(np.isfinite(high) & (high > 0.0), high, safe_close), np.maximum(safe_open, safe_close))
    safe_low = np.minimum(np.where(np.isfinite(low) & (low > 0.0), low, safe_close), np.minimum(safe_open, safe_close))

    feat = _compute_feature_matrix(safe_close, safe_open, safe_high, safe_low, volume, valid_idx)
    out: dict[str, np.ndarray] = {"date": dates[valid_idx]}
    out.update(feat)

    if include_targets:
        net_pct, log_pct, held, exit_idx = simulate_trailing_targets(
            safe_close,
            valid_idx,
            max_hold=max_hold,
            stop_loss=stop_loss,
            trail_stop=trail_stop,
            slippage=slippage,
        )
        out["exit_date"] = dates[exit_idx]
        out["horizon_end_date"] = dates[valid_idx + max_hold]
        out["trail_net_ret_pct"] = net_pct
        out["trail_log_ret_pct"] = log_pct
        out["trail_win"] = (net_pct > 0.0).astype(np.float32)
        out["trail_held_bars"] = held
    return pd.DataFrame(out)


def latest_compound_features(
    close: np.ndarray | list[float],
    open_: np.ndarray | list[float],
    high: np.ndarray | list[float],
    low: np.ndarray | list[float],
    volume: np.ndarray | list[float],
) -> np.ndarray:
    """라이브 추론용: 마지막 봉 기준 48개 피처를 미래 데이터 없이 계산한다.

    반환 shape: (48,) float64. 125봉 미만이거나 최근 121봉에 무효 가격이 있으면 NaN 배열.
    """
    c = np.asarray(close, dtype=np.float64)
    if len(c) < MIN_BARS_FOR_INFERENCE:
        return np.full(len(FEATURE_COLUMNS), np.nan, dtype=np.float64)
    # 240봉까지만 잘라 써도 EWM14·120봉 윈도우가 오프라인과 동일하게 수렴한다.
    if len(c) > 260:
        c = c[-260:]
        o = np.asarray(open_, dtype=np.float64)[-260:]
        h = np.asarray(high, dtype=np.float64)[-260:]
        lo = np.asarray(low, dtype=np.float64)[-260:]
        v = np.asarray(volume, dtype=np.float64)[-260:]
    else:
        o = np.asarray(open_, dtype=np.float64)
        h = np.asarray(high, dtype=np.float64)
        lo = np.asarray(low, dtype=np.float64)
        v = np.asarray(volume, dtype=np.float64)

    tail_c = c[-(MAX_LOOKBACK + 1) :]
    if not np.isfinite(tail_c).all() or (tail_c <= 0.0).any():
        return np.full(len(FEATURE_COLUMNS), np.nan, dtype=np.float64)

    valid_c = np.isfinite(c) & (c > 0.0)
    safe_c = pd.Series(np.where(valid_c, c, np.nan)).ffill().bfill().to_numpy(dtype=np.float64)
    safe_o = np.where(np.isfinite(o) & (o > 0.0), o, safe_c)
    safe_h = np.maximum(np.where(np.isfinite(h) & (h > 0.0), h, safe_c), np.maximum(safe_o, safe_c))
    safe_l = np.minimum(np.where(np.isfinite(lo) & (lo > 0.0), lo, safe_c), np.minimum(safe_o, safe_c))

    idx = np.array([len(safe_c) - 1], dtype=np.int64)
    feat = _compute_feature_matrix(safe_c, safe_o, safe_h, safe_l, v, idx)
    return np.array([float(feat[col][0]) for col in FEATURE_COLUMNS], dtype=np.float64)
