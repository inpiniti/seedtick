"""타이밍 모델 학습용 피처 빌더.

입력은 한 종목의 일봉 DataFrame(컬럼: date, open, high, low, close, adj_close, volume).
학습/추론 모두 이 빌더를 공유하며, 모든 피처는 시점 t 이하의 데이터만으로 계산한다
(미래 누수 없음). 라벨(미래 수익률)만 t 이후를 참조한다.

구간 피처는 segments.py의 부호 런 정의를 따른다:
현재(진행 중) 구간 + 직전 완료 구간 2개의 기간/누적%/속도/마지막 날 변동폭을 넣는다.
"""
from __future__ import annotations

import numpy as np
import pandas as pd

HORIZONS = (5, 20, 60)
ROUNDTRIP_COST = 0.0105  # 게임 슬리피지 매수 +0.5% / 매도 -0.5% 근사(복리)
# Vol×Liq 레짐 고정 임계값: 일별 수익률 60일 std 3% 초과를 고변동으로 본다 (연환산 약 47%).
VOL_REGIME_THRESHOLD = 0.03


def _rsi(close: np.ndarray, period: int = 14) -> np.ndarray:
    delta = np.diff(close, prepend=close[0])
    gain = np.where(delta > 0, delta, 0.0)
    loss = np.where(delta < 0, -delta, 0.0)
    out = np.full(len(close), np.nan)
    if len(close) <= period:
        return out
    # 인과적 Wilder 평활(ewm adjust=False). centered convolution은 미래를 섞어 누수이므로 금지.
    avg_gain = pd.Series(gain).ewm(alpha=1.0 / period, adjust=False, min_periods=period).mean().to_numpy()
    avg_loss = pd.Series(loss).ewm(alpha=1.0 / period, adjust=False, min_periods=period).mean().to_numpy()
    rs = np.divide(avg_gain, avg_loss, out=np.full_like(avg_gain, np.nan), where=avg_loss > 0)
    rsi = 100.0 - 100.0 / (1.0 + rs)
    rsi = np.where((avg_loss == 0) & (avg_gain > 0), 100.0, rsi)
    rsi[:period] = np.nan
    return rsi


def _fft_band_features(returns: np.ndarray, window: int) -> dict[str, np.ndarray]:
    """인과적 rFFT 대역 에너지 분해 (MedalHFT): t에서 끝나는 trailing 윈도우만 쓴다.

    윈도우 평균을 제거하고 DC(0번 빈)를 제외한 뒤 에너지를 저/중/고 3등분 대역으로 나눈다.
    반환 shares는 합이 1, snr은 저주파/고주파 에너지 비. 윈도우가 부족한 앞부분은 NaN.
    """
    n = len(returns)
    out = {k: np.full(n, np.nan) for k in ("low", "mid", "high", "snr")}
    if n < window or window < 4:
        return out
    windows = np.lib.stride_tricks.sliding_window_view(returns, window)
    spec = np.fft.rfft(windows - windows.mean(axis=1, keepdims=True), axis=1)
    energy = (spec.real ** 2 + spec.imag ** 2)[:, 1:]  # DC 제외
    total = energy.sum(axis=1)
    bounds = np.linspace(0, energy.shape[1], 4).round().astype(int)
    shares = []
    for lo, hi in zip(bounds[:-1], bounds[1:], strict=True):
        band = energy[:, lo:hi].sum(axis=1) if hi > lo else np.zeros(len(energy))
        shares.append(np.where(total > 0, band / np.where(total == 0, 1.0, total), np.nan))
    low_e = energy[:, bounds[0] : bounds[1]].sum(axis=1) if bounds[1] > bounds[0] else np.zeros(len(energy))
    high_e = energy[:, bounds[2] : bounds[3]].sum(axis=1) if bounds[3] > bounds[2] else np.zeros(len(energy))
    rows = np.arange(window - 1, n)
    for key, share in zip(("low", "mid", "high"), shares, strict=True):
        out[key][rows] = share
    out["snr"][rows] = np.where(total > 0, low_e / (high_e + 1e-12), np.nan)
    return out


