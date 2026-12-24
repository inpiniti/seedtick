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
import math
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
RATIO_MODEL_DIR = ANALYZER_ROOT / "data" / "timing_model" / "model_ratio"
RATIO_MODEL_ID = "ratio5_lgbm"

SELL_PROB_THRESHOLD = 0.42
SELL_EXPECTED_RET_THRESHOLD = -0.02
STOP_LOSS_PCT = -8.0
TAKE_PROFIT_PCT = 25.0
MAX_HOLD_BARS = 60

# ratio5_lgbm 정책: 5일 기대수익률(%) 기준. OOS 3년 챌린지 시뮬레이션에서
# 상위 ~20% 진입(0.15%), 하위 꼬리(약 -0.20%) 3봉 연속 약신호 매도가
# 무조건 매수 베이스라인보다 우세했다. 판단 창 패스 규칙은 기존 게임과 동일.
RATIO_BUY_THRESHOLD = 0.15
RATIO_SELL_THRESHOLD = -0.20
RATIO_PASS_THRESHOLD = 0.05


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
    # isotonic 보정 breakpoints {"x_thresholds": [...], "y_thresholds": [...]}. 없으면 원본 확률 그대로.
    calibration: dict | None = None
    model_id: str = "timing_lgbm"


_rl_bundle: AiModelBundle | None = None
_rl_cache: dict[str, tuple[int, str, float]] = {}
_ratio_bundle: AiModelBundle | None = None
_ratio_detail_cache: dict[str, tuple[int, dict]] = {}


_bundle: AiModelBundle | None = None
_score_cache: dict[str, tuple[int, float, float]] = {}
_detail_cache: dict[str, tuple[int, dict]] = {}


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


def ratio_model_dir() -> Path:
    override = os.environ.get("TIMING_RATIO_MODEL_DIR", "").strip()
    return Path(override) if override else RATIO_MODEL_DIR


def selected_ai_model() -> str:
    """타이밍 게임 AI 플레이어가 쓸 모델. 기본 ratio5, TIMING_AI_MODEL=legacy면 기존 모델."""
    raw = os.environ.get("TIMING_AI_MODEL", "").strip().lower()
    if raw in ("legacy", "timing_lgbm", "lgbm"):
        return "legacy"
    return "ratio5"


def reset_cache_for_tests() -> None:
    global _bundle, _rl_bundle, _ratio_bundle
    _bundle = None
    _rl_bundle = None
    _ratio_bundle = None
    _score_cache.clear()
    _rl_cache.clear()
    _detail_cache.clear()
    _ratio_detail_cache.clear()


def load_ratio_bundle() -> AiModelBundle:
    """ratio5_lgbm(비율 캔들 20피처 5일 수익률 회귀) 번들을 로드한다."""
    global _ratio_bundle
    if _ratio_bundle is not None:
        return _ratio_bundle
    try:
        import lightgbm as lgb

        directory = ratio_model_dir()
        reg_path = directory / "reg_model.txt"
        meta_path = directory / "model_meta.json"
        if not (reg_path.exists() and meta_path.exists()):
            raise AiModelUnavailableError()
        meta = json.loads(meta_path.read_text(encoding="utf-8"))
        _ratio_bundle = AiModelBundle(
            classifier=None,
            regressor=None,
            feature_columns=list(meta["feature_columns"]),
            buy_prob_threshold=RATIO_BUY_THRESHOLD,
            booster_reg=lgb.Booster(model_file=str(reg_path)),
            kind="ratio5",
            model_id=RATIO_MODEL_ID,
        )
    except AiModelUnavailableError:
        raise
    except Exception as exc:
        logging.getLogger(__name__).exception(
            "ratio5 모델 로딩 실패 (dir=%s)", ratio_model_dir()
        )
        raise AiModelUnavailableError() from exc
    return _ratio_bundle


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
        calibration=meta.get("calibration"),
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
            calibration=artifact.get("calibration"),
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
PASS_FORCE_AFTER_BARS = 10  # 약확률(<0.45)은 5봉에 패스, 그 이상 확률도 10봉이면 패스

