"""timing_drill 프로젝트 어댑터.

`reportist-analyzer`의 타이밍 모델 연구 자산을 독립 패키지에서 반복 개선한다.

- `policy` 모드: `v5_cache_4000.pkl` 확률 캐시와 `spy_daily.parquet`로
  120봉 챌린지 정책을 시뮬레이션한다 (`timing_sim.py`, analyzer `RoundEnv` 이식).
- `model` 모드: `v5_dataset.parquet`에서 LightGBM 분류기를 학습/평가한다.
  학습은 cutoff 이전, 검증은 [cutoff, val_end), 홀드아웃은 val_end 이후이며
  동일 기간 SPY 순수익 대비 초과수익과 AUC/Brier를 함께 기록한다.
  v2부터 LLM이 안전한 `feature_code` 파생 피처를 제안할 수 있고, 검증은
  [cutoff, val_end) 구간의 expanding walk-forward OOF 예측으로 계산한다.
  최종 모델은 cutoff 이전 데이터로 학습하고 잠금된 홀드아웃은 최종 확인에만 쓴다.
"""

from __future__ import annotations

import math
import os
import pickle
from collections.abc import Mapping
from pathlib import Path
from typing import Any

import numpy as np
import pandas as pd

from persistent_lab.feature_sandbox import apply_feature_code, validate_feature_code
from persistent_lab.projects.base import ProjectAdapter
from persistent_lab.projects.sequence_model import (
    MAX_DURATION,
    MAX_ORDER,
    SequenceOutcomeModel,
)
from persistent_lab.projects.timing_sim import (
    PolicySeries,
    build_policy_series,
    coerce_days,
    iter_chronological_trades,
    simulate_challenge,
)
from persistent_lab.scoring import Guardrail, ScoringPolicy
from persistent_lab.types import (
    EvaluationError,
    EvaluationResult,
    ProposalError,
    dumps_json,
    utc_now,
)

MODE_POLICY = "policy"
MODE_MODEL = "model"
MODE_SEQUENCE = "sequence"
MODE_CHOICES = (MODE_POLICY, MODE_MODEL, MODE_SEQUENCE)

DEFAULT_CUTOFF = "2023-11-19"
DEFAULT_EVAL_START = "2025-06-01"
DEFAULT_VAL_END = "2025-06-01"
DEFAULT_POLICY_SEEDS = 30
DEFAULT_LATE_SEEDS = 30
DEFAULT_MAX_ESTIMATORS = 600
DEFAULT_WALK_FORWARD_FOLDS = 3
FULL_SEED_OFFSET = 5000
LATE_SEED_OFFSET = 6000
ROUNDTRIP_COST = 0.0105
R2G_POLICY_NAME = "R2G_exponly_minseg3"

CACHE_FILENAME = "v5_cache_4000.pkl"
DATASET_FILENAME = "v5_dataset.parquet"
SPY_FILENAME = "spy_daily.parquet"
POLICY_CACHE_MODELS = ("V5_OLD", "V5_V3RS")
BASELINE_POLICY_MODEL = "V5_OLD"

# analyzer features.FEATURE_COLUMNS[:31] (OLD_COLUMNS)
OLD_COLUMNS: tuple[str, ...] = (
    "ret_1d",
    "ret_5d",
    "ret_20d",
    "ret_60d",
    "ret_120d",
    "ma5_gap",
    "ma20_gap",
    "ma60_gap",
    "ma120_gap",
    "vol_20d",
    "vol_60d",
    "dist_52w_high",
    "dist_52w_low",
    "rsi14",
    "volume_ratio_20",
    "log_volume",
    "seg_direction",
    "seg_days",
    "seg_cum_pct",
    "seg_speed_pct",
    "seg_last_day_pct",
    "seg_max_abs_pct",
    "prev_seg_days",
    "prev_seg_cum_pct",
    "prev_seg_speed_pct",
    "prev_seg_last_day_pct",
    "prev2_seg_days",
    "prev2_seg_cum_pct",
    "prev2_seg_speed_pct",
    "seg_speed_accel",
    "signed_run_days",
)
V3_COLUMNS: tuple[str, ...] = (
    "seg_dd_high_pct",
    "seg_up_from_low_pct",
    "sharpe20",
    "sharpe60",
    "ma20_120_slope",
    "vol_expand60",
    "gap_sum5",
    "close_loc_ma5",
)
RS_COLUMNS: tuple[str, ...] = ("rs_20d", "rs_60d", "mkt_ma120_gap")
EXTRA_MODEL_COLUMNS: tuple[str, ...] = (
    "prev3_seg_days",
    "prev3_seg_cum_pct",
    "prev3_seg_speed_pct",
    "prev4_seg_days",
    "prev4_seg_cum_pct",
    "prev4_seg_speed_pct",
    "prev5_seg_days",
    "prev5_seg_cum_pct",
    "prev5_seg_speed_pct",
    "seg_curv_norm",
    "seg_mid_dev_pct",
    "seg_slope_accel",
)
# v5 확정 후보 V5_V3RS가 사용한 42개 피처 (기본 챔피언 모델)
BASELINE_MODEL_FEATURES: tuple[str, ...] = OLD_COLUMNS + V3_COLUMNS + RS_COLUMNS
DEFAULT_MODEL_FEATURES: tuple[str, ...] = BASELINE_MODEL_FEATURES + EXTRA_MODEL_COLUMNS
EXCLUDED_DATASET_COLUMNS = frozenset(
    {"date", "fut_ret_20d_net", "label_profit_20d", "fut_ret_5d", "label_profit_5d"}
)
LABELS = ("label_profit_20d", "label_profit_5d")

BASELINE_POLICY_CONFIG: dict[str, Any] = {
    "sell_streak": 3,
    "min_hold": 5,
    "exp_gate": True,
    "exp_min": 0.0,
    "momentum_only": False,
    "min_seg_days": 3,
    "trail_pct": None,
    "sell_thr": 0.42,
    "q": 0.80,
}
POLICY_FIELD_BOUNDS: dict[str, tuple[float, float]] = {
    "sell_streak": (1, 12),
    "min_hold": (0, 60),
    "min_seg_days": (0, 60),
    "exp_min": (-0.2, 0.2),
    "trail_pct": (0.02, 0.5),
    "sell_thr": (0.05, 0.95),
    "q": (0.35, 0.98),
}
DEFAULT_MODEL_PARAMS: dict[str, Any] = {
    "n_estimators": 600,
    "learning_rate": 0.05,
    "num_leaves": 63,
    "subsample": 0.85,
    "colsample_bytree": 0.85,
    "min_child_samples": 20,
    "reg_lambda": 0.0,
    "seed": 42,
}
MODEL_PARAM_BOUNDS: dict[str, tuple[float, float]] = {
    "learning_rate": (0.005, 0.2),
    "num_leaves": (3, 255),
    "subsample": (0.3, 1.0),
    "colsample_bytree": (0.3, 1.0),
    "min_child_samples": (5, 500),
    "reg_lambda": (0.0, 50.0),
    "seed": (0, 1_000_000),
}
TOP_QUANTILE_BOUNDS = (0.05, 0.30)
_TRAIN_SAMPLE_SEED = 20250101
_VAL_SAMPLE_SEED = 20250102
_HOLDOUT_SAMPLE_SEED = 20250103


def _normalize_date(value: Any, name: str) -> str:
    try:
        day = np.datetime64(str(value), "D")
    except (TypeError, ValueError) as exc:
        raise ValueError(f"{name} 날짜 형식이 올바르지 않습니다: {value!r}") from exc
    text = str(day)
    if text == "NaT":
        raise ValueError(f"{name} 날짜 형식이 올바르지 않습니다: {value!r}")
    return text


def _day_int(value: str) -> int:
    return int(np.datetime64(value, "D").astype(np.int64))


def _day_label(day: int) -> str:
    return str(np.datetime64(int(day), "D"))[:10]


def resolve_timing_data_dir(
    explicit: str | Path | None = None,
    *,
    env: Mapping[str, str] | None = None,
) -> Path:
    """타이밍 데이터 디렉터리 결정.

    우선순위: 명시 인자 > `PERSISTENT_LAB_TIMING_DATA_DIR` > 현재 작업 디렉터리와
    저장소 관례 경로(`data/timing_model`, `reportist-analyzer/data/timing_model`) 탐색.
    """
    if explicit is not None and str(explicit).strip():
        return Path(str(explicit).strip()).expanduser().resolve()
    source = os.environ if env is None else env
    raw_env = str(source.get("PERSISTENT_LAB_TIMING_DATA_DIR", "")).strip()
    if raw_env:
        return Path(raw_env).expanduser().resolve()
    cwd = Path.cwd()
    repo_anchor = Path(__file__).resolve().parents[4]
    candidates = [
        cwd / "data" / "timing_model",
        cwd / "reportist-analyzer" / "data" / "timing_model",
        cwd.parent / "reportist-analyzer" / "data" / "timing_model",
        repo_anchor / "reportist-analyzer" / "data" / "timing_model",
    ]
    for candidate in candidates:
        if candidate.is_dir():
            return candidate.resolve()
    return candidates[0].resolve()