def _segment_arrays(close: np.ndarray, daily_ret: np.ndarray) -> dict[str, np.ndarray]:
    """바(bar)별 현재/직전 구간 피처 배열을 벡터화해 계산한다.

    daily_ret[i]는 i번째 봉 수익률(close[i]/close[i-1]-1), daily_ret[0]=0.
    구간 id는 부호가 실제로 바뀐 지점에서만 증가한다(0%일은 직전 부호 유지).
    """
    n = len(close)
    sign = np.sign(daily_ret).astype(int)
    # 0%일 구간에 직전 부호를 전파(벡터화)
    last_nonzero_pos = np.maximum.accumulate(np.where(sign != 0, np.arange(n), 0))
    filled = sign[last_nonzero_pos]
    # 구간 시작 봉에서만 id 증가
    starts_new = np.zeros(n, dtype=bool)
    starts_new[1:] = filled[1:] != filled[:-1]
    seg_id = np.cumsum(starts_new)
    # 구간 시작 수익률 인덱스: 각 구간의 첫 봉 인덱스
    seg_start_idx = np.zeros(n, dtype=int)
    # cummax 역추적: 구간 시작 위치를 전파
    start_pos = np.where(starts_new, np.arange(n), 0)
    seg_start_idx = np.maximum.accumulate(start_pos)
    seg_start_idx[seg_id == 0] = 1 if n > 1 else 0  # 첫 구간은 봉 1부터 수익률 시작

    # 구간별 총 일수/총 누적%/속도 (직전 구간은 완료 시점에 확정되므로 인과적)
    n_seg = int(seg_id.max()) + 1 if n else 0
    seg_days_total = np.zeros(n_seg, dtype=float)
    seg_cum_total = np.zeros(n_seg, dtype=float)
    seg_last_day = np.zeros(n_seg, dtype=float)
    seg_max_abs = np.zeros(n_seg, dtype=float)
    if n_seg:
        _, first_idx = np.unique(seg_id, return_index=True)
        ends = np.append(first_idx[1:], n)
        for sid in range(n_seg):
            lo = max(int(first_idx[sid]), 1)
            hi = int(ends[sid])
            if hi <= lo:
                continue
            seg_days_total[sid] = hi - lo
            base = close[lo - 1]
            seg_cum_total[sid] = (close[hi - 1] / base - 1.0) * 100.0 if base > 0 else 0.0
            seg_last_day[sid] = daily_ret[hi - 1] * 100.0
            seg_max_abs[sid] = np.max(np.abs(daily_ret[lo:hi])) * 100.0
    seg_speed_total = np.where(
        seg_days_total > 0,
        ((np.clip(1.0 + seg_cum_total / 100.0, 1e-9, None)) ** (1.0 / np.maximum(seg_days_total, 1)) - 1.0) * 100.0,
        0.0,
    )

    # 현재 구간 진행 중 누적: 구간 시작 전 종가 대비
    days_so_far = np.arange(n) - seg_start_idx + 1
    days_so_far = np.clip(days_so_far, 0, None).astype(float)
    base_close = close[np.maximum(seg_start_idx - 1, 0)]
    cum_so_far = np.where(base_close > 0, (close / np.where(base_close == 0, 1, base_close) - 1.0) * 100.0, 0.0)
    speed_so_far = np.where(
        days_so_far > 0,
        ((np.clip(1.0 + cum_so_far / 100.0, 1e-9, None)) ** (1.0 / np.maximum(days_so_far, 1)) - 1.0) * 100.0,
        0.0,
    )

    # 현재 구간 내 최대 단일일 변동은 t까지의 누적 최대만 쓴다(구간 전체 최대는 미래 누수).
    running_max_abs = np.zeros(n, dtype=float)
    if n_seg:
        _, first_idx2 = np.unique(seg_id, return_index=True)
        ends2 = np.append(first_idx2[1:], n)
        for sid in range(n_seg):
            lo = max(int(first_idx2[sid]), 1)
            hi = int(ends2[sid])
            if hi <= lo:
                continue
            running_max_abs[lo:hi] = np.maximum.accumulate(np.abs(daily_ret[lo:hi])) * 100.0

    def prev(arr: np.ndarray, shift: int) -> np.ndarray:
        idx = np.clip(seg_id - shift, 0, n_seg - 1) if n_seg else seg_id
        out = arr[idx] if n_seg else np.zeros(n)
        return np.where(seg_id - shift >= 0, out, np.nan)

    return {
        "seg_direction": filled.astype(float),
        "seg_days": days_so_far,
        "seg_cum_pct": cum_so_far,
        "seg_speed_pct": speed_so_far,
        "seg_last_day_pct": daily_ret * 100.0,
        "seg_max_abs_pct": running_max_abs,
        "prev_seg_days": prev(seg_days_total, 1),
        "prev_seg_cum_pct": prev(seg_cum_total, 1),
        "prev_seg_speed_pct": prev(seg_speed_total, 1),
        "prev_seg_last_day_pct": prev(seg_last_day, 1),
        "prev2_seg_days": prev(seg_days_total, 2),
        "prev2_seg_cum_pct": prev(seg_cum_total, 2),
        "prev2_seg_speed_pct": prev(seg_speed_total, 2),
    }


