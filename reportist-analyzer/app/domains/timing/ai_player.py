"""AI 플레이어 — 오프라인 학습 모델(scripts/timing_model)로 타이밍 드릴을 플레이한다.

기본 로딩은 LightGBM 네이티브 부스터 파일(clf_model.txt/reg_model.txt + model_meta.json)이다.
pickle(sklearn 래퍼)은 버전이 바뀌면 깨지기 쉬워 로컬 폴백으로만 쓴다.
모델 위치: 환경변수 TIMING_MODEL_DIR(폴더) 또는 TIMING_MODEL_PATH(폴더/파일) 우선,
기본값은 reportist-analyzer/data/timing_model/model 이다.
네이티브 파일 3종은 배포(HF Space rsync)에 포함되도록 git에 커밋해 둔다.
없거나 의존성(pandas/lightgbm)이 없으면 AiModelUnavailableError(503)로 우아하게 실패한다.
프론트/브라우저에서는 모델을 실행하지 않고, 서버가 보이는 봉만으로 판단해 결정한다.
"""
from __future__ import annotations

import json
import logging
import os
import pickle
import sys
from dataclasses import dataclass
from pathlib import Path

from app.domains.timing.errors import AiModelUnavailableError

ANALYZER_ROOT = Path(__file__).resolve().parents[3]
_FEATURES_DIR = ANALYZER_ROOT / "scripts" / "timing_model"
DEFAULT_MODEL_DIR = ANALYZER_ROOT / "data" / "timing_model" / "model"
DEFAULT_MODEL_PATH = DEFAULT_MODEL_DIR / "timing_lgbm.pkl"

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
    booster_clf: object | None = None
    booster_reg: object | None = None
    kind: str = "lgbm"
    rl_weights: dict | None = None


_rl_bundle: AiModelBundle | None = None
_rl_cache: dict[str, tuple[int, str, float]] = {}


_bundle: AiModelBundle | None = None
_score_cache: dict[str, tuple[int, float, float]] = {}


def model_path() -> Path:
    override = os.environ.get("TIMING_MODEL_PATH", "").strip()
    return Path(override) if override else DEFAULT_MODEL_PATH


def model_dir() -> Path:
    dir_override = os.environ.get("TIMING_MODEL_DIR", "").strip()
    if dir_override:
        return Path(dir_override)
    path_override = os.environ.get("TIMING_MODEL_PATH", "").strip()
    if path_override:
        return Path(path_override).parent
    return DEFAULT_MODEL_DIR


def reset_cache_for_tests() -> None:
    global _bundle, _rl_bundle
    _bundle = None
    _rl_bundle = None
    _score_cache.clear()
    _rl_cache.clear()


def load_rl_policy() -> AiModelBundle | None:
    """TIMING_AI_POLICY=rl 일 때만 RL 정책 가중치를 로드한다 (기본 OFF)."""
    global _rl_bundle
    if _rl_bundle is not None:
        return _rl_bundle
    if os.environ.get("TIMING_AI_POLICY", "").strip() != "rl":
        return None
    directory = model_dir()
    weights_path = directory / "rl_policy.npz"
    meta_path = directory / "rl_meta.json"
    if not (weights_path.exists() and meta_path.exists()):
        return None
    try:
        import numpy as np

        meta = json.loads(meta_path.read_text(encoding="utf-8"))
        loaded = np.load(weights_path)
        weights = {k: loaded[k] for k in loaded.files}
        _rl_bundle = AiModelBundle(
            classifier=None,
            regressor=None,
            feature_columns=list(meta["feature_columns"]),
            buy_prob_threshold=float(meta.get("buy_prob_threshold", 0.4755)),
            kind="rl",
            rl_weights=weights,
        )
    except Exception:
        logging.getLogger(__name__).exception("RL 정책 로딩 실패")
        return None
    return _rl_bundle


def _rl_forward(weights: dict, obs):
    import numpy as np

    h = np.maximum(obs @ weights["fc1_w"].T + weights["fc1_b"], 0.0)
    h = np.maximum(h @ weights["fc2_w"].T + weights["fc2_b"], 0.0)
    logits = h @ weights["pi_w"].T + weights["pi_b"]
    return logits


