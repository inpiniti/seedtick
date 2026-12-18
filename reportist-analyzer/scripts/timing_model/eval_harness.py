"""Phase 0 평가 하네스 경화 (QuantCrew / QuantModelBench / GenMarketBench 근거).

1. 미래 교란 누수 프로브: t0 이후 OHLCV를 망가뜨려도 t<=t0 피처가 비트 동일해야 한다.
2. 다중 앵커 워크포워드 + 봉인 락박스: 앵커(2018/2020/2022/2024)마다 거래일 기준
   purge gap(기본 120봉)을 두고, 데이터 끝 12개월은 락박스로 봉인해 학습/테스트에서 제외한다.
3. 이중 군집 부트스트랩: 종목군집 × 28일 달력블록 동시 리샘플링 가중평균의 신뢰구간.
4. proxy 승격 게이트: 부분집합 결과는 proxy로만 태그하고 전유니버스 통과 없이는 승격 불가.

학습 스크립트(train_model.py 등)가 이 모듈을 import해 규율을 강제하는 것을 전제로 한다.
"""
from __future__ import annotations

from collections.abc import Callable, Iterable, Mapping, Sequence
from dataclasses import dataclass

import numpy as np
import pandas as pd

ANCHORS = ("2018-01-01", "2020-01-01", "2022-01-01", "2024-01-01")
PURGE_BARS = 120  # 앵커 전 거래일 퍼지 갭 (라벨 호라이즌 20일 + 여유... 실제로는 120봉 요구 사양)
LOCKBOX_MONTHS = 12  # 데이터 끝에서 봉인하는 개월
FULL_UNIVERSE_COVERAGE_MIN = 0.95

PRICE_COLUMNS = ("open", "high", "low", "close", "adj_close")


@dataclass(frozen=True)
class AnchorSplit:
    anchor: str
    test_start_date: pd.Timestamp
    train_end_date: pd.Timestamp  # 포함: 이 날짜까지가 학습 구간
    test_end_date: pd.Timestamp  # 제외: 이 날짜부터 락박스
    lockbox_start_date: pd.Timestamp
    purge_bars: int


def _unique_dates(dates: Iterable) -> pd.DatetimeIndex:
    s = pd.to_datetime(pd.Series(list(dates))).dropna()
    return pd.DatetimeIndex(sorted(s.unique()))


def lockbox_start_date(dates: Iterable, lockbox_months: int = LOCKBOX_MONTHS) -> pd.Timestamp:
    """락박스 시작일(포함). 데이터 끝 기준 lockbox_months개월 이전 첫 거래일이다."""
    uniq = _unique_dates(dates)
    if len(uniq) == 0:
        raise ValueError("날짜가 비어 있습니다.")
    threshold = uniq.max() - pd.DateOffset(months=lockbox_months)
    pos = int(np.searchsorted(uniq.to_numpy(), np.datetime64(threshold)))
    return uniq[min(pos, len(uniq) - 1)]


def anchor_splits(
    dates: Iterable,
    anchors: Sequence[str] = ANCHORS,
    purge_bars: int = PURGE_BARS,
    lockbox_months: int = LOCKBOX_MONTHS,
) -> list[AnchorSplit]:
    """앵커별 (학습, 테스트) 분할 경계를 거래일 위치 기준으로 계산한다.

    학습 구간은 앵커 시작일보다 purge_bars개 거래일 이상 앞서 끝나고,
    테스트 구간은 락박스 시작 전에 끝난다. 락박스 안에 들어간 앵커는 건너뛴다.
    """
    uniq = _unique_dates(dates)
    if len(uniq) == 0:
        raise ValueError("날짜가 비어 있습니다.")
    lb_start = lockbox_start_date(uniq, lockbox_months)
    lb_pos = int(np.searchsorted(uniq.to_numpy(), np.datetime64(lb_start)))
    splits: list[AnchorSplit] = []
    for anchor in anchors:
        a = pd.Timestamp(anchor)
        ts_pos = int(np.searchsorted(uniq.to_numpy(), np.datetime64(a)))
        if ts_pos >= lb_pos or ts_pos < purge_bars:
            continue  # 락박스 내부 앵커이거나 purge 갭을 확보할 과거가 없음
        splits.append(
            AnchorSplit(
                anchor=anchor,
                test_start_date=uniq[ts_pos],
                train_end_date=uniq[ts_pos - purge_bars - 1],
                test_end_date=lb_start,
                lockbox_start_date=lb_start,
                purge_bars=purge_bars,
            )
        )
    return splits


