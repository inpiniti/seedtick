"""비율 캔들 피처 빌더: 구간(5/20/60/120일) 가격·시간을 비율(%)로 정규화해요.

구간마다 다섯 가지 값을 뽑아요 (총 20개):
- start:    구간 시작가 / 구간 최대가 * 100
- cur:      현재가(종가) / 구간 최대가 * 100   (시간축으로는 항상 끝점 100%)
- min:      구간 최소가 / 구간 최대가 * 100
- max_time: 구간 최대가가 찍힌 시점 (구간 시작 0% ~ 현재 100%)
- min_time: 구간 최소가가 찍힌 시점 (구간 시작 0% ~ 현재 100%)

최대가 비율은 항상 100%라 넣지 않아요.
여기에 120일 고점 대비 5/20/60일 고가 수준 3개를 더한 23개 피처셋도 함께 제공해요:
- w5_max_rel120:  최근 5일 고가 / 120일 고가 * 100
- w20_max_rel120: 최근 20일 고가 / 120일 고가 * 100
- w60_max_rel120: 최근 60일 고가 / 120일 고가 * 100

비교(Ablation)용 피처셋 3종:
- FEATURE_COLUMNS_12: 가격 비율 12개 (start, cur, min × 4구간)
- FEATURE_COLUMNS_20: 가격 비율 12개 + 시간 비율 8개 (max_time, min_time × 4구간)
- FEATURE_COLUMNS_23: 20개 + 120일 고점 대비 고가 수준 3개

라벨은 5거래일 뒤 수익률(%)이고, 피처는 시점 t 이하 수정주가(adj_close 우선)만으로 계산해요.
Yahoo 일봉 이상봉(|일간 수익률| > 100%)이 입력·타깃 구간에 포함된 행은 제외하고,
경계 누수 차단을 위해 5거래일 뒤 실제 날짜(target_date)도 함께 반환해요.
종목·국가·시기·거시 정보는 피처에 넣지 않아요.
"""

from __future__ import annotations

import numpy as np
import pandas as pd
from numpy.lib.stride_tricks import sliding_window_view

WINDOWS = (5, 20, 60, 120)
MAX_WINDOW = max(WINDOWS)
HORIZON_DAYS = 5
DEFAULT_MAX_ABS_DAILY_RET = 1.0  # |일간 수익률| > 100% 이상봉 제외 (dissect.py 동일 기준)
DEFAULT_MAX_HORIZON_CALENDAR_DAYS = 21  # 거래정지 등으로 5봉이 3주 넘게 벌어진 행 제외

FEATURE_COLUMNS_12 = [
    f"w{window}_{kind}"
    for window in WINDOWS
    for kind in ("start", "cur", "min")
]
FEATURE_COLUMNS_20 = [
    f"w{window}_{kind}"
    for window in WINDOWS
    for kind in ("start", "cur", "min", "max_time", "min_time")
]
FEATURE_COLUMNS_23 = [
    *FEATURE_COLUMNS_20,
    "w5_max_rel120",
    "w20_max_rel120",
    "w60_max_rel120",
]
FEATURE_COLUMNS = FEATURE_COLUMNS_23

FEATURE_SETS: dict[str, list[str]] = {
    "12": FEATURE_COLUMNS_12,
    "20": FEATURE_COLUMNS_20,
    "23": FEATURE_COLUMNS_23,
}


def _empty_frame() -> pd.DataFrame:
    cols = ["date", "target_date", *FEATURE_COLUMNS_23, "fut_ret_5d_pct"]
    return pd.DataFrame(columns=cols)