# 챌린지 검증에서 우세했던 정책 파라미터 (iterate_v3 sweep2/confirm2):
# 기대수익 양수 게이트 + 구간 나이 3일 이상에서만 매수, 약신호 매도는 최소 보유 5봉 이후 3봉 연속일 때만.
MIN_HOLD_BARS = 5
SELL_STREAK_NEED = 3
# 라이브페이퍼 등 다른 호출부는 R2G의 구간 나이 3일 게이트를 유지한다.
BUY_MIN_SEG_DAYS = 3
# 타이밍 게임(ai_step)은 구간 나이 1일 이상으로 완화한다. 3일 게이트가 신선한 상승 전환
# 신호(seg_days 1~2)를 대량으로 걸러 1년 챌린지에서 0거래가 잦았고, 250일/2500일
# 챌린지 시뮬레이션(전체·OOS·후반기)에서 거래 수와 기대수익이 모두 개선됐다.
TIMING_BUY_MIN_SEG_DAYS = 1
# 흐름 꺾임 이익 보호(iterate_v8_exit 확정): 이익 구간에서 모델의 확률/기대수익이 약해지면
# 3봉 연속 약신호를 기다리지 않고 즉시 청산해 고점 이익 반납과 손실 전환을 줄인다.
# 최소 2봉 보유 + 2% 초과 이익에서만 작동해 진입 직후 잦은 휩쏘를 막는다.
PROFIT_PROTECT_MIN_HOLD_BARS = 2
PROFIT_PROTECT_MIN_PROFIT_PCT = 2.0


def weak_signal_now(prob: float, expected_ret: float) -> bool:
    """현재 봉이 약신호(확률 또는 기대수익 기준 미달)인지."""
    return prob < SELL_PROB_THRESHOLD or expected_ret < SELL_EXPECTED_RET_THRESHOLD


def profit_protect_due(
    prob: float,
    expected_ret: float,
    *,
    pnl_pct: float | None,
    held_bars: int,
    min_profit_pct: float = PROFIT_PROTECT_MIN_PROFIT_PCT,
    min_hold_bars: int = PROFIT_PROTECT_MIN_HOLD_BARS,
) -> bool:
    """보유 중 이익 구간에서 모델 흐름이 약해지면 즉시 이익 보호 청산할지.

    현재 봉의 prob/exp_ret만 사용한다(미래 봉 없음). 손익이 min_profit_pct를 초과하고
    보유가 min_hold_bars 이상일 때만 작동한다.
    """
    if pnl_pct is None or int(held_bars) < int(min_hold_bars):
        return False
    if float(pnl_pct) <= float(min_profit_pct):
        return False
    return weak_signal_now(prob, expected_ret)


def policy_action(
    prob: float,
    expected_ret: float,
    *,
    holding: bool,
    pnl_pct: float | None = None,
    held_bars: int = 0,
    elapsed_bars: int = 0,
    buy_prob_threshold: float = 0.4755,
    seg_days: float | None = None,
    weak_streak: int = 0,
    min_hold_bars: int = 0,
    sell_streak_need: int = 1,
    buy_exp_gate: bool = False,
    buy_min_seg_days: int = 0,
    profit_protect: bool = False,
    profit_protect_min_pct: float = PROFIT_PROTECT_MIN_PROFIT_PCT,
    profit_protect_min_hold: int = PROFIT_PROTECT_MIN_HOLD_BARS,
) -> str:
    """모델 점수 + 고정 규칙으로 BUY/SELL/PASS/WAIT를 정한다 (순수 함수, 단위 테스트 대상).

    기본값은 기존 규칙과 동일하다(확률만으로 매수, 단일봉 약신호 매도).
    게임 서버는 챌린지 검증 우세 파라미터(기대수익 게이트, 구간 나이 게이트,
    약신호 3봉 연속 + 최소 보유, 흐름 꺾임 이익 보호)를 명시 인자로 넘긴다.
    """
    if holding:
        hard_sell = (
            (pnl_pct is not None and pnl_pct <= STOP_LOSS_PCT)
            or (pnl_pct is not None and pnl_pct >= TAKE_PROFIT_PCT)
            or held_bars >= MAX_HOLD_BARS
        )
        weak_now = weak_signal_now(prob, expected_ret)
        eff_streak = max(int(weak_streak), 1) if weak_now else 0
        signal_sell = weak_now and held_bars >= min_hold_bars and eff_streak >= sell_streak_need
        profit_sell = profit_protect and profit_protect_due(
            prob,
            expected_ret,
            pnl_pct=pnl_pct,
            held_bars=held_bars,
            min_profit_pct=profit_protect_min_pct,
            min_hold_bars=profit_protect_min_hold,
        )
        if hard_sell or signal_sell or profit_sell:
            return "SELL"
        return "WAIT"
    buy_ok = prob >= buy_prob_threshold
    if buy_ok and buy_exp_gate and expected_ret <= 0:
        buy_ok = False
    if buy_ok and seg_days is not None and seg_days < buy_min_seg_days:
        buy_ok = False
    if buy_ok:
        return "BUY"
    if elapsed_bars >= PASS_FORCE_AFTER_BARS:
        return "PASS"
    if elapsed_bars >= PASS_AFTER_BARS and prob < PASS_PROB_THRESHOLD:
        return "PASS"
    return "WAIT"