def split_train_test(
    df: pd.DataFrame,
    anchor: str,
    date_col: str = "date",
    purge_bars: int = PURGE_BARS,
    lockbox_months: int = LOCKBOX_MONTHS,
) -> tuple[pd.DataFrame, pd.DataFrame]:
    """한 앵커에 대해 퍼지 갭 + 락박스를 적용한 (학습, 테스트) DataFrame을 반환한다."""
    splits = anchor_splits(df[date_col], anchors=(anchor,), purge_bars=purge_bars, lockbox_months=lockbox_months)
    if not splits:
        raise ValueError(f"앵커 {anchor}에 대한 분할이 없습니다 (락박스 내부이거나 과거 부족).")
    sp = splits[0]
    d = pd.to_datetime(df[date_col])
    train = df[d <= sp.train_end_date].copy()
    test = df[(d >= sp.test_start_date) & (d < sp.test_end_date)].copy()
    assert_no_lockbox_in_train(train[date_col], sp.lockbox_start_date)
    return train, test


def assert_no_lockbox_in_train(train_dates: Iterable, lockbox_start: pd.Timestamp) -> None:
    """학습 날짜 중 락박스 시작 이후가 있으면 봉인 위반으로 실패시킨다."""
    d = pd.to_datetime(pd.Series(list(train_dates)))
    if len(d) and (d >= lockbox_start).any():
        raise AssertionError("락박스 구간이 학습 데이터에 포함됐습니다 (봉인 위반).")