def build_ratio_features(
    df: pd.DataFrame,
    stride: int = 1,
    max_abs_daily_ret: float | None = DEFAULT_MAX_ABS_DAILY_RET,
    max_horizon_calendar_days: int | None = DEFAULT_MAX_HORIZON_CALENDAR_DAYS,
) -> pd.DataFrame:
    """한 종목 일봉에서 비율 피처 23개 + 5일 뒤 수익률(%) 라벨을 만들어요.

    반환 컬럼: date, target_date, FEATURE_COLUMNS_23, fut_ret_5d_pct.
    - 수정주가(adj_close)를 우선 사용해요.
    - 구간(120일) 또는 미래 5거래일 안에 결측/0 이하 가격이나 이상봉(|일간 수익률| > max_abs_daily_ret)이
      하나라도 있으면 그 샘플 행은 제외해요.
    - 거래정지 등으로 5거래일이 max_horizon_calendar_days(기본 21일)를 넘게 벌어진 행도 제외해요.
    - 최고가/최저가 시점은 동률이면 먼저 찍힌 쪽을 써요.
    - stride가 1보다 커도 모든 윈도우가 동일한 끝점(max(WINDOWS)-1부터 stride 간격)을 써요.
    """
    if stride < 1:
        raise ValueError("stride는 1 이상이어야 해요.")
    if len(df) < MAX_WINDOW + HORIZON_DAYS:
        return _empty_frame()

    dates_series = pd.to_datetime(df["date"])
    if not dates_series.is_monotonic_increasing:
        order = np.argsort(dates_series.to_numpy(dtype="datetime64[ns]"), kind="mergesort")
        dates = dates_series.to_numpy(dtype="datetime64[ns]")[order]
        work = df.iloc[order]
    else:
        dates = dates_series.to_numpy(dtype="datetime64[ns]")
        work = df

    price_col = (
        "adj_close"
        if "adj_close" in work.columns and work["adj_close"].notna().any()
        else "close"
    )
    values = work[price_col].to_numpy(dtype=np.float64, copy=False)
    n = len(values)

    valid_price = np.isfinite(values) & (values > 0.0)
    bad_price_csum = np.empty(n + 1, dtype=np.int64)
    bad_price_csum[0] = 0
    np.cumsum(~valid_price, out=bad_price_csum[1:])

    bad_ret = np.zeros(n, dtype=np.int64)
    if max_abs_daily_ret is not None and n > 1:
        both_valid = valid_price[1:] & valid_price[:-1]
        daily_ret = np.zeros(n - 1, dtype=np.float64)
        np.divide(values[1:], values[:-1], out=daily_ret, where=both_valid)
        daily_ret -= 1.0
        bad_ret[1:] = both_valid & (np.abs(daily_ret) > max_abs_daily_ret)
    bad_ret_csum = np.empty(n + 1, dtype=np.int64)
    bad_ret_csum[0] = 0
    np.cumsum(bad_ret, out=bad_ret_csum[1:])

    sampled_ends = np.arange(MAX_WINDOW - 1, n - HORIZON_DAYS, stride, dtype=np.int64)
    if len(sampled_ends) == 0:
        return _empty_frame()

    lo = sampled_ends - (MAX_WINDOW - 1)
    hi = sampled_ends + HORIZON_DAYS
    keep = (bad_price_csum[hi + 1] - bad_price_csum[lo] == 0) & (
        bad_ret_csum[hi + 1] - bad_ret_csum[lo] == 0
    )
    if max_horizon_calendar_days is not None:
        max_delta = np.timedelta64(max_horizon_calendar_days, "D")
        keep &= (dates[hi] - dates[sampled_ends]) <= max_delta

    valid_ends = sampled_ends[keep]
    if len(valid_ends) == 0:
        return _empty_frame()

    data: dict[str, np.ndarray] = {
        "date": dates[valid_ends],
        "target_date": dates[valid_ends + HORIZON_DAYS],
    }
    max_by_window: dict[int, np.ndarray] = {}
    for window in WINDOWS:
        sw = sliding_window_view(values, window)[valid_ends - (window - 1)]
        w_max = sw.max(axis=1)
        w_min = sw.min(axis=1)
        max_by_window[window] = w_max
        data[f"w{window}_start"] = sw[:, 0] / w_max * 100.0
        data[f"w{window}_cur"] = sw[:, -1] / w_max * 100.0
        data[f"w{window}_min"] = w_min / w_max * 100.0
        data[f"w{window}_max_time"] = np.argmax(sw, axis=1) / (window - 1) * 100.0
        data[f"w{window}_min_time"] = np.argmin(sw, axis=1) / (window - 1) * 100.0

    max_120 = max_by_window[120]
    for window in (5, 20, 60):
        data[f"w{window}_max_rel120"] = max_by_window[window] / max_120 * 100.0

    data["fut_ret_5d_pct"] = (
        values[valid_ends + HORIZON_DAYS] / values[valid_ends] - 1.0
    ) * 100.0
    return pd.DataFrame(data)


def latest_ratio_features(values: np.ndarray | list[float]) -> np.ndarray:
    """마지막 시점 기준 20개 비율 피처를 미래 데이터 없이 계산해요.

    반환 배열은 FEATURE_COLUMNS_20 순서예요. 120봉 미만이거나 최근 120봉에
    유효하지 않은 가격(결측·0 이하)이 있으면 전부 NaN을 돌려줘요(부스터가 처리).
    """
    arr = np.asarray(values, dtype=np.float64)
    if len(arr) < MAX_WINDOW:
        return np.full(len(FEATURE_COLUMNS_20), np.nan, dtype=np.float64)
    tail = arr[-MAX_WINDOW:]
    if not np.isfinite(tail).all() or (tail <= 0.0).any():
        return np.full(len(FEATURE_COLUMNS_20), np.nan, dtype=np.float64)

    out = np.empty(len(FEATURE_COLUMNS_20), dtype=np.float64)
    pos = 0
    for window in WINDOWS:
        sw = tail[-window:]
        w_max = sw.max()
        w_min = sw.min()
        out[pos] = sw[0] / w_max * 100.0
        out[pos + 1] = sw[-1] / w_max * 100.0
        out[pos + 2] = w_min / w_max * 100.0
        out[pos + 3] = np.argmax(sw) / (window - 1) * 100.0
        out[pos + 4] = np.argmin(sw) / (window - 1) * 100.0
        pos += 5
    return out