def rl_action_for_bars(
    rl_bundle: AiModelBundle,
    bars: list,
    *,
    holding: bool,
    entry_price: float,
    held_bars: int,
    elapsed_bars: int,
    cache_key: str,
) -> tuple[str, float]:
    """RL 정책으로 행동을 정한다. 반환: (BUY/SELL/PASS/WAIT, 매수 행동 확률)."""
    cached = _rl_cache.get(cache_key)
    if cached is not None and cached[0] == len(bars):
        return cached[1], cached[2]
    import numpy as np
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
    feat = build_features(frame, benchmark=_load_benchmark())
    if feat.empty:
        raise AiModelUnavailableError()
    weights = rl_bundle.rl_weights or {}
    row = feat.iloc[-1]
    raw = row[rl_bundle.feature_columns].to_numpy(dtype=float)
    raw = np.where(np.isnan(raw), 0.0, raw)
    norm = np.clip((raw - weights["obs_mean"]) / weights["obs_std"], -8.0, 8.0)
    current = float(bars[-1].close)
    unreal = float(np.log(current / entry_price)) if holding and entry_price > 0 else 0.0
    extra = np.array(
        [1.0 if holding else 0.0, unreal, held_bars / 60.0, elapsed_bars / 120.0], dtype=float
    )
    obs = np.concatenate([norm, extra])
    logits = _rl_forward(weights, obs)
    mask = np.array([True, True, False, True]) if not holding else np.array([False, True, True, False])
    masked = np.where(mask, logits, -1e9)
    action_idx = int(np.argmax(masked))
    exp_shift = np.exp(masked - masked.max())
    probs = exp_shift / exp_shift.sum()
    action = {0: "BUY", 1: "WAIT", 2: "SELL", 3: "PASS"}[action_idx]
    buy_prob = float(probs[0])
    if len(_rl_cache) > 64:
        _rl_cache.clear()
    _rl_cache[cache_key] = (len(bars), action, buy_prob)
    return action, buy_prob


def _load_native_bundle(directory: Path) -> AiModelBundle | None:
    clf_path = directory / "clf_model.txt"
    reg_path = directory / "reg_model.txt"
    meta_path = directory / "model_meta.json"
    if not (clf_path.exists() and reg_path.exists() and meta_path.exists()):
        return None
    import lightgbm as lgb

    meta = json.loads(meta_path.read_text(encoding="utf-8"))
    return AiModelBundle(
        classifier=None,
        regressor=None,
        feature_columns=list(meta["feature_columns"]),
        buy_prob_threshold=float(meta.get("buy_prob_threshold", 0.52)),
        booster_clf=lgb.Booster(model_file=str(clf_path)),
        booster_reg=lgb.Booster(model_file=str(reg_path)),
    )


def load_bundle() -> AiModelBundle:
    global _bundle
    if _bundle is not None:
        return _bundle
    try:
        import lightgbm  # noqa: F401  (네이티브/피클 로딩 공통)
        import pandas  # noqa: F401

        native = _load_native_bundle(model_dir())
        if native is not None:
            _bundle = native
            return _bundle

        path = model_path()
        if not path.exists():
            raise AiModelUnavailableError()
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
        # 배포 환경(HF)에서 원인을 로그로 확인할 수 있게 남긴다. 응답은 기존 503 메시지를 유지.
        logging.getLogger(__name__).exception("AI 모델 로딩 실패 (native_dir=%s, pickle=%s)", model_dir(), model_path())
        raise AiModelUnavailableError() from exc
    return _bundle


def ensure_available() -> AiModelBundle:
    return load_bundle()


PASS_AFTER_BARS = 5  # 판단 창: 5봉 안에 신호가 없으면 패스하고 다음 라운드로 넘어간다
PASS_PROB_THRESHOLD = 0.45
PASS_FORCE_AFTER_BARS = 5