def build_features(df: pd.DataFrame, benchmark: pd.DataFrame | None = None) -> pd.DataFrame:
    """한 종목 일봉에서 피처+라벨 DataFrame을 만든다.

    adj_close가 있으면 그것을 종가로 쓴다(액면분할/배당 조정). 없으면 close.
    benchmark는 {date, close} DataFrame(SPY 등). 있으면 시장 대비 상대강도 피처를 넣고,
    없으면 해당 피처는 NaN이 된다 (LightGBM이 NaN을 처리한다).
    """
    work = df.copy()
    work["date"] = pd.to_datetime(work["date"])
    work = work.sort_values("date").reset_index(drop=True)
    price_col = "adj_close" if "adj_close" in work.columns and work["adj_close"].notna().any() else "close"
    close = work[price_col].astype(float).to_numpy()
    close = np.where(np.isnan(close) | (close <= 0), np.nan, close)
    valid = ~np.isnan(close)
    # 결측 종가를 직전 값으로 메우되 앞쪽 결측은 버턴 뒤에 붙인다.
    if not valid.any():
        return pd.DataFrame()
    first_valid = int(np.argmax(valid))
    work = work.iloc[first_valid:].reset_index(drop=True)
    close = work[price_col].astype(float).to_numpy()
    # 메우기 전 원본 유효 여부 (missing_rate_60 / n_obs_250 피처용; 메운 뒤에는 결측이 사라져 버린다).
    raw_valid = (~np.isnan(close)) & (close > 0)
    close = pd.Series(close).ffill().bfill().to_numpy()

    n = len(close)
    daily_ret = np.zeros(n)
    if n > 1:
        daily_ret[1:] = close[1:] / close[:-1] - 1.0

    s = pd.Series(close)
    out: dict[str, np.ndarray] = {
        "date": work["date"].to_numpy(),
        "close": close,
        "ret_1d": daily_ret,
    }
    for w in (5, 20, 60, 120):
        out[f"ret_{w}d"] = s.pct_change(w).to_numpy()
        ma = s.rolling(w).mean().to_numpy()
        out[f"ma{w}_gap"] = np.where(ma > 0, close / np.where(ma == 0, 1, ma) - 1.0, np.nan)
    for w in (5, 20, 60):
        out[f"vol_{w}d"] = pd.Series(daily_ret).rolling(w).std().to_numpy()
    # --- Phase 1 (TickSSM/MedalHFT): 스케일 불변 정규화 + 로그 변동성 + 명시적 결측 피처 ---
    for w in (5, 20, 60):
        out[f"log_vol_{w}d"] = np.log1p(out[f"vol_{w}d"] * 100.0)
    vol60 = out["vol_60d"]
    out["ret_1d_asinh_norm"] = np.where(
        (vol60 > 0) & ~np.isnan(vol60),
        np.arcsinh(daily_ret / np.where(vol60 == 0, 1.0, vol60)),
        np.nan,
    )
    valid_f = raw_valid.astype(float)
    out["missing_rate_60"] = pd.Series(1.0 - valid_f).rolling(60, min_periods=1).mean().to_numpy()
    out["n_obs_250"] = pd.Series(valid_f).rolling(250, min_periods=1).sum().to_numpy()
    roll_max_250 = s.rolling(250, min_periods=120).max().to_numpy()
    roll_min_250 = s.rolling(250, min_periods=120).min().to_numpy()
    out["dist_52w_high"] = np.where(roll_max_250 > 0, close / roll_max_250 - 1.0, np.nan)
    out["dist_52w_low"] = np.where(roll_min_250 > 0, close / roll_min_250 - 1.0, np.nan)
    out["rsi14"] = _rsi(close) / 100.0
    if "volume" in work.columns:
        vol = pd.to_numeric(work["volume"], errors="coerce").to_numpy(dtype=float)
        vol_mean = pd.Series(vol).rolling(20).mean().to_numpy()
        out["volume_ratio_20"] = np.where(vol_mean > 0, vol / np.where(vol_mean == 0, 1, vol_mean), np.nan)
        out["log_volume"] = np.log1p(np.where(np.isnan(vol), 0.0, np.maximum(vol, 0.0)))
    else:
        out["volume_ratio_20"] = np.nan
        out["log_volume"] = np.nan

    # --- v2 지표: 인간이 차트에서 보는 위치/밴드/모멘텀 ---
    sma20 = s.rolling(20).mean()
    std20 = s.rolling(20).std()
    out["bb_pos"] = np.where(std20.to_numpy() > 0, (close - (sma20.to_numpy() - 2 * std20.to_numpy())) / (4 * std20.to_numpy()), np.nan)
    out["bb_width"] = np.where(sma20.to_numpy() > 0, 4 * std20.to_numpy() / sma20.to_numpy(), np.nan)
    ema12 = s.ewm(span=12, adjust=False).mean()
    ema26 = s.ewm(span=26, adjust=False).mean()
    macd = ema12 - ema26
    out["macd_hist_pct"] = (macd - macd.ewm(span=9, adjust=False).mean()).to_numpy() / np.where(close == 0, 1.0, close)
    # 고저폭 기반 지표가 가능하면 사용하고, 종가만 있으면 NaN으로 둔다.
    def _col(name):
        if name in work.columns:
            return pd.to_numeric(work[name], errors="coerce").ffill().bfill().to_numpy(dtype=float)
        price = work[price_col].astype(float)
        return price.ffill().bfill().to_numpy(dtype=float)

    high = _col("high")
    low = _col("low")
    open_ = _col("open")
    prev_close = np.concatenate([[close[0]], close[:-1]])
    out["gap_pct"] = open_ / np.where(prev_close == 0, 1.0, prev_close) - 1.0
    out["close_loc"] = np.where(high > low, (close - low) / np.where(high == low, 1.0, high - low), 0.5)
    low14 = pd.Series(low).rolling(14).min().to_numpy()
    high14 = pd.Series(high).rolling(14).max().to_numpy()
    out["stoch_k14"] = np.where(high14 > low14, (close - low14) / np.where(high14 == low14, 1.0, high14 - low14), np.nan)
    true_range = np.maximum(high - low, np.maximum(np.abs(high - prev_close), np.abs(low - prev_close)))
    atr14 = pd.Series(true_range).rolling(14).mean().to_numpy()
    out["natr_pct"] = np.where(close > 0, atr14 / close, np.nan)
    range52 = roll_max_250 - roll_min_250
    out["range52_pos"] = np.where(range52 > 0, (close - roll_min_250) / np.where(range52 == 0, 1.0, range52), np.nan)
    if "volume" in work.columns:
        vol_s = pd.Series(pd.to_numeric(work["volume"], errors="coerce").to_numpy(dtype=float))
        out["vol_z20"] = ((vol_s - vol_s.rolling(20).mean()) / vol_s.rolling(20).std().replace(0, np.nan)).to_numpy()
    else:
        out["vol_z20"] = np.nan

    # 시장 대비 상대강도 (benchmark가 있을 때만)
    if benchmark is not None and len(benchmark):
        bench = benchmark.copy()
        bench["date"] = pd.to_datetime(bench["date"])
        bench = bench.sort_values("date")
        bclose = bench["close"].astype(float)
        bench_ret20 = bclose.pct_change(20)
        bench_ret60 = bclose.pct_change(60)
        bench_ma120_gap = bclose / bclose.rolling(120).mean() - 1.0
        bench_map = {
            "rs_20d": bench_ret20.to_numpy(),
            "rs_60d": bench_ret60.to_numpy(),
            "mkt_ma120_gap": bench_ma120_gap.to_numpy(),
        }
        bdates = bench["date"].to_numpy()
        pos = np.searchsorted(bdates, work["date"].to_numpy(), side="right") - 1
        pos = np.clip(pos, 0, len(bdates) - 1)
        out["rs_20d"] = out["ret_20d"] - bench_map["rs_20d"][pos]
        out["rs_60d"] = out["ret_60d"] - bench_map["rs_60d"][pos]
        out["mkt_ma120_gap"] = bench_map["mkt_ma120_gap"][pos]
    else:
        out["rs_20d"] = np.nan
        out["rs_60d"] = np.nan
        out["mkt_ma120_gap"] = np.nan

    out.update(_segment_arrays(close, daily_ret))

    # 속도 가속도: 현재 구간 속도 - 직전 구간 속도
    out["seg_speed_accel"] = out["seg_speed_pct"] - np.nan_to_num(out["prev_seg_speed_pct"])
    # 부호 런 길이(방향 포함): 상승은 +, 하락은 -
    out["signed_run_days"] = out["seg_days"] * out["seg_direction"]

    # --- Phase 1: 인과적 멀티스케일 rFFT 대역 피처 (16/32/64일 로그수익률 근사=일별수익률) ---
    for w in (16, 32, 64):
        bands = _fft_band_features(daily_ret, w)
        out[f"fft{w}_low_share"] = bands["low"]
        out[f"fft{w}_mid_share"] = bands["mid"]
        out[f"fft{w}_high_share"] = bands["high"]
        out[f"fft{w}_snr"] = bands["snr"]

    # --- Phase 1: 전역 Vol×Liq 레짐 (고/저 변동성 × 고/저 유동성, 0~3) ---
    vol_high = np.where(
        np.isnan(out["vol_60d"]), np.nan, (out["vol_60d"] > VOL_REGIME_THRESHOLD).astype(float)
    )
    if "volume" in work.columns:
        vol_series = pd.Series(pd.to_numeric(work["volume"], errors="coerce").to_numpy(dtype=float))
        vol_mean_20 = vol_series.rolling(20).mean().to_numpy()
        vol_med_250 = vol_series.rolling(250, min_periods=60).median().to_numpy()
        liq_high = np.where(
            vol_med_250 > 0,
            (vol_mean_20 >= vol_med_250).astype(float),
            np.nan,
        )
    else:
        liq_high = np.full(n, np.nan)
    out["regime_vol_liq"] = 2.0 * vol_high + liq_high

    for h in HORIZONS:
        fut = np.full(n, np.nan)
        if n > h:
            fut[:-h] = close[h:] / close[:-h] - 1.0
        out[f"fut_ret_{h}d"] = fut
    # 게임 왕복 슬리피지를 반영한 20일 순수익률
    gross20 = out["fut_ret_20d"]
    out["fut_ret_20d_net"] = (1.0 + gross20) * (1.0 - ROUNDTRIP_COST) - 1.0
    label = (out["fut_ret_20d_net"] > 0).astype(float)
    out["label_profit_20d"] = np.where(np.isnan(gross20), np.nan, label)
    gross60 = out["fut_ret_60d"]
    out["fut_ret_60d_net"] = (1.0 + gross60) * (1.0 - ROUNDTRIP_COST) - 1.0
    out["label_profit_60d"] = np.where(
        np.isnan(gross60), np.nan, (out["fut_ret_60d_net"] > 0).astype(float)
    )

    result = pd.DataFrame(out)
    result["symbol"] = work["symbol"].iloc[0] if "symbol" in work.columns and len(work) else None
    if "market" in work.columns:
        result["market"] = work["market"].iloc[0]
    return result