def _is_number(value: Any) -> bool:
    return (
        isinstance(value, (int, float))
        and not isinstance(value, bool)
        and math.isfinite(float(value))
    )


def _as_int(value: Any, name: str, low: int, high: int) -> int:
    if isinstance(value, bool):
        raise ProposalError(f"{name}는 정수여야 합니다: {value!r}")
    if isinstance(value, int):
        parsed = value
    elif isinstance(value, float) and value.is_integer():
        parsed = int(value)
    else:
        raise ProposalError(f"{name}는 정수여야 합니다: {value!r}")
    if not low <= parsed <= high:
        raise ProposalError(f"{name}는 {low}..{high} 범위여야 합니다: {parsed}")
    return parsed


def _as_float(value: Any, name: str, low: float, high: float) -> float:
    if isinstance(value, bool) or not _is_number(value):
        raise ProposalError(f"{name}는 유한한 숫자여야 합니다: {value!r}")
    parsed = float(value)
    if not low <= parsed <= high:
        raise ProposalError(f"{name}는 {low}..{high} 범위여야 합니다: {parsed}")
    return parsed


def _as_bool(value: Any, name: str) -> bool:
    if not isinstance(value, bool):
        raise ProposalError(f"{name}는 true/false여야 합니다: {value!r}")
    return value


def _round_metric(value: Any, digits: int) -> float | None:
    if value is None:
        return None
    try:
        number = float(value)
    except (TypeError, ValueError):
        return None
    if not math.isfinite(number):
        return None
    return round(number, digits)