def ratio_policy_action(
    pred_5d_pct: float,
    *,
    holding: bool,
    pnl_pct: float | None = None,
    held_bars: int = 0,
    elapsed_bars: int = 0,
    weak_streak: int = 0,
    buy_threshold: float = RATIO_BUY_THRESHOLD,
    sell_threshold: float = RATIO_SELL_THRESHOLD,
    pass_threshold: float = RATIO_PASS_THRESHOLD,
    min_hold_bars: int = MIN_HOLD_BARS,
    sell_streak_need: int = SELL_STREAK_NEED,
) -> str:
    """ratio5_lgbm의 5일 기대수익률(%)로 BUY/SELL/PASS/WAIT를 정한다.

    손절(-8%)·익절(+25%)·60봉 만료 하드 매도와 흐름 꺾임 이익 보호(+2% 초과,
    2봉 이상 보유, 약신호)는 기존 게임 규칙과 동일하다.
    """
    if holding:
        hard_sell = (
            (pnl_pct is not None and pnl_pct <= STOP_LOSS_PCT)
            or (pnl_pct is not None and pnl_pct >= TAKE_PROFIT_PCT)
            or held_bars >= MAX_HOLD_BARS
        )
        weak_now = pred_5d_pct < sell_threshold
        eff_streak = max(int(weak_streak), 1) if weak_now else 0
        signal_sell = (
            weak_now and held_bars >= min_hold_bars and eff_streak >= sell_streak_need
        )
        profit_sell = (
            weak_now
            and pnl_pct is not None
            and pnl_pct > PROFIT_PROTECT_MIN_PROFIT_PCT
            and held_bars >= PROFIT_PROTECT_MIN_HOLD_BARS
        )
        if hard_sell or signal_sell or profit_sell:
            return "SELL"
        return "WAIT"
    if pred_5d_pct >= buy_threshold:
        return "BUY"
    if elapsed_bars >= PASS_FORCE_AFTER_BARS:
        return "PASS"
    if elapsed_bars >= PASS_AFTER_BARS and pred_5d_pct < pass_threshold:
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


def _import_latest_ratio_features():
    if str(_FEATURES_DIR) not in sys.path:
        sys.path.insert(0, str(_FEATURES_DIR))
    from ratio_features import latest_ratio_features

    return latest_ratio_features


def _apply_calibration(bundle: AiModelBundle, prob: float) -> float:
    """isotonic breakpoints가 있으면 선형보간으로 확률을 보정한다 (없으면 항등)."""
    bp = bundle.calibration
    if not bp or not bp.get("x_thresholds") or not bp.get("y_thresholds"):
        return prob
    import numpy as np

    xs = np.asarray(bp["x_thresholds"], dtype=float)
    ys = np.asarray(bp["y_thresholds"], dtype=float)
    return float(np.clip(np.interp(prob, xs, ys), 0.0, 1.0))


def _predict_scores(bundle: AiModelBundle, row) -> tuple[float, float]:
    """네이티브 부스터가 있으면 numpy 배열로, 없으면 sklearn 래퍼(DataFrame)로 예측한다."""
    if bundle.booster_clf is not None and bundle.booster_reg is not None:
        x = row[bundle.feature_columns].to_numpy(dtype=float)
        prob = float(bundle.booster_clf.predict(x)[0])  # type: ignore[attr-defined]
        expected = float(bundle.booster_reg.predict(x)[0])  # type: ignore[attr-defined]
        return _apply_calibration(bundle, prob), expected
    prob = float(bundle.classifier.predict_proba(row)[0, 1])  # type: ignore[attr-defined]
    expected = float(bundle.regressor.predict(row)[0])  # type: ignore[attr-defined]
    return _apply_calibration(bundle, prob), expected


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


def scores_detail_for_bars(bundle: AiModelBundle, bars: list, cache_key: str) -> dict:
    """마지막 봉 점수에 구간 나이와 약신호 연속(약세 streak, 현재 봉 포함)을 더해 반환한다.

    반환 dict: {"prob", "exp_ret", "seg_days", "weak_streak"}.
    streak는 최근 3봉까지 거슬러 올라가며 prob/기대수익이 약세 기준이면 센다.
    """
    cached = _detail_cache.get(cache_key)
    if cached is not None and cached[0] == len(bars):
        return dict(cached[1])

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
    detail = _detail_from_feat(bundle, feat)
    if len(_detail_cache) > 64:
        _detail_cache.clear()
    _detail_cache[cache_key] = (len(bars), dict(detail))
    return detail