def cluster_bootstrap_ci(
    df: pd.DataFrame,
    value_col: str,
    *,
    symbol_col: str = "symbol",
    date_col: str = "date",
    block_days: int = 28,
    n_boot: int = 1000,
    seed: int = 42,
    alpha: float = 0.05,
) -> dict:
    """종목군집 × 달력블록 이중 군집 부트스트랩 신뢰구간 (가중평균 리샘플링).

    각 부트스트랩에서 종목과 28거래일 블록을 각각 독립 복원추출해 행별 가중치
    (종목추출횟수 × 블록추출횟수)를 곱한 가중평균을 구한다. 동일 종목/날짜의
    상관으로 유의성이 과장되는 것을 막기 위한 GenMarketBench식 처리다.
    """
    if df.empty:
        raise ValueError("부트스트랩 데이터가 비어 있습니다.")
    work = df[[symbol_col, date_col, value_col]].copy()
    work[value_col] = pd.to_numeric(work[value_col], errors="coerce")
    work = work.dropna(subset=[value_col])
    values = work[value_col].to_numpy(dtype=float)
    sym_codes, sym_uniques = pd.factorize(work[symbol_col])
    uniq_dates = _unique_dates(work[date_col])
    date_pos = np.searchsorted(uniq_dates.to_numpy(), pd.to_datetime(work[date_col]).to_numpy())
    block_codes = (date_pos // max(block_days, 1)).astype(int)
    n_sym = len(sym_uniques)
    n_blocks = int(block_codes.max()) + 1 if len(block_codes) else 0
    if n_sym == 0 or n_blocks == 0:
        raise ValueError("군집 키가 비어 있습니다.")

    rng = np.random.default_rng(seed)
    boot_means = np.full(n_boot, np.nan)
    for b in range(n_boot):
        sym_counts = np.bincount(rng.integers(0, n_sym, n_sym), minlength=n_sym).astype(float)
        blk_counts = np.bincount(rng.integers(0, n_blocks, n_blocks), minlength=n_blocks).astype(float)
        w = sym_counts[sym_codes] * blk_counts[block_codes]
        total = w.sum()
        if total > 0:
            boot_means[b] = float(np.dot(w, values) / total)
    lo_q, hi_q = alpha / 2.0, 1.0 - alpha / 2.0
    return {
        "mean": float(values.mean()),
        "ci_low": float(np.nanquantile(boot_means, lo_q)),
        "ci_high": float(np.nanquantile(boot_means, hi_q)),
        "n_boot": n_boot,
        "n_symbols": n_sym,
        "n_blocks": n_blocks,
    }


def promotion_gate(manifest: Mapping) -> dict:
    """실험 매니페스트를 보고 배포 승격 가능 여부를 판정한다.

    부분집합 결과는 scope_tag='proxy'로 태그되고 승격을 차단한다 (QuantCrew).
    승격 조건: 전유니버스(scope='full_universe') + 커버리지 >= 95% +
    누수 프로브 통과 기록 + 락박스 미사용.
    """
    reasons: list[str] = []
    scope = str(manifest.get("scope", ""))
    is_full = scope == "full_universe"
    if not is_full:
        reasons.append("부분집합 결과는 proxy로만 태그되며 승격할 수 없습니다.")
    total = int(manifest.get("universe_total", 0) or 0)
    evaluated = int(manifest.get("symbols_evaluated", 0) or 0)
    if is_full:
        if total <= 0:
            reasons.append("universe_total이 매니페스트에 없습니다.")
        elif evaluated / total < FULL_UNIVERSE_COVERAGE_MIN:
            reasons.append(
                f"유니버스 커버리지 {evaluated / total:.1%} < {FULL_UNIVERSE_COVERAGE_MIN:.0%} (전유니버스 아님)."
            )
    if manifest.get("leakage_probe_passed") is not True:
        reasons.append("미래 교란 누수 프로브 통과 기록이 없습니다.")
    if manifest.get("lockbox_touched"):
        reasons.append("봉인 락박스가 학습/튜닝에 사용됐습니다.")
    return {
        "promote": not reasons,
        "scope_tag": "full_universe" if is_full else "proxy",
        "reasons": reasons,
    }


def perturb_future(
    frame: pd.DataFrame,
    t0_pos: int,
    *,
    date_col: str = "date",
    price_factor: float = 2.0,
    volume_factor: float = 3.0,
) -> pd.DataFrame:
    """날짜순 정렬 후 t0_pos(0-based) 이후 행의 OHLCV를 배율로 망가뜨린 사본을 반환한다."""
    out = frame.copy()
    out["_sort_key"] = pd.to_datetime(out[date_col])
    out = out.sort_values("_sort_key").drop(columns=["_sort_key"]).reset_index(drop=True)
    mask = np.arange(len(out)) > t0_pos
    for col in PRICE_COLUMNS:
        if col in out.columns:
            out.loc[mask, col] = pd.to_numeric(out.loc[mask, col], errors="coerce") * price_factor
    if "volume" in out.columns:
        out.loc[mask, "volume"] = pd.to_numeric(out.loc[mask, "volume"], errors="coerce") * volume_factor
    return out


def assert_features_causal(
    build_fn: Callable[[pd.DataFrame], pd.DataFrame],
    frame: pd.DataFrame,
    t0_pos: int,
    columns: Sequence[str],
) -> None:
    """미래 교란 프로브: t0 이후를 오염시켜도 t<=t0 피처가 동일해야 한다.

    frame은 날짜순 첫 행부터 유효한 종가를 가져야 한다 (build_features의 앞쪽 결측
    트리밍과 출력 행 위치가 어긋나지 않도록).
    """
    full = build_fn(frame)
    perturbed = build_fn(perturb_future(frame, t0_pos))
    diffs: list[str] = []
    n_common = min(t0_pos + 1, len(full), len(perturbed))
    for col in columns:
        if col not in full.columns or col not in perturbed.columns:
            diffs.append(f"{col}(누락)")
            continue
        a = pd.to_numeric(full[col].iloc[:n_common], errors="coerce").to_numpy(dtype=float)
        b = pd.to_numeric(perturbed[col].iloc[:n_common], errors="coerce").to_numpy(dtype=float)
        if not np.allclose(a, b, rtol=1e-9, atol=1e-12, equal_nan=True):
            diffs.append(col)
    if diffs:
        raise AssertionError(f"미래 누수 의심 피처 (t<={t0_pos}에서 변동): {diffs}")