def _representative_live_points(
    path: list[dict[str, Any]],
    final_days: int,
) -> list[dict[str, Any]]:
    active_prefixes = [
        point for point in path if int(point["elapsed_days"]) < final_days
    ]
    if len(active_prefixes) <= 3:
        return active_prefixes
    indices = sorted({0, len(active_prefixes) // 2, len(active_prefixes) - 1})
    return [active_prefixes[index] for index in indices]


def _split_metrics(
    y: np.ndarray,
    prob: np.ndarray,
    net: np.ndarray,
    spy_net: np.ndarray,
    top_quantile: float,
) -> dict[str, Any]:
    from sklearn.metrics import roc_auc_score

    n = int(len(y))
    if n == 0:
        raise EvaluationError("평가할 유효 행이 없습니다")
    finite = np.isfinite(y) & np.isfinite(prob) & np.isfinite(net) & np.isfinite(spy_net)
    if not finite.any():
        raise EvaluationError("평가 지표를 계산할 유한한 행이 없습니다")
    y_eval = y[finite].astype(int)
    prob_eval = prob[finite].astype(float)
    net_eval = net[finite].astype(float)
    spy_eval = spy_net[finite].astype(float)
    excess = net_eval - spy_eval
    auc: float | None = None
    if len(np.unique(y_eval)) > 1:
        auc = float(roc_auc_score(y_eval, prob_eval))
    brier = float(np.mean((prob_eval - y_eval) ** 2))
    threshold = float(np.quantile(prob_eval, 1.0 - top_quantile))
    selected = prob_eval >= threshold
    if not selected.any():
        selected = np.zeros(len(prob_eval), dtype=bool)
        selected[int(np.argmax(prob_eval))] = True
    top_net = net_eval[selected]
    top_excess = excess[selected]
    return {
        "n": int(len(y_eval)),
        "base_rate": _round_metric(float(np.mean(y_eval)), 4),
        "auc": _round_metric(auc, 5),
        "brier": _round_metric(brier, 6),
        "top_quantile": float(top_quantile),
        "top_threshold": _round_metric(threshold, 6),
        "n_selected": int(selected.sum()),
        "top_mean_net_pct": _round_metric(float(np.mean(top_net)) * 100.0, 4),
        "top_median_net_pct": _round_metric(float(np.median(top_net)) * 100.0, 4),
        "top_win_rate": _round_metric(float(np.mean(top_net > 0)), 4),
        "top_mean_excess_pct": _round_metric(float(np.mean(top_excess)) * 100.0, 4),
        "top_median_excess_pct": _round_metric(float(np.median(top_excess)) * 100.0, 4),
        "top_excess_win_rate": _round_metric(float(np.mean(top_excess > 0)), 4),
    }


class TimingDrillAdapter(ProjectAdapter):
    """타이밍 게임/모델 연구 어댑터 (policy 또는 model 모드)."""

    name = "timing_drill"
    title = "Timing Drill 타이밍 정책·모델 연구"

    def __init__(
        self,
        *,
        mode: str = MODE_POLICY,
        data_dir: str | Path | None = None,
        policy_seeds: int = DEFAULT_POLICY_SEEDS,
        late_seeds: int = DEFAULT_LATE_SEEDS,
        cutoff: str = DEFAULT_CUTOFF,
        eval_start: str = DEFAULT_EVAL_START,
        val_end: str = DEFAULT_VAL_END,
        max_train_rows: int = 0,
        max_val_rows: int = 0,
        max_holdout_rows: int = 0,
        max_estimators: int = DEFAULT_MAX_ESTIMATORS,
        n_jobs: int = -1,
        min_delta: float | None = None,
        walk_forward_folds: int = DEFAULT_WALK_FORWARD_FOLDS,
    ) -> None:
        if mode not in MODE_CHOICES:
            raise ValueError(f"mode는 {MODE_CHOICES} 중 하나여야 합니다: {mode!r}")
        self.mode = mode
        self.data_dir = resolve_timing_data_dir(data_dir)
        if not self.data_dir.is_dir():
            raise EvaluationError(f"타이밍 데이터 디렉터리를 찾지 못했습니다: {self.data_dir}")
        self.policy_seeds = int(policy_seeds)
        self.late_seeds = int(late_seeds)
        if self.policy_seeds < 1 or self.late_seeds < 1:
            raise ValueError("policy_seeds와 late_seeds는 1 이상이어야 합니다")
        self.cutoff = _normalize_date(cutoff, "cutoff")
        self.eval_start = _normalize_date(eval_start, "eval_start")
        self.val_end = _normalize_date(val_end, "val_end")
        if mode in (MODE_MODEL, MODE_SEQUENCE) and _day_int(self.cutoff) >= _day_int(self.val_end):
            raise ValueError("model/sequence 모드는 cutoff < val_end 여야 합니다")
        self.max_train_rows = int(max_train_rows)
        self.max_val_rows = int(max_val_rows)
        self.max_holdout_rows = int(max_holdout_rows)
        if min(self.max_train_rows, self.max_val_rows, self.max_holdout_rows) < 0:
            raise ValueError("max_*_rows는 0 이상이어야 합니다")
        self.max_estimators = int(max_estimators)
        if self.max_estimators < 10:
            raise ValueError("max_estimators는 10 이상이어야 합니다")
        self.n_jobs = int(n_jobs)
        if isinstance(walk_forward_folds, bool) or not isinstance(walk_forward_folds, int):
            raise ValueError("walk_forward_folds는 2 이상의 정수여야 합니다")
        self.walk_forward_folds = walk_forward_folds
        if self.walk_forward_folds < 2:
            raise ValueError("walk_forward_folds는 2 이상이어야 합니다")
        if min_delta is not None and (
            isinstance(min_delta, bool)
            or not isinstance(min_delta, (int, float))
            or not math.isfinite(float(min_delta))
            or float(min_delta) < 0
        ):
            raise ValueError("min_delta는 0 이상의 유한한 수여야 합니다")
        self.min_delta = float(min_delta) if min_delta is not None else None

        self._cache: dict[str, dict[str, Any]] | None = None
        self._cache_models: list[str] | None = None
        self._thresholds: dict[tuple[str, float], float] = {}
        self._spy: dict[str, float] | None = None
        self._spy_days: np.ndarray | None = None
        self._spy_close: np.ndarray | None = None
        self._dataset: pd.DataFrame | None = None
        self._feature_columns: list[str] | None = None
        self._dataset_arrays: dict[str, np.ndarray] | None = None
        self._sequence_series_cache: list[PolicySeries] | None = None

    # --- 공통 -----------------------------------------------------------------
    def to_config(self) -> dict[str, Any]:
        return {
            "mode": self.mode,
            "data_dir": str(self.data_dir),
            "policy_seeds": self.policy_seeds,
            "late_seeds": self.late_seeds,
            "cutoff": self.cutoff,
            "eval_start": self.eval_start,
            "val_end": self.val_end,
            "max_train_rows": self.max_train_rows,
            "max_val_rows": self.max_val_rows,
            "max_holdout_rows": self.max_holdout_rows,
            "max_estimators": self.max_estimators,
            "n_jobs": self.n_jobs,
            "min_delta": self.min_delta,
            "walk_forward_folds": self.walk_forward_folds,
        }

    def _require_file(self, relative: str) -> Path:
        path = self.data_dir / relative
        if not path.is_file():
            raise EvaluationError(f"필요한 타이밍 데이터 파일이 없습니다: {path}")
        return path

    def baseline_proposal(self) -> dict[str, Any]:
        if self.mode == MODE_POLICY:
            return {
                "cache_model": BASELINE_POLICY_MODEL,
                "policy": dict(BASELINE_POLICY_CONFIG),
            }
        if self.mode == MODE_SEQUENCE:
            return {"order": 4, "smoothing": 0.5}
        return {
            "label": "label_profit_20d",
            "features": list(BASELINE_MODEL_FEATURES),
            "top_quantile": 0.20,
            "params": dict(DEFAULT_MODEL_PARAMS),
        }

    def scoring_policy(self) -> ScoringPolicy:
        if self.mode == MODE_POLICY:
            return ScoringPolicy(
                primary_metric="alpha_win_rate",
                primary_mode="max",
                min_delta=self.min_delta if self.min_delta is not None else 0.01,
                guardrails=(
                    Guardrail("late_alpha_win_rate", 0.03, "max"),
                    Guardrail("median_alpha_pct", 5.0, "max"),
                    Guardrail("mean_trades", 10.0, "min"),
                ),
            )
        if self.mode == MODE_SEQUENCE:
            return ScoringPolicy(
                primary_metric="val_mean_log_probability",
                primary_mode="max",
                min_delta=self.min_delta if self.min_delta is not None else 0.001,
                guardrails=(Guardrail("holdout_mean_log_probability", 0.1, "max"),),
            )
        return ScoringPolicy(
            primary_metric="val_top_mean_excess_pct",
            primary_mode="max",
            min_delta=self.min_delta if self.min_delta is not None else 0.05,
            guardrails=(
                Guardrail("val_auc", 0.003, "max"),
                Guardrail("val_brier", 0.003, "min"),
                Guardrail("holdout_top_mean_excess_pct", 0.10, "max"),
                Guardrail("holdout_top_excess_win_rate", 0.01, "max"),
            ),
        )

    # --- 정책 모드 ------------------------------------------------------------
    def _load_policy_cache(self) -> dict[str, dict[str, Any]]:
        if self._cache is None:
            path = self._require_file(f"model/{CACHE_FILENAME}")
            try:
                with path.open("rb") as fh:
                    raw = pickle.load(fh)
            except (OSError, pickle.UnpicklingError, EOFError) as exc:
                raise EvaluationError(f"정책 캐시 로드 실패: {path}: {exc}") from exc
            cache = raw.get("cache") if isinstance(raw, dict) and "cache" in raw else raw
            if not isinstance(cache, dict) or not cache:
                raise EvaluationError(f"정책 캐시 형식이 비어 있거나 올바르지 않습니다: {path}")
            self._cache = cache
        return self._cache

    def _available_cache_models(self) -> list[str]:
        if self._cache_models is None:
            cache = self._load_policy_cache()
            first = next(iter(cache.values()))
            probs = first.get("probs") if isinstance(first, dict) else None
            if not isinstance(probs, dict) or not probs:
                raise EvaluationError("정책 캐시에 probs 딕셔너리가 없습니다")
            self._cache_models = sorted(str(key) for key in probs.keys())
        return self._cache_models

    def _threshold_for(self, cache_model: str, q: float) -> float:
        key = (cache_model, round(float(q), 6))
        if key in self._thresholds:
            return self._thresholds[key]
        cache = self._load_policy_cache()
        cutoff_day = _day_int(self.cutoff)
        samples: list[np.ndarray] = []
        for symbol, entry in cache.items():
            try:
                days = coerce_days(entry["days"])
                probs = np.asarray(entry["probs"][cache_model], dtype=np.float64)
            except (KeyError, TypeError, ValueError) as exc:
                raise EvaluationError(
                    f"정책 캐시에 모델 {cache_model!r} 확률이 없습니다 (symbol={symbol})"
                ) from exc
            if len(days) != len(probs):
                raise EvaluationError(f"정책 캐시 days/probs 길이 불일치 (symbol={symbol})")
            idx = np.flatnonzero(days < cutoff_day)[::7]
            if len(idx):
                samples.append(probs[idx])
        if not samples:
            raise EvaluationError("학습 구간(cutoff 이전) 확률 표본이 없습니다")
        value = float(np.quantile(np.concatenate(samples), q))
        if not math.isfinite(value):
            raise EvaluationError(f"임계값 계산 결과가 유한하지 않습니다: {value}")
        self._thresholds[key] = value
        return value

    def _load_spy(self) -> dict[str, float]:
        if self._spy is None:
            frame = pd.read_parquet(self._require_file(SPY_FILENAME))
            if "date" not in frame.columns or "close" not in frame.columns:
                raise EvaluationError(f"{SPY_FILENAME}에 date/close 컬럼이 필요합니다")
            dates = pd.to_datetime(frame["date"], errors="coerce")
            closes = pd.to_numeric(frame["close"], errors="coerce")
            valid = dates.notna() & closes.notna() & (closes > 0)
            if not valid.any():
                raise EvaluationError(f"{SPY_FILENAME}에 유효한 date/close 행이 없습니다")
            valid_dates = dates[valid].to_numpy(dtype="datetime64[D]").astype(np.int64)
            valid_closes = closes[valid].to_numpy(dtype=np.float64)
            order = np.argsort(valid_dates, kind="stable")
            self._spy_days = valid_dates[order]
            self._spy_close = valid_closes[order]
            self._spy = {
                str(np.datetime64(int(day), "D"))[:10]: float(close)
                for day, close in zip(self._spy_days, self._spy_close, strict=False)
            }
        return self._spy

    def _validate_policy_proposal(self, proposal: Mapping[str, Any]) -> dict[str, Any]:
        allowed_top = {"cache_model", "policy"}
        unknown = set(proposal) - allowed_top
        if unknown:
            raise ProposalError(f"정책 제안에 허용되지 않은 키가 있습니다: {sorted(unknown)}")
        cache_models = self._available_cache_models()
        cache_model_raw = proposal.get("cache_model", BASELINE_POLICY_MODEL)
        if not isinstance(cache_model_raw, str) or not cache_model_raw.strip():
            raise ProposalError("cache_model은 비어 있지 않은 문자열이어야 합니다")
        cache_model = cache_model_raw.strip()
        if cache_model not in cache_models:
            raise ProposalError(
                f"cache_model {cache_model!r}가 캐시에 없습니다 (허용: {cache_models})"
            )
        if "policy" not in proposal or not isinstance(proposal["policy"], Mapping):
            raise ProposalError("policy는 객체(딕셔너리)여야 합니다")
        raw_policy = proposal["policy"]
        allowed_policy = set(BASELINE_POLICY_CONFIG)
        unknown_policy = set(raw_policy) - allowed_policy
        if unknown_policy:
            raise ProposalError(
                f"policy에 허용되지 않은 키가 있습니다: {sorted(unknown_policy)}"
            )
        merged = {**BASELINE_POLICY_CONFIG, **raw_policy}
        low, high = POLICY_FIELD_BOUNDS["sell_streak"]
        sell_streak = _as_int(merged["sell_streak"], "sell_streak", int(low), int(high))
        low, high = POLICY_FIELD_BOUNDS["min_hold"]
        min_hold = _as_int(merged["min_hold"], "min_hold", int(low), int(high))
        low, high = POLICY_FIELD_BOUNDS["min_seg_days"]
        min_seg_days = _as_int(merged["min_seg_days"], "min_seg_days", int(low), int(high))
        exp_gate = _as_bool(merged["exp_gate"], "exp_gate")
        momentum_only = _as_bool(merged["momentum_only"], "momentum_only")
        low, high = POLICY_FIELD_BOUNDS["exp_min"]
        exp_min = _as_float(merged["exp_min"], "exp_min", low, high)
        trail_raw = merged["trail_pct"]
        if trail_raw is None:
            trail_pct: float | None = None
        else:
            low, high = POLICY_FIELD_BOUNDS["trail_pct"]
            trail_pct = _as_float(trail_raw, "trail_pct", low, high)
        low, high = POLICY_FIELD_BOUNDS["sell_thr"]
        sell_thr = _as_float(merged["sell_thr"], "sell_thr", low, high)
        low, high = POLICY_FIELD_BOUNDS["q"]
        q = _as_float(merged["q"], "q", low, high)
        return {
            "cache_model": cache_model,
            "policy": {
                "sell_streak": sell_streak,
                "min_hold": min_hold,
                "exp_gate": exp_gate,
                "exp_min": exp_min,
                "momentum_only": momentum_only,
                "min_seg_days": min_seg_days,
                "trail_pct": trail_pct,
                "sell_thr": sell_thr,
                "q": q,
            },
        }

    def _evaluate_policy(self, proposal: dict[str, Any], work_dir: Path) -> EvaluationResult:
        cache_model = proposal["cache_model"]
        policy = proposal["policy"]
        cache = self._load_policy_cache()
        spy = self._load_spy()
        try:
            series = build_policy_series(cache, cache_model)
        except EvaluationError:
            raise
        except Exception as exc:
            raise EvaluationError(f"정책 시리즈 구성 실패: {exc}") from exc
        if not series:
            raise EvaluationError(f"캐시에 종목이 없습니다: {cache_model}")
        threshold = self._threshold_for(cache_model, float(policy["q"]))
        cfg = {
            key: policy[key]
            for key in (
                "sell_streak",
                "min_hold",
                "exp_gate",
                "exp_min",
                "momentum_only",
                "min_seg_days",
                "trail_pct",
                "sell_thr",
            )
        }
        full = simulate_challenge(
            series,
            cfg=cfg,
            threshold=threshold,
            seeds=self.policy_seeds,
            spy=spy,
            eval_start=self.cutoff,
            seed_offset=FULL_SEED_OFFSET,
        )
        late = simulate_challenge(
            series,
            cfg=cfg,
            threshold=threshold,
            seeds=self.late_seeds,
            spy=spy,
            eval_start=self.eval_start,
            seed_offset=LATE_SEED_OFFSET,
        )
        metrics: dict[str, Any] = {
            "mode": MODE_POLICY,
            "cache_model": cache_model,
            "policy": policy,
            "threshold": threshold,
            "cutoff": self.cutoff,
            "eval_start": self.eval_start,
            "seeds_n": self.policy_seeds,
            "late_seeds_n": self.late_seeds,
            "alpha_win_rate": full["alpha_win_rate"],
            "mean_final_capital_x": full["mean_final_capital_x"],
            "median_final_capital_x": full["median_final_capital_x"],
            "mean_alpha_pct": full["mean_alpha_pct"],
            "median_alpha_pct": full["median_alpha_pct"],
            "mean_trades": full["mean_trades"],
            "mean_trade_win_rate": full["mean_trade_win_rate"],
            "late_alpha_win_rate": late["alpha_win_rate"],
            "late_mean_final_capital_x": late["mean_final_capital_x"],
            "late_median_final_capital_x": late["median_final_capital_x"],
            "late_mean_alpha_pct": late["mean_alpha_pct"],
            "late_median_alpha_pct": late["median_alpha_pct"],
            "late_mean_trades": late["mean_trades"],
            "late_mean_trade_win_rate": late["mean_trade_win_rate"],
        }
        summary = (
            f"[타이밍 정책] {cache_model} / q={policy['q']:.2f} / threshold={threshold:.6f}\n"
            f"- 전체({self.cutoff}~, 시드 {self.policy_seeds}): "
            f"alpha_win={full['alpha_win_rate']:.3f}, mean_alpha={full['mean_alpha_pct']:.2f}%, "
            f"median_alpha={full['median_alpha_pct']:.2f}%, "
            f"mean_capital={full['mean_final_capital_x']:.4f}x, trades={full['mean_trades']:.1f}\n"
            f"- 후반({self.eval_start}~, 시드 {self.late_seeds}): "
            f"alpha_win={late['alpha_win_rate']:.3f}, mean_alpha={late['mean_alpha_pct']:.2f}%, "
            f"median_alpha={late['median_alpha_pct']:.2f}%, "
            f"mean_capital={late['mean_final_capital_x']:.4f}x, trades={late['mean_trades']:.1f}"
        )
        details = {
            "proposal": proposal,
            "metrics": metrics,
            "full": full,
            "late": late,
        }
        work_dir.mkdir(parents=True, exist_ok=True)
        (work_dir / "metrics.json").write_text(
            dumps_json(metrics, indent=2) + "\n", encoding="utf-8"
        )
        (work_dir / "evaluation.json").write_text(
            dumps_json(details, indent=2) + "\n", encoding="utf-8"
        )
        (work_dir / "summary.txt").write_text(summary + "\n", encoding="utf-8")
        return EvaluationResult(
            metrics=metrics,
            summary=summary,
            artifacts={
                "metrics": "metrics.json",
                "evaluation": "evaluation.json",
                "summary": "summary.txt",
            },
        )

    def _sequence_inputs(
        self,
    ) -> tuple[list[PolicySeries], dict[str, Any], float]:
        if self._sequence_series_cache is None:
            cache = self._load_policy_cache()
            self._sequence_series_cache = build_policy_series(cache, BASELINE_POLICY_MODEL)
        series = self._sequence_series_cache
        if not series:
            raise EvaluationError("시퀀스 모델을 만들 정책 캐시 종목이 없습니다")
        threshold = self._threshold_for(
            BASELINE_POLICY_MODEL,
            float(BASELINE_POLICY_CONFIG["q"]),
        )
        cfg = {
            key: value
            for key, value in BASELINE_POLICY_CONFIG.items()
            if key != "q"
        }
        return series, cfg, threshold

    def _fit_sequence_model(
        self,
        series_list: list[PolicySeries],
        cfg: Mapping[str, Any],
        threshold: float,
        proposal: Mapping[str, Any],
    ) -> tuple[SequenceOutcomeModel, dict[str, Any]]:
        model = SequenceOutcomeModel(
            order=int(proposal["order"]),
            smoothing=float(proposal["smoothing"]),
        )
        train_samples = 0
        train_trades = 0
        total_trades = 0
        cutoff = self.cutoff
        for series in series_list:
            history: list[tuple[int, float]] = []
            for trade in iter_chronological_trades(series, cfg=cfg, threshold=threshold):
                total_trades += 1
                exit_day = str(trade["exit_day"])
                holding_days = int(trade["holding_days"])
                net_return = float(trade["net_return"])
                if exit_day < cutoff:
                    train_trades += 1
                    for live in _representative_live_points(trade["path"], holding_days):
                        if str(live["day"]) >= cutoff:
                            continue
                        model.add_observation(
                            history,
                            elapsed_days=int(live["elapsed_days"]),
                            unrealized_return=float(live["unrealized_return"]),
                            final_days=holding_days,
                            final_return=net_return,
                        )
                        train_samples += 1
                history.append((holding_days, net_return))
        if not train_samples:
            raise EvaluationError(
                f"학습 거래 표본이 없습니다 (청산일 < {cutoff})"
            )

        validation = self._score_sequence_split(
            model,
            series_list,
            cfg=cfg,
            threshold=threshold,
            start=self.cutoff,
            end=self.val_end,
        )
        holdout = self._score_sequence_split(
            model,
            series_list,
            cfg=cfg,
            threshold=threshold,
            start=self.val_end,
            end=None,
        )
        if not validation["samples"]:
            raise EvaluationError(
                f"검증 거래 표본이 없습니다 ({self.cutoff} <= 관측일 < {self.val_end})"
            )
        if not holdout["samples"]:
            raise EvaluationError(f"홀드아웃 거래 표본이 없습니다 (관측일 >= {self.val_end})")
        return model, {
            "total_trades": total_trades,
            "train_trades": train_trades,
            "train_samples": train_samples,
            "val_samples": validation["samples"],
            "val_mean_log_probability": validation["mean_log_probability"],
            "val_mean_negative_log_likelihood": -validation["mean_log_probability"],
            "holdout_samples": holdout["samples"],
            "holdout_mean_log_probability": holdout["mean_log_probability"],
            "holdout_mean_negative_log_likelihood": -holdout["mean_log_probability"],
            "cutoff": self.cutoff,
            "val_end": self.val_end,
            "max_holding_days": MAX_DURATION,
            "sequence_scope": "per_ticker",
            "trade_generation_policy": BASELINE_POLICY_CONFIG,
        }

    def _score_sequence_split(
        self,
        model: SequenceOutcomeModel,
        series_list: list[PolicySeries],
        *,
        cfg: Mapping[str, Any],
        threshold: float,
        start: str,
        end: str | None,
    ) -> dict[str, Any]:
        log_probabilities: list[float] = []
        for series in series_list:
            history: list[tuple[int, float]] = []
            for trade in iter_chronological_trades(series, cfg=cfg, threshold=threshold):
                exit_day = str(trade["exit_day"])
                target_in_range = exit_day >= start and (end is None or exit_day < end)
                if target_in_range:
                    for live in _representative_live_points(
                        trade["path"], int(trade["holding_days"])
                    ):
                        observed_day = str(live["day"])
                        if observed_day < start or (end is not None and observed_day >= end):
                            continue
                        log_probabilities.append(
                            model.log_probability(
                                history,
                                elapsed_days=int(live["elapsed_days"]),
                                unrealized_return=float(live["unrealized_return"]),
                                final_days=int(trade["holding_days"]),
                                final_return=float(trade["net_return"]),
                            )
                        )
                history.append((int(trade["holding_days"]), float(trade["net_return"])))
        return {
            "samples": len(log_probabilities),
            "mean_log_probability": (
                float(np.mean(log_probabilities)) if log_probabilities else float("nan")
            ),
        }

    def _evaluate_sequence(
        self,
        proposal: dict[str, Any],
        work_dir: Path,
    ) -> EvaluationResult:
        series_list, cfg, threshold = self._sequence_inputs()
        model, metrics = self._fit_sequence_model(series_list, cfg, threshold, proposal)
        metrics = {"mode": MODE_SEQUENCE, **metrics, "order": model.order, "smoothing": model.smoothing}
        summary = (
            f"[타이밍 시퀀스 모델] 종목별 완료 거래 {metrics['total_trades']}건\n"
            f"- 학습 prefix {metrics['train_samples']}개 / 검증 {metrics['val_samples']}개: "
            f"log P={metrics['val_mean_log_probability']:.6f}\n"
            f"- 홀드아웃 {metrics['holdout_samples']}개: "
            f"log P={metrics['holdout_mean_log_probability']:.6f}\n"
            f"- n-gram order={model.order}, smoothing={model.smoothing:g}"
        )
        work_dir.mkdir(parents=True, exist_ok=True)
        (work_dir / "sequence_model.json").write_text(
            dumps_json(model.to_dict(), indent=2) + "\n",
            encoding="utf-8",
        )
        (work_dir / "metrics.json").write_text(
            dumps_json(metrics, indent=2) + "\n",
            encoding="utf-8",
        )
        (work_dir / "evaluation.json").write_text(
            dumps_json(
                {
                    "total_trades": metrics["total_trades"],
                    "metrics": metrics,
                    "trade_generation": "fixed baseline timing_drill policy",
                },
                indent=2,
            )
            + "\n",
            encoding="utf-8",
        )
        (work_dir / "summary.txt").write_text(summary + "\n", encoding="utf-8")
        return EvaluationResult(
            metrics=metrics,
            summary=summary,
            artifacts={
                "model": "sequence_model.json",
                "metrics": "metrics.json",
                "evaluation": "evaluation.json",
                "summary": "summary.txt",
            },
        )

    # --- 모델 모드 ------------------------------------------------------------
    def _dataset_path(self) -> Path:
        return self._require_file(f"model/{DATASET_FILENAME}")

    def _dataset_feature_columns(self) -> list[str]:
        if self._feature_columns is None:
            path = self._dataset_path()
            try:
                import pyarrow.parquet as pq

                names = list(pq.ParquetFile(path).schema_arrow.names)
            except ImportError:
                frame = pd.read_parquet(path)
                names = list(frame.columns)
            except Exception as exc:
                raise EvaluationError(f"데이터셋 스키마 조회 실패: {path}: {exc}") from exc
            features = [str(c) for c in names if str(c) not in EXCLUDED_DATASET_COLUMNS]
            if not features:
                raise EvaluationError(f"데이터셋에 피처 컬럼이 없습니다: {path}")
            self._feature_columns = features
        return self._feature_columns

    def _load_dataset(self) -> tuple[pd.DataFrame, dict[str, np.ndarray]]:
        if self._dataset is None or self._dataset_arrays is None:
            path = self._dataset_path()
            try:
                frame = pd.read_parquet(path)
            except Exception as exc:
                raise EvaluationError(f"데이터셋 로드 실패: {path}: {exc}") from exc
            required = {"date", "fut_ret_20d_net", "label_profit_20d", "fut_ret_5d"}
            missing = sorted(required - set(frame.columns))
            if missing:
                raise EvaluationError(f"데이터셋 필수 컬럼 누락: {missing}")
            feature_columns = self._dataset_feature_columns()
            missing_features = [c for c in feature_columns if c not in frame.columns]
            if missing_features:
                raise EvaluationError(f"데이터셋 피처 컬럼 누락: {missing_features[:5]}")
            dates = pd.to_datetime(frame["date"], errors="coerce")
            day = dates.to_numpy(dtype="datetime64[D]").astype(np.int64)
            fut20 = pd.to_numeric(frame["fut_ret_20d_net"], errors="coerce").to_numpy(
                dtype=np.float64
            )
            fut5 = pd.to_numeric(frame["fut_ret_5d"], errors="coerce").to_numpy(dtype=np.float64)
            net5 = (1.0 + fut5) * (1.0 - ROUNDTRIP_COST) - 1.0
            label20 = pd.to_numeric(frame["label_profit_20d"], errors="coerce").to_numpy(
                dtype=np.float64
            )
            label5 = np.where(np.isfinite(net5), (net5 > 0).astype(np.float64), np.nan)
            arrays = {
                "day": day,
                "fut20": fut20,
                "net5": net5,
                "label20": label20,
                "label5": label5,
            }
            self._dataset = frame
            self._dataset_arrays = arrays
            if self._feature_columns is None:
                self._feature_columns = feature_columns
        return self._dataset, self._dataset_arrays

    def _validate_model_proposal(self, proposal: Mapping[str, Any]) -> dict[str, Any]:
        allowed_top = {"label", "features", "top_quantile", "params", "feature_code"}
        unknown = set(proposal) - allowed_top
        if unknown:
            raise ProposalError(f"모델 제안에 허용되지 않은 키가 있습니다: {sorted(unknown)}")
        feature_columns = self._dataset_feature_columns()
        feature_code = validate_feature_code(
            proposal.get("feature_code"),
            base_features=feature_columns,
            reserved_names=sorted(EXCLUDED_DATASET_COLUMNS),
        )
        feature_set = set(feature_columns) | set(feature_code)
        label_raw = proposal.get("label", "label_profit_20d")
        if label_raw not in LABELS:
            raise ProposalError(f"label은 {LABELS} 중 하나여야 합니다: {label_raw!r}")
        if "features" not in proposal:
            raise ProposalError("features 목록이 필요합니다")
        raw_features = proposal["features"]
        if not isinstance(raw_features, list) or not raw_features:
            raise ProposalError("features는 비어 있지 않은 문자열 리스트여야 합니다")
        features: list[str] = []
        seen: set[str] = set()
        for item in raw_features:
            if not isinstance(item, str) or not item.strip():
                raise ProposalError(f"features 항목은 비어 있지 않은 문자열이어야 합니다: {item!r}")
            name = item.strip()
            if name in seen:
                raise ProposalError(f"features에 중복 컬럼이 있습니다: {name!r}")
            if name not in feature_set:
                raise ProposalError(
                    f"features에 알 수 없는 컬럼이 있습니다: {name!r} "
                    f"(허용 {len(feature_columns)}개 중)"
                )
            seen.add(name)
            features.append(name)
        low, high = TOP_QUANTILE_BOUNDS
        top_raw = proposal.get("top_quantile", 0.20)
        top_quantile = _as_float(top_raw, "top_quantile", low, high)
        raw_params = proposal.get("params", {})
        if not isinstance(raw_params, Mapping):
            raise ProposalError("params는 객체(딕셔너리)여야 합니다")
        unknown_params = set(raw_params) - set(DEFAULT_MODEL_PARAMS)
        if unknown_params:
            raise ProposalError(
                f"params에 허용되지 않은 키가 있습니다: {sorted(unknown_params)}"
            )
        merged = {**DEFAULT_MODEL_PARAMS, **raw_params}
        n_estimators = _as_int(
            merged["n_estimators"], "n_estimators", 10, int(self.max_estimators)
        )
        learning_low, learning_high = MODEL_PARAM_BOUNDS["learning_rate"]
        learning_rate = _as_float(
            merged["learning_rate"], "learning_rate", learning_low, learning_high
        )
        leaves_low, leaves_high = MODEL_PARAM_BOUNDS["num_leaves"]
        num_leaves = _as_int(merged["num_leaves"], "num_leaves", int(leaves_low), int(leaves_high))
        sub_low, sub_high = MODEL_PARAM_BOUNDS["subsample"]
        subsample = _as_float(merged["subsample"], "subsample", sub_low, sub_high)
        col_low, col_high = MODEL_PARAM_BOUNDS["colsample_bytree"]
        colsample_bytree = _as_float(
            merged["colsample_bytree"], "colsample_bytree", col_low, col_high
        )
        child_low, child_high = MODEL_PARAM_BOUNDS["min_child_samples"]
        min_child_samples = _as_int(
            merged["min_child_samples"], "min_child_samples", int(child_low), int(child_high)
        )
        lambda_low, lambda_high = MODEL_PARAM_BOUNDS["reg_lambda"]
        reg_lambda = _as_float(merged["reg_lambda"], "reg_lambda", lambda_low, lambda_high)
        seed_low, seed_high = MODEL_PARAM_BOUNDS["seed"]
        seed = _as_int(merged["seed"], "seed", int(seed_low), int(seed_high))
        normalized: dict[str, Any] = {
            "label": str(label_raw),
            "features": features,
            "top_quantile": top_quantile,
            "params": {
                "n_estimators": n_estimators,
                "learning_rate": learning_rate,
                "num_leaves": num_leaves,
                "subsample": subsample,
                "colsample_bytree": colsample_bytree,
                "min_child_samples": min_child_samples,
                "reg_lambda": reg_lambda,
                "seed": seed,
            },
        }
        if feature_code:
            normalized["feature_code"] = feature_code
        return normalized

    def _validate_sequence_proposal(self, proposal: Mapping[str, Any]) -> dict[str, Any]:
        unknown = set(proposal) - {"order", "smoothing"}
        if unknown:
            raise ProposalError(f"시퀀스 제안에 허용되지 않은 키가 있습니다: {sorted(unknown)}")
        order = _as_int(proposal.get("order", 4), "order", 1, MAX_ORDER)
        smoothing = _as_float(proposal.get("smoothing", 0.5), "smoothing", 0.01, 10.0)
        return {"order": order, "smoothing": smoothing}

    def _spy_forward_net(self, sample_days: np.ndarray, horizon: int) -> tuple[np.ndarray, np.ndarray]:
        if self._spy_days is None or self._spy_close is None:
            self._load_spy()
        assert self._spy_days is not None and self._spy_close is not None
        spy_days = self._spy_days
        spy_close = self._spy_close
        if len(spy_days) == 0:
            return np.zeros(len(sample_days), dtype=bool), np.full(len(sample_days), np.nan)
        sidx = np.searchsorted(spy_days, sample_days, side="right") - 1
        clipped = np.clip(sidx, 0, len(spy_days) - 1)
        valid = (sidx >= 0) & (sidx + horizon < len(spy_days)) & (spy_close[clipped] > 0)
        spy_net = np.full(len(sample_days), np.nan, dtype=np.float64)
        if valid.any():
            base = spy_close[clipped[valid]]
            future = spy_close[clipped[valid] + horizon]
            spy_net[valid] = (future / base) * (1.0 - ROUNDTRIP_COST) - 1.0
        valid &= np.isfinite(spy_net) & (np.abs(spy_net) <= 2.0)
        return valid, spy_net

    def _evaluate_model(self, proposal: dict[str, Any], work_dir: Path) -> EvaluationResult:
        import lightgbm as lgb

        frame, arrays = self._load_dataset()
        features: list[str] = proposal["features"]
        label = proposal["label"]
        params = proposal["params"]
        top_quantile = float(proposal["top_quantile"])
        feature_columns = self._dataset_feature_columns()
        feature_code = dict(proposal.get("feature_code") or {})
        derived_names = set(feature_code)
        missing = [
            name
            for name in features
            if not (
                (name in feature_columns and name in frame.columns)
                or name in derived_names
            )
        ]
        if missing:
            raise EvaluationError(f"데이터셋에 없는 피처입니다: {missing[:5]}")

        eval_frame = frame
        if feature_code:
            try:
                eval_frame = apply_feature_code(
                    frame,
                    feature_code,
                    base_features=feature_columns,
                    reserved_names=sorted(EXCLUDED_DATASET_COLUMNS),
                )
            except ProposalError as exc:
                raise EvaluationError(f"feature_code 적용 실패: {exc}") from exc
            missing_derived = [name for name in features if name not in eval_frame.columns]
            if missing_derived:
                raise EvaluationError(
                    f"파생 피처 생성 후 누락된 컬럼입니다: {missing_derived[:5]}"
                )

        day = arrays["day"]
        fut20 = arrays["fut20"]
        net5 = arrays["net5"]
        if label == "label_profit_20d":
            y_all = arrays["label20"]
            net_all = fut20
            horizon = 20
        else:
            y_all = arrays["label5"]
            net_all = net5
            horizon = 5

        cutoff_day = _day_int(self.cutoff)
        val_end_day = _day_int(self.val_end)
        finite_y = np.isfinite(y_all)
        train_mask = (day < cutoff_day) & finite_y
        val_mask = (day >= cutoff_day) & (day < val_end_day) & finite_y
        holdout_mask = (day >= val_end_day) & finite_y
        train_pos = np.flatnonzero(train_mask)
        val_pos = np.flatnonzero(val_mask)
        holdout_pos = np.flatnonzero(holdout_mask)
        if len(train_pos) == 0:
            raise EvaluationError("학습 구간 행이 없습니다")
        if len(val_pos) == 0 or len(holdout_pos) == 0:
            raise EvaluationError("검증/홀드아웃 구간 행이 없습니다")

        clean = (
            np.isfinite(fut20)
            & np.isfinite(net5)
            & np.isfinite(y_all)
            & (np.abs(fut20) <= 5.0)
            & (np.abs(net5) <= 2.0)
        )

        def _eligible(pos: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
            clean_pos = pos[clean[pos]]
            if len(clean_pos) == 0:
                return clean_pos, np.array([], dtype=bool)
            valid_spy, spy_net = self._spy_forward_net(day[clean_pos], horizon)
            return clean_pos[valid_spy], spy_net[valid_spy]

        def _cap_rows(pos: np.ndarray, cap: int, seed: int) -> np.ndarray:
            if cap and len(pos) > cap:
                rng = np.random.default_rng(seed)
                picked = np.sort(rng.choice(len(pos), size=cap, replace=False))
                return pos[picked]
            return pos

        val_eligible, val_spy = _eligible(val_pos)
        hold_eligible, hold_spy = _eligible(holdout_pos)
        if len(val_eligible) == 0 or len(hold_eligible) == 0:
            raise EvaluationError("SPY 정렬 후 검증/홀드아웃 유효 행이 없습니다")

        train_used = _cap_rows(train_pos, self.max_train_rows, _TRAIN_SAMPLE_SEED)
        val_used = _cap_rows(val_eligible, self.max_val_rows, _VAL_SAMPLE_SEED)
        val_spy_used = val_spy[np.isin(val_eligible, val_used)]
        hold_used = _cap_rows(hold_eligible, self.max_holdout_rows, _HOLDOUT_SAMPLE_SEED)
        hold_spy_used = hold_spy[np.isin(hold_eligible, hold_used)]

        def _matrix(rows: np.ndarray) -> np.ndarray:
            try:
                return eval_frame.iloc[rows][features].to_numpy(dtype=np.float32)
            except (KeyError, TypeError, ValueError) as exc:
                raise EvaluationError(f"학습/평가 행렬 구성 실패: {exc}") from exc

        try:
            x_train = _matrix(train_used)
            y_train = y_all[train_used].astype(int)
            x_hold = _matrix(hold_used)
        except EvaluationError:
            raise

        subsample = float(params["subsample"])
        effective_params = {
            "n_estimators": int(params["n_estimators"]),
            "learning_rate": float(params["learning_rate"]),
            "num_leaves": int(params["num_leaves"]),
            "subsample": subsample,
            "subsample_freq": 1 if subsample < 1.0 else 0,
            "colsample_bytree": float(params["colsample_bytree"]),
            "min_child_samples": int(params["min_child_samples"]),
            "reg_lambda": float(params["reg_lambda"]),
            "random_state": int(params["seed"]),
            "n_jobs": self.n_jobs,
            "verbose": -1,
        }
        try:
            clf = lgb.LGBMClassifier(**effective_params)
            clf.fit(x_train, y_train)
            prob_hold = np.asarray(clf.predict_proba(x_hold)[:, 1], dtype=np.float64)
        except Exception as exc:
            raise EvaluationError(f"LightGBM 학습/평가 실패: {exc}") from exc

        # 검증 지표는 [cutoff, val_end) 구간의 expanding walk-forward OOF 예측으로 계산한다.
        val_days = day[val_used]
        unique_val_days = np.unique(val_days)
        planned_folds = min(self.walk_forward_folds, int(len(unique_val_days)))
        oof_prob = np.full(len(val_used), np.nan, dtype=np.float64)
        fold_results: list[dict[str, Any]] = []
        if planned_folds > 0:
            for fold_index, bucket in enumerate(np.array_split(unique_val_days, planned_folds)):
                lo_day = int(bucket[0])
                hi_day = int(bucket[-1])
                fold_mask = (val_days >= lo_day) & (val_days <= hi_day)
                if not fold_mask.any():
                    continue
                fold_val = val_used[fold_mask]
                fold_spy = val_spy_used[fold_mask]
                train_before_day = cutoff_day if fold_index == 0 else lo_day
                fold_train_pos = np.flatnonzero((day < train_before_day) & finite_y)
                if len(fold_train_pos) == 0:
                    raise EvaluationError(
                        f"walk-forward fold {fold_index} 학습 행이 없습니다"
                    )
                fold_train_used = _cap_rows(
                    fold_train_pos,
                    self.max_train_rows,
                    _TRAIN_SAMPLE_SEED + fold_index,
                )
                x_fold_train = _matrix(fold_train_used)
                x_fold_val = _matrix(fold_val)
                if fold_index == 0:
                    fold_clf = clf
                else:
                    try:
                        fold_clf = lgb.LGBMClassifier(**effective_params)
                        fold_clf.fit(x_fold_train, y_all[fold_train_used].astype(int))
                    except Exception as exc:
                        raise EvaluationError(
                            f"walk-forward fold {fold_index} LightGBM 학습 실패: {exc}"
                        ) from exc
                try:
                    fold_prob = np.asarray(
                        fold_clf.predict_proba(x_fold_val)[:, 1], dtype=np.float64
                    )
                except Exception as exc:
                    raise EvaluationError(
                        f"walk-forward fold {fold_index} 예측 실패: {exc}"
                    ) from exc
                oof_prob[fold_mask] = fold_prob
                fold_metrics = _split_metrics(
                    y_all[fold_val],
                    fold_prob,
                    net_all[fold_val],
                    fold_spy,
                    top_quantile,
                )
                fold_results.append(
                    {
                        "fold": fold_index,
                        "train_before": (
                            self.cutoff if fold_index == 0 else _day_label(lo_day)
                        ),
                        "val_start": _day_label(lo_day),
                        "val_end": _day_label(hi_day),
                        "train_rows_used": int(len(fold_train_used)),
                        "n": fold_metrics["n"],
                        "auc": fold_metrics["auc"],
                        "brier": fold_metrics["brier"],
                        "top_mean_excess_pct": fold_metrics["top_mean_excess_pct"],
                        "metrics": fold_metrics,
                    }
                )
        if not fold_results:
            raise EvaluationError("walk-forward 검증 fold를 구성하지 못했습니다")
        if not np.isfinite(oof_prob).all():
            raise EvaluationError("walk-forward OOF 예측이 일부 누락되었습니다")

        val_metrics = _split_metrics(
            y_all[val_used],
            oof_prob,
            net_all[val_used],
            val_spy_used,
            top_quantile,
        )
        hold_metrics = _split_metrics(
            y_all[hold_used],
            prob_hold,
            net_all[hold_used],
            hold_spy_used,
            top_quantile,
        )
        metrics: dict[str, Any] = {
            "mode": MODE_MODEL,
            "label": label,
            "horizon_days": horizon,
            "features_n": len(features),
            "params": params,
            "top_quantile": top_quantile,
            "cutoff": self.cutoff,
            "val_end": self.val_end,
            "train_rows": int(len(train_pos)),
            "train_rows_used": int(len(train_used)),
            "val_rows_eligible": int(len(val_eligible)),
            "val_rows_used": int(len(val_used)),
            "holdout_rows_eligible": int(len(hold_eligible)),
            "holdout_rows_used": int(len(hold_used)),
        }
        for prefix, split_metrics in (("val", val_metrics), ("holdout", hold_metrics)):
            for key, value in split_metrics.items():
                metrics[f"{prefix}_{key}"] = value
        for key, value in val_metrics.items():
            metrics[f"walk_forward_{key}"] = value
        metrics["walk_forward_folds"] = int(self.walk_forward_folds)
        metrics["walk_forward_folds_completed"] = int(len(fold_results))
        for fold_result in fold_results:
            fold_idx = int(fold_result["fold"])
            for key, value in fold_result["metrics"].items():
                metrics[f"walk_forward_fold_{fold_idx}_{key}"] = value

        summary = (
            f"[타이밍 모델] label={label}({horizon}일) features={len(features)} "
            f"trees={params['n_estimators']} lr={params['learning_rate']} leaves={params['num_leaves']} "
            f"top_q={top_quantile:.2f}\n"
            f"- 검증(walk-forward OOF {self.cutoff}~{self.val_end}, "
            f"folds={len(fold_results)}/{self.walk_forward_folds}, n={val_metrics['n']}): "
            f"AUC={val_metrics['auc']}, Brier={val_metrics['brier']}, "
            f"top_mean_net={val_metrics['top_mean_net_pct']}%, "
            f"top_mean_excess={val_metrics['top_mean_excess_pct']}%, "
            f"excess_win={val_metrics['top_excess_win_rate']}\n"
            f"- 홀드아웃({self.val_end}~, n={hold_metrics['n']}): "
            f"AUC={hold_metrics['auc']}, Brier={hold_metrics['brier']}, "
            f"top_mean_net={hold_metrics['top_mean_net_pct']}%, "
            f"top_mean_excess={hold_metrics['top_mean_excess_pct']}%, "
            f"excess_win={hold_metrics['top_excess_win_rate']}"
        )
        work_dir.mkdir(parents=True, exist_ok=True)
        model_path = work_dir / "model.txt"
        try:
            clf.booster_.save_model(str(model_path))
        except Exception as exc:
            raise EvaluationError(f"LightGBM 모델 저장 실패: {exc}") from exc
        metadata = {
            "project": self.name,
            "mode": MODE_MODEL,
            "created_at": utc_now(),
            "proposal": proposal,
            "scoring_policy": {
                "primary_metric": "val_top_mean_excess_pct",
                "min_delta": self.scoring_policy().min_delta,
            },
            "split": {
                "train": f"date < {self.cutoff}",
                "val": f"{self.cutoff} <= date < {self.val_end}",
                "holdout": f"date >= {self.val_end}",
            },
            "rows": {
                "train": int(len(train_pos)),
                "train_used": int(len(train_used)),
                "val_eligible": int(len(val_eligible)),
                "val_used": int(len(val_used)),
                "holdout_eligible": int(len(hold_eligible)),
                "holdout_used": int(len(hold_used)),
            },
            "feature_columns": features,
            "effective_params": effective_params,
            "lightgbm_version": str(getattr(lgb, "__version__", "unknown")),
            "model_file": "model.txt",
            "walk_forward": {
                "method": "expanding_oof",
                "folds": int(self.walk_forward_folds),
                "folds_completed": int(len(fold_results)),
                "n": int(val_metrics["n"]),
                "auc": val_metrics["auc"],
                "brier": val_metrics["brier"],
                "top_mean_excess_pct": val_metrics["top_mean_excess_pct"],
                "top_excess_win_rate": val_metrics["top_excess_win_rate"],
                "fold_results": fold_results,
            },
            "metrics": metrics,
        }
        if feature_code:
            metadata["feature_code"] = dict(feature_code)
        (work_dir / "metadata.json").write_text(
            dumps_json(metadata, indent=2) + "\n", encoding="utf-8"
        )
        (work_dir / "metrics.json").write_text(
            dumps_json(metrics, indent=2) + "\n", encoding="utf-8"
        )
        (work_dir / "summary.txt").write_text(summary + "\n", encoding="utf-8")
        return EvaluationResult(
            metrics=metrics,
            summary=summary,
            artifacts={
                "model": "model.txt",
                "metadata": "metadata.json",
                "metrics": "metrics.json",
                "summary": "summary.txt",
            },
        )

    # --- 공개 API -------------------------------------------------------------
    def validate_proposal(self, proposal: Mapping[str, Any]) -> dict[str, Any]:
        if not isinstance(proposal, Mapping):
            raise ProposalError("proposal은 객체(딕셔너리)여야 합니다")
        if self.mode == MODE_POLICY:
            return self._validate_policy_proposal(proposal)
        if self.mode == MODE_SEQUENCE:
            return self._validate_sequence_proposal(proposal)
        return self._validate_model_proposal(proposal)

    def proposal_guidance(self) -> str:
        policy = self.scoring_policy()
        guard_text = ", ".join(
            f"{g.metric} 악화 ≤ {g.max_regression:g}" for g in policy.guardrails
        )
        if self.mode == MODE_POLICY:
            models = self._available_cache_models()
            models_text = ", ".join(models)
            return "\n".join(
                [
                    "[정책 제안 스키마]",
                    '{"cache_model": "<캐시 모델 키>", "policy": {"sell_streak": int, '
                    '"min_hold": int, "exp_gate": bool, "exp_min": float, "momentum_only": bool, '
                    '"min_seg_days": int, "trail_pct": null|float, "sell_thr": float, "q": float}}',
                    f"- cache_model 허용값: {models_text}",
                    "- policy 범위: sell_streak 1..12, min_hold 0..60, exp_gate true/false, "
                    "exp_min -0.2..0.2, momentum_only true/false, min_seg_days 0..60, "
                    "trail_pct null 또는 0.02..0.5, sell_thr 0.05..0.95, q 0.35..0.98",
                    "- q는 cutoff 이전 학습 구간 확률 표본([::7])의 분위수로 매 평가마다 계산된다.",
                    "- 평가는 120봉 에피소드, 목표 2500일, 슬리피지 ±0.5%, -8% 손절/+25% 익절/60봉 "
                    "만료, sell_thr 미만 또는 exp<-0.02 3봉 연속 약세 매도 규칙을 따른다.",
                    f"- 전체 평가: cutoff={self.cutoff}~, 시드 {self.policy_seeds}개(오프셋 {FULL_SEED_OFFSET}), "
                    f"후반 평가: eval_start={self.eval_start}~, 시드 {self.late_seeds}개 "
                    f"(오프셋 {LATE_SEED_OFFSET}).",
                    f"- 승격 게이트: 주 지표 {policy.primary_metric}가 챔피언 대비 "
                    f"+{policy.min_delta:g} 이상 개선되고 가드레일({guard_text})을 통과해야 한다.",
                    "- 테스트/후반 구간에 맞춘 규칙 과적합을 피하고, 챔피언과 최근 실패 기록을 참고해 "
                    "새로운 정책 조합을 제안하라.",
                ]
            )
        if self.mode == MODE_SEQUENCE:
            return "\n".join(
                [
                    "[종목별 타이밍 결과 시퀀스 모델 제안 스키마]",
                    '{"order": int, "smoothing": float}',
                    "- 로컬 확률 시퀀스 모델이 완료 거래 토큰의 다음 분포를 학습하며, "
                    "LLM은 학습 설정만 제안한다.",
                    "- 입력 쌍은 종목별 시간순 `(총 보유 거래일, 순수익률)`이다. "
                    "가격 이력으로 고정 기본 정책 거래를 만들고, 진행 중 거래는 보유 경과일과 "
                    "미실현 수익률을 prefix로 사용한다.",
                    "- 반환 기간은 1..60 거래일, 순수익률은 0.1%포인트 단위 및 상·하단 꼬리 토큰이다.",
                    "- order 범위 1..16, smoothing 0.01..10.0. 전체 데이터는 학습에 사용하며 "
                    "가장 긴 문맥부터 짧은 문맥으로 확률을 보간한다.",
                    f"- 학습 청산일 < {self.cutoff}, 검증 관측일 [{self.cutoff}, {self.val_end}), "
                    f"잠금 홀드아웃 관측일 >= {self.val_end}.",
                    "- 주 지표는 검증 쌍의 평균 로그 확률이며, 높을수록 좋다. "
                    "홀드아웃 결과로 설정을 직접 튜닝하지 말라.",
                    "- 데이터는 분석·연구 전용이며 주문을 실행하지 않는다.",
                ]
            )
        feature_columns = self._dataset_feature_columns()
        cap_note = (
            f"학습/검증/홀드아웃 표본 상한: {self.max_train_rows or '전체'}/"
            f"{self.max_val_rows or '전체'}/{self.max_holdout_rows or '전체'} (고정 표본 시드)"
        )
        return "\n".join(
            [
                "[모델 제안 스키마]",
                '{"label": "label_profit_20d" | "label_profit_5d", "features": ["피처", ...], '
                '"top_quantile": float, "params": {"n_estimators": int, "learning_rate": float, '
                '"num_leaves": int, "subsample": float, "colsample_bytree": float, '
                '"min_child_samples": int, "reg_lambda": float, "seed": int}, '
                '"feature_code": {"새_피처명": "수식 문자열"}}',
                f"- features는 아래 {len(feature_columns)}개 데이터셋 피처와 feature_code로 만든 파생 피처의 비어 있지 않은 중복 없는 부분집합:",
                "  " + ", ".join(feature_columns),
                '- feature_code는 선택 사항이며 `{"새_피처명": "수식"}` 최대 8개까지 정의할 수 있다. '
                "파생 피처명은 기존 피처/예약 열 이름과 겹칠 수 없고, 정의한 파생 피처명을 features에 넣을 수 있다.",
                "- feature_code 수식에는 기준 피처 열, 허용 함수(abs, sign, log, log1p, sqrt, tanh, clip, "
                "minimum, maximum, where), np, Series 메서드(abs, between, clip, diff, ewm, expanding, fillna, "
                "rolling, shift, pct_change, mean, std, sum, min, max, median, rank, clip 등)만 쓸 수 있다. "
                "import/lambda/속성 남용/dunder/inplace/문자열 상수는 금지된다.",
                "- 미래 정보 누수 차단: shift/diff 기간은 0 이상, pct_change 기간은 1 이상이어야 하며 "
                "rolling/expanding 창은 리터럴 정수여야 한다. inf 결과는 NaN으로 정리된다.",
                "- label_profit_5d는 fut_ret_5d에서 왕복비용 1.05%를 차감한 순수익>0 라벨이다.",
                "- top_quantile 범위 0.05..0.30 (상위 분위수 선택 비율, 기본 0.20).",
                f"- params 범위: n_estimators 10..{self.max_estimators}, learning_rate 0.005..0.2, "
                "num_leaves 3..255, subsample 0.3..1.0, colsample_bytree 0.3..1.0, "
                "min_child_samples 5..500, reg_lambda 0..50, seed 0..1000000 (생략 시 기본값 사용).",
                f"- 분할: 학습 date < {self.cutoff}, 검증 [{self.cutoff}, {self.val_end}), "
                f"홀드아웃 >= {self.val_end}. {cap_note}.",
                f"- 검증(val_*)은 [{self.cutoff}, {self.val_end}) 구간을 expanding walk-forward "
                f"{self.walk_forward_folds}개 fold OOF 예측으로 계산한다. 최종 모델은 cutoff 이전 데이터로 "
                "학습하고, 잠금 홀드아웃은 최종 확인용으로만 쓰므로 홀드아웃 수치를 튜닝에 쓰지 말라.",
                "- 지표는 이상치(|20일 순수익|>500% 또는 |5일 순수익|>200%) 제외 후 "
                "AUC/Brier, 상위 분위수의 실현 순수익과 동일기간 SPY 순수익 대비 초과수익/승률.",
                f"- 승격 게이트: 주 지표 {policy.primary_metric}가 챔피언 대비 "
                f"+{policy.min_delta:g} 이상 개선되고 가드레일({guard_text})을 통과해야 한다.",
                "- 검증/홀드아웃을 직접 튜닝 타깃으로 삼지 말고, 일반화 가능한 피처·정규화 조합을 제안하라.",
            ]
        )

    def evaluate(self, proposal: dict[str, Any], work_dir: Path) -> EvaluationResult:
        normalized = self.validate_proposal(proposal)
        work_path = Path(work_dir)
        if self.mode == MODE_POLICY:
            return self._evaluate_policy(normalized, work_path)
        if self.mode == MODE_SEQUENCE:
            return self._evaluate_sequence(normalized, work_path)
        return self._evaluate_model(normalized, work_path)


__all__ = [
    "BASELINE_MODEL_FEATURES",
    "BASELINE_POLICY_CONFIG",
    "BASELINE_POLICY_MODEL",
    "DEFAULT_MODEL_FEATURES",
    "DEFAULT_MODEL_PARAMS",
    "MODE_CHOICES",
    "TimingDrillAdapter",
    "resolve_timing_data_dir",
]
