from __future__ import annotations

import pickle
from pathlib import Path
from typing import Any

import numpy as np
import pandas as pd
import pytest

from persistent_lab.projects.timing_drill import DEFAULT_MODEL_FEATURES

CACHE_SYMBOLS = ("SYN_A", "SYN_B", "SYN_C", "SYN_D", "SYN_E", "SYN_F")
DATASET_SYMBOLS = ("SYN_A", "SYN_B", "SYN_C", "SYN_D", "SYN_E")
CACHE_BARS = 1400
CACHE_START = "2021-01-04"


def _make_spy(path: Path) -> None:
    rng = np.random.default_rng(101)
    dates = pd.bdate_range("2019-01-01", "2026-12-31")
    returns = rng.normal(0.0003, 0.009, size=len(dates))
    close = 300.0 * np.exp(np.cumsum(returns))
    pd.DataFrame({"date": dates, "close": close}).to_parquet(path, index=False)


def _make_cache(path: Path) -> None:
    rng = np.random.default_rng(202)
    dates = pd.bdate_range(CACHE_START, periods=CACHE_BARS)
    days = dates.to_numpy(dtype="datetime64[D]").astype(np.int64).astype(np.int32)
    cache: dict[str, dict[str, Any]] = {}
    for s_idx, symbol in enumerate(CACHE_SYMBOLS):
        rets = rng.normal(0.0004 + 0.0001 * s_idx, 0.014, size=CACHE_BARS)
        close = 100.0 * np.exp(np.cumsum(rets))
        base_prob = rng.beta(2.0, 2.5, size=CACHE_BARS).astype(np.float32)
        probs = {
            "V5_OLD": base_prob,
            "V5_V3RS": np.clip(base_prob + rng.normal(0.0, 0.03, CACHE_BARS), 0.01, 0.99).astype(
                np.float32
            ),
        }
        exp = rng.normal(0.004, 0.02, size=CACHE_BARS).astype(np.float32)
        exp_new = (exp + rng.normal(0.0, 0.005, size=CACHE_BARS)).astype(np.float32)
        seg_dir = np.where(np.diff(close, prepend=close[0]) >= 0, 1, -1).astype(np.int8)
        seg_days = ((np.arange(CACHE_BARS) + s_idx * 3) % 12 + 1).astype(np.int16)
        cache[symbol] = {
            "days": days,
            "closes": close.astype(np.float32),
            "seg_dir": seg_dir,
            "seg_days": seg_days,
            "probs": probs,
            "exp": exp,
            "exp_new": exp_new,
            "bad": np.zeros(CACHE_BARS, dtype=bool),
        }
    with path.open("wb") as fh:
        pickle.dump({"cache": cache}, fh)


def _make_dataset(path: Path) -> None:
    rng = np.random.default_rng(303)
    dates = pd.bdate_range("2019-01-01", "2026-06-30")
    n_days = len(dates)
    n_rows = n_days * len(DATASET_SYMBOLS)
    feature_names = list(DEFAULT_MODEL_FEATURES)
    features = rng.normal(0.0, 1.0, size=(n_rows, len(feature_names))).astype(np.float64)
    symbol_offsets = np.repeat(np.arange(len(DATASET_SYMBOLS), dtype=np.float64) * 0.1, n_days)
    features[:, feature_names.index("ret_20d")] += symbol_offsets * 0.2
    features[:, feature_names.index("rs_60d")] += symbol_offsets * 0.1

    latent = (
        0.7 * features[:, feature_names.index("ret_20d")]
        - 0.5 * features[:, feature_names.index("rsi14")]
        + 0.4 * features[:, feature_names.index("rs_60d")]
        + 0.3 * features[:, feature_names.index("seg_cum_pct")]
        + 0.2 * features[:, feature_names.index("ma20_120_slope")]
        + rng.normal(0.0, 0.4, size=n_rows)
    )
    fut20 = 0.012 * latent + rng.normal(0.0, 0.025, size=n_rows)
    fut5 = 0.007 * latent + rng.normal(0.0, 0.015, size=n_rows)
    label20 = (fut20 > 0.0).astype(np.int64)

    repeated_dates = np.tile(dates.to_numpy(dtype="datetime64[us]"), len(DATASET_SYMBOLS))
    data: dict[str, Any] = {
        "date": repeated_dates,
        "fut_ret_20d_net": fut20,
        "label_profit_20d": label20,
        "fut_ret_5d": fut5,
    }
    for idx, name in enumerate(feature_names):
        data[name] = features[:, idx]
    frame = pd.DataFrame(data)
    frame.to_parquet(path, index=False)


@pytest.fixture(autouse=True)
def _clean_lab_env(monkeypatch: pytest.MonkeyPatch) -> None:
    for name in (
        "PERSISTENT_LAB_GATEWAY_URL",
        "AI_GATEWAY_URL",
        "PERSISTENT_LAB_GATEWAY_SECRET",
        "AI_GATEWAY_SECRET",
        "GATEWAY_SECRET",
        "PERSISTENT_LAB_MODEL",
        "AI_GATEWAY_MODEL",
        "PERSISTENT_LAB_STATE_DIR",
        "PERSISTENT_LAB_TIMING_DATA_DIR",
        "PERSISTENT_LAB_GATEWAY_TIMEOUT_S",
        "PERSISTENT_LAB_GATEWAY_RETRIES",
        "PERSISTENT_LAB_GATEWAY_RETRY_BACKOFF_S",
        "PERSISTENT_LAB_MODEL_CACHE_TTL_S",
        "PERSISTENT_LAB_OUTPUT_LANGUAGE",
    ):
        monkeypatch.delenv(name, raising=False)


@pytest.fixture(scope="session")
def synthetic_timing_dir(tmp_path_factory: pytest.TempPathFactory) -> Path:
    root = tmp_path_factory.mktemp("timing_data")
    model_dir = root / "model"
    model_dir.mkdir(parents=True)
    _make_spy(root / "spy_daily.parquet")
    _make_cache(model_dir / "v5_cache_4000.pkl")
    _make_dataset(model_dir / "v5_dataset.parquet")
    return root