def ratio_detail_for_bars(bundle: AiModelBundle, bars: list, cache_key: str) -> dict:
    """ratio5_lgbm으로 마지막 봉 기준 5일 기대수익률(%)과 약신호 연속을 계산한다.

    가격은 보이는 봉의 종가만 쓰고(미래 봉 없음), 최근 최대 3봉까지 같은 방식으로
    예측해 약신호(< RATIO_SELL_THRESHOLD) 연속 봉 수를 센다.
    """
    cached = _ratio_detail_cache.get(cache_key)
    if cached is not None and cached[0] == len(bars):
        return dict(cached[1])
    closes = [float(bar.close) for bar in bars]
    if len(closes) < 120:
        raise AiModelUnavailableError()
    booster = bundle.booster_reg if bundle.booster_reg is not None else bundle.regressor
    if booster is None:
        raise AiModelUnavailableError()
    latest_features = _import_latest_ratio_features()
    preds: list[float] = []
    for offset in range(min(3, len(closes) - 119)):
        row = latest_features(closes[: len(closes) - offset])
        preds.append(float(booster.predict(row.reshape(1, -1))[0]))  # type: ignore[attr-defined]
    latest = preds[0]
    if not math.isfinite(latest):
        raise AiModelUnavailableError()
    weak_streak = 0
    for pred in preds:
        if pred < RATIO_SELL_THRESHOLD:
            weak_streak += 1
        else:
            break
    detail = {"pred_5d_pct": latest, "weak_streak": weak_streak}
    if len(_ratio_detail_cache) > 64:
        _ratio_detail_cache.clear()
    _ratio_detail_cache[cache_key] = (len(bars), dict(detail))
    return detail


def _detail_from_feat(bundle: AiModelBundle, feat) -> dict:
    """피처 DataFrame에서 마지막 봉 상세 점수(prob/exp_ret/seg_days/weak_streak)를 낸다."""

    def _score_at(idx: int) -> tuple[float, float]:
        row = feat.iloc[[idx]].reindex(columns=bundle.feature_columns, fill_value=float("nan"))
        return _predict_scores(bundle, row)

    last = len(feat) - 1
    prob, expected = _score_at(last)
    seg_days: float | None = None
    if "seg_days" in feat.columns:
        raw_seg = feat.iloc[last]["seg_days"]
        try:
            seg_val = float(raw_seg)
            seg_days = seg_val if seg_val == seg_val else None  # NaN 방어
        except (TypeError, ValueError):
            seg_days = None
    weak_streak = 0
    for idx in range(last, max(-1, last - 3), -1):
        p_i, e_i = (prob, expected) if idx == last else _score_at(idx)
        if p_i < SELL_PROB_THRESHOLD or e_i < SELL_EXPECTED_RET_THRESHOLD:
            weak_streak += 1
        else:
            break
    detail = {"prob": prob, "exp_ret": expected, "seg_days": seg_days, "weak_streak": weak_streak}
    # FBPA 가격 축/횡단면 랭크용 원본 지표 (없으면 None으로 둔다).
    for key in ("ret_20d", "rs_20d", "seg_cum_pct", "vol_60d"):
        raw_val = feat.iloc[last][key] if key in feat.columns else None
        try:
            f_val = float(raw_val) if raw_val is not None else None
            detail[key] = f_val if (f_val is not None and f_val == f_val) else None
        except (TypeError, ValueError):
            detail[key] = None
    return detail


def segment_sequence_for_bars(bars: list, limit: int = 5) -> list[dict]:
    """보이는 봉 종가에서 최근 부호-런 구간 시퀀스를 뽑는다 (마지막은 진행 중 구간).

    반환: [{"direction": +1/-1/0, "days": int, "cum_pct": float}, ...] 최대 limit개.
    LLM 감사 프롬프트의 '가격 구간 시퀀스' 입력에 쓴다.
    """
    closes = [float(bar.close) for bar in bars if getattr(bar, "close", None) is not None]
    closes = [c for c in closes if c > 0]
    if len(closes) < 2:
        return []
    if str(_FEATURES_DIR) not in sys.path:
        sys.path.insert(0, str(_FEATURES_DIR))
    import segments as _segments

    runs = _segments.sign_runs(closes)
    tail = runs[-max(1, int(limit)) :]
    return [
        {
            "direction": int(run.direction),
            "days": int(run.days),
            "cum_pct": round(float(run.cum_return_pct), 2),
        }
        for run in tail
    ]


def build_frame_features(frame):
    """일봉 DataFrame에서 피처 DataFrame을 만든다 (livepaper 배치 스코어링 공용)."""
    return _import_build_features()(frame, benchmark=_load_benchmark())


def load_native_bundle(directory):
    """지정 디렉토리의 네이티브 부스터 묶음을 로드한다 (없으면 None)."""
    return _load_native_bundle(Path(directory))


def detail_for_frame(bundle: AiModelBundle, frame, feat=None) -> dict:
    """일봉 DataFrame(또는 미리 계산한 피처)에서 마지막 봉 상세 점수를 반환한다 (livepaper용)."""
    if feat is None:
        feat = _import_build_features()(frame, benchmark=_load_benchmark())
    if feat.empty:
        raise AiModelUnavailableError()
    return _detail_from_feat(bundle, feat)