def policy_action(
    prob: float,
    expected_ret: float,
    *,
    holding: bool,
    pnl_pct: float | None = None,
    held_bars: int = 0,
    elapsed_bars: int = 0,
    buy_prob_threshold: float = 0.4755,
) -> str:
    """모델 점수 + 고정 규칙으로 BUY/SELL/PASS/WAIT를 정한다 (순수 함수, 단위 테스트 대상).

    매수 조건은 검증 때 쓴 확률 상위 20% 규칙과 동일하게 확률만으로 정한다.
    회귀 기대값 동시조건은 분류기와 신호가 어긋나는 봉에서 매수를 과도하게 막았다.
    """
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
    if prob >= buy_prob_threshold:
        return "BUY"
    if elapsed_bars >= PASS_FORCE_AFTER_BARS:
        return "PASS"
    if elapsed_bars >= PASS_AFTER_BARS and prob < PASS_PROB_THRESHOLD:
        return "PASS"
    return "WAIT"


_benchmark_cache: object | None = None
_benchmark_loaded = False


def _load_benchmark():
    """SPY 일봉 캐시(파일 우선, 없으면 yfinance 1회 다운로드). 실패하면 None."""
    global _benchmark_cache, _benchmark_loaded
    if _benchmark_loaded:
        return _benchmark_cache
    _benchmark_loaded = True
    try:
        from pathlib import Path as _P

        cache = _P(__file__).resolve().parents[3] / "data" / "timing_model" / "spy_daily.parquet"
        if cache.exists():
            import pandas as pd

            _benchmark_cache = pd.read_parquet(cache)
            return _benchmark_cache
        import pandas as pd
        import yfinance as yf

        raw = yf.download("SPY", period="2y", interval="1d", progress=False, auto_adjust=True, timeout=15)
        if raw.empty:
            return None
        frame = raw.reset_index()
        frame.columns = [str(c[0]) if isinstance(c, tuple) else str(c) for c in frame.columns]
        _benchmark_cache = frame.rename(columns={"Date": "date", "Close": "close"})[["date", "close"]]
    except Exception:
        logging.getLogger(__name__).warning("SPY 벤치마크 로딩 실패, 상대강도 피처는 NaN으로 둡니다", exc_info=True)
        _benchmark_cache = None
    return _benchmark_cache


def _import_build_features():
    if str(_FEATURES_DIR) not in sys.path:
        sys.path.insert(0, str(_FEATURES_DIR))
    from features import build_features

    return build_features


def _predict_scores(bundle: AiModelBundle, row) -> tuple[float, float]:
    """네이티브 부스터가 있으면 numpy 배열로, 없으면 sklearn 래퍼(DataFrame)로 예측한다."""
    if bundle.booster_clf is not None and bundle.booster_reg is not None:
        x = row[bundle.feature_columns].to_numpy(dtype=float)
        prob = float(bundle.booster_clf.predict(x)[0])  # type: ignore[attr-defined]
        expected = float(bundle.booster_reg.predict(x)[0])  # type: ignore[attr-defined]
        return prob, expected
    prob = float(bundle.classifier.predict_proba(row)[0, 1])  # type: ignore[attr-defined]
    expected = float(bundle.regressor.predict(row)[0])  # type: ignore[attr-defined]
    return prob, expected


def scores_for_frame(bundle: AiModelBundle, frame, feat=None) -> tuple[float, float]:
    """일봉 DataFrame(또는 미리 계산한 피처)에서 마지막 봉 점수를 반환한다."""
    if feat is None:
        feat = _import_build_features()(frame, benchmark=_load_benchmark())
    if feat.empty:
        raise AiModelUnavailableError()
    row = feat.iloc[[-1]].reindex(columns=bundle.feature_columns, fill_value=float("nan"))
    return _predict_scores(bundle, row)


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
    feat = build_features(frame, benchmark=_load_benchmark())
    if feat.empty:
        raise AiModelUnavailableError()
    prob, expected = scores_for_frame(bundle, frame, feat)
    if len(_score_cache) > 64:
        _score_cache.clear()
    _score_cache[cache_key] = (len(bars), prob, expected)
    return prob, expected