FEATURE_COLUMNS = [
    "ret_1d", "ret_5d", "ret_20d", "ret_60d", "ret_120d",
    "ma5_gap", "ma20_gap", "ma60_gap", "ma120_gap",
    "vol_20d", "vol_60d", "dist_52w_high", "dist_52w_low", "rsi14",
    "volume_ratio_20", "log_volume",
    "seg_direction", "seg_days", "seg_cum_pct", "seg_speed_pct",
    "seg_last_day_pct", "seg_max_abs_pct",
    "prev_seg_days", "prev_seg_cum_pct", "prev_seg_speed_pct", "prev_seg_last_day_pct",
    "prev2_seg_days", "prev2_seg_cum_pct", "prev2_seg_speed_pct",
    "seg_speed_accel", "signed_run_days",
    # v2 지표
    "bb_pos", "bb_width", "macd_hist_pct", "stoch_k14", "natr_pct",
    "range52_pos", "vol_z20", "gap_pct", "close_loc",
    "rs_20d", "rs_60d", "mkt_ma120_gap",
    # Phase 1: 스케일 불변/로그변동성/명시적 결측 (TickSSM·QuantModelBench)
    "vol_5d", "log_vol_5d", "log_vol_20d", "log_vol_60d", "ret_1d_asinh_norm",
    "missing_rate_60", "n_obs_250",
    # Phase 1: 인과적 rFFT 대역 에너지 (MedalHFT)
    "fft16_low_share", "fft16_mid_share", "fft16_high_share", "fft16_snr",
    "fft32_low_share", "fft32_mid_share", "fft32_high_share", "fft32_snr",
    "fft64_low_share", "fft64_mid_share", "fft64_high_share", "fft64_snr",
    # Phase 1: Vol×Liq 레짐 라벨
    "regime_vol_liq",
]
