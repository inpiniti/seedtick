"""AI 플레이어 — 오프라인 학습 모델(scripts/timing_model)로 타이밍 드릴을 플레이한다.

모델 산출물(pickle)은 용량 때문에 git에 올리지 않으며 환경변수 TIMING_MODEL_PATH로 찾는다.
기본 경로는 reportist-analyzer/data/timing_model/model/timing_lgbm.pkl 이고,
없거나 의존성(pandas/lightgbm)이 없으면 AiModelUnavailableError(503)로 우아하게 실패한다.
프론트/브라우저에서는 모델을 실행하지 않고, 서버가 보이는 봉만으로 판단해 결정한다.
"""
from __future__ import annotations

import os
import pickle
import sys
from dataclasses import dataclass
from pathlib import Path

from app.domains.timing.errors import AiModelUnavailableError

ANALYZER_ROOT = Path(__file__).resolve().parents[3]
_FEATURES_DIR = ANALYZER_ROOT / "scripts" / "timing_model"
DEFAULT_MODEL_PATH = ANALYZER_ROOT / "data" / "timing_model" / "model" / "timing_lgbm.pkl"

SELL_PROB_THRESHOLD = 0.42
SELL_EXPECTED_RET_THRESHOLD = -0.02
STOP_LOSS_PCT = -8.0
TAKE_PROFIT_PCT = 25.0
MAX_HOLD_BARS = 60


@dataclass
class AiModelBundle:
    classifier: object
    regressor: object
    feature_columns: list[str]
    buy_prob_threshold: float


_bundle: AiModelBundle | None = None
_score_cache: dict[str, tuple[int, float, float]] = {}


def model_path() -> Path:
    override = os.environ.get("TIMING_MODEL_PATH", "").strip()
    return Path(override) if override else DEFAULT_MODEL_PATH


def reset_cache_for_tests() -> None:
    global _bundle
    _bundle = None
    _score_cache.clear()


def load_bundle() -> AiModelBundle:
    global _bundle
    if _bundle is not None:
        return _bundle
    path = model_path()
    if not path.exists():
        raise AiModelUnavailableError()
    try:
        import lightgbm  # noqa: F401  (pickle 언패킹에 필요)
        import pandas  # noqa: F401

        with path.open("rb") as fh:
            artifact = pickle.load(fh)
        _bundle = AiModelBundle(
            classifier=artifact["classifier"],
            regressor=artifact["regressor"],
            feature_columns=list(artifact["feature_columns"]),
            buy_prob_threshold=float(artifact.get("buy_prob_threshold", 0.52)),
        )
    except AiModelUnavailableError:
        raise
    except Exception as exc:
        raise AiModelUnavailableError() from exc
    return _bundle


def ensure_available() -> AiModelBundle:
    return load_bundle()


def policy_action(
    prob: float,
    expected_ret: float,
    *,
    holding: bool,
    pnl_pct: float | None = None,
    held_bars: int = 0,
    buy_prob_threshold: float = 0.52,
) -> str:
    """모델 점수 + 고정 규칙으로 BUY/SELL/WAIT를 정한다 (순수 함수, 단위 테스트 대상)."""
    if holding:
        if (
            prob < SELL_PROB_THRESHOLD
            or expected_ret < SELL_EXPECTED_RET_THRESHOLD
            or (pnl_pct is not None and pnl_pct <= STOP_LOSS_PCT)
            or (pnl_pct is not None and pnl_pct >= TAKE_PROFIT_PCT)
            or held_bars >= MAX_HOLD_BARS
        ):
            return "SELL"
        return "WAIT"
    if prob >= buy_prob_threshold and expected_ret > 0:
        return "BUY"
    return "WAIT"


def _import_build_features():
    if str(_FEATURES_DIR) not in sys.path:
        sys.path.insert(0, str(_FEATURES_DIR))
    from features import build_features

    return build_features


def scores_for_bars(bars: list, cache_key: str) -> tuple[float, float]:
    """보이는 봉 전체로 마지막 봉 기준 (20일 플러스 확률, 기대 순수익률)을 반환한다.

    bars는 TimingBar 리스트. 같은 라운드/커서 반복 호출은 캐시한다
    (프론트 폴링이 봉 사이에도 ai-step을 보내기 때문).
    """
    bundle = load_bundle()
    cached = _score_cache.get(cache_key)
    if cached is not None and cached[0] == len(bars):
        return cached[1], cached[2]

    import pandas as pd

    build_features = _import_build_features()
    frame = pd.DataFrame(
        {
            "date": [bar.label for bar in bars],
            "open": [bar.open for bar in bars],
            "high": [bar.high for bar in bars],
            "low": [bar.low for bar in bars],
            "close": [bar.close for bar in bars],
            "adj_close": [bar.close for bar in bars],
            "volume": [bar.volume for bar in bars],
        }
    )
    feat = build_features(frame)
    if feat.empty:
        raise AiModelUnavailableError()
    row = feat.iloc[[-1]].reindex(columns=bundle.feature_columns, fill_value=float("nan"))
    prob = float(bundle.classifier.predict_proba(row)[0, 1])  # type: ignore[attr-defined]
    expected = float(bundle.regressor.predict(row)[0])  # type: ignore[attr-defined]
    if len(_score_cache) > 64:
        _score_cache.clear()
    _score_cache[cache_key] = (len(bars), prob, expected)
    return prob, expected
