"""모델 로딩과 예측 실행.

지원 형식:
- lgbm_native: LightGBM Booster 텍스트 파일 (clf/reg)
- sklearn_pickle: dict{classifier, regressor} pickle 또는 단일 estimator pickle

로딩은 모델 id별로 캐시해요. pickle은 디스크에 직접 넣어 둔 파일만 읽어요 (업로드 없음).
"""

from __future__ import annotations

import math
import pickle
import threading
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from .catalog import ModelEntry


class PredictionInputError(ValueError):
    """입력값이 모델 피처와 맞지 않을 때 써요."""


class ModelNotReadyError(RuntimeError):
    """아티팩트가 없거나 로딩에 실패했을 때 써요."""


@dataclass
class LoadedBundle:
    classifier: Any = None
    regressor: Any = None


def _apply_calibration(calibration: dict | None, prob: float) -> float:
    if not calibration or not calibration.get("x_thresholds") or not calibration.get("y_thresholds"):
        return prob
    import numpy as np

    xs = np.asarray(calibration["x_thresholds"], dtype=float)
    ys = np.asarray(calibration["y_thresholds"], dtype=float)
    return float(np.clip(np.interp(prob, xs, ys), 0.0, 1.0))


class Predictor:
    def __init__(self) -> None:
        self._cache: dict[str, LoadedBundle] = {}
        self._lock = threading.Lock()

    def reset_cache(self) -> None:
        with self._lock:
            self._cache.clear()

    def predict(self, entry: ModelEntry, inputs: dict[str, Any]) -> dict:
        if entry.status != "ready":
            raise ModelNotReadyError(entry.error or "모델을 바로 쓸 수 없어요.")
        row = self._validate(entry, inputs)
        bundle = self._load(entry)

        outputs: dict[str, Any] = {}
        prob: float | None = None
        if entry.meta.predictor in ("classifier_regressor", "classifier"):
            prob = _apply_calibration(entry.meta.calibration, self._classify(entry, bundle, row))
            outputs["probability"] = prob
            outputs["prediction"] = 1 if prob >= 0.5 else 0
        if entry.meta.predictor in ("classifier_regressor", "regressor"):
            value = self._regress(entry, bundle, row)
            if entry.meta.predictor == "classifier_regressor":
                outputs["expected_value"] = value
            else:
                outputs["prediction"] = value
        if entry.meta.threshold is not None and prob is not None:
            outputs["label"] = "positive" if prob >= entry.meta.threshold else "negative"
        return outputs

    def _validate(self, entry: ModelEntry, inputs: dict[str, Any]) -> list[float]:
        missing = [name for name in entry.meta.feature_columns if name not in inputs]
        if missing:
            raise PredictionInputError(f"입력값이 부족해요. 채워 주세요: {', '.join(missing)}")
        row: list[float] = []
        for name in entry.meta.feature_columns:
            value = inputs[name]
            if isinstance(value, bool) or not isinstance(value, (int, float)):
                raise PredictionInputError(f"'{name}'에는 숫자를 입력해 주세요.")
            number = float(value)
            if not math.isfinite(number):
                raise PredictionInputError(f"'{name}'에는 유한한 숫자를 입력해 주세요.")
            row.append(number)
        return row

    def _load(self, entry: ModelEntry) -> LoadedBundle:
        with self._lock:
            cached = self._cache.get(entry.meta.id)
            if cached is not None:
                return cached
            bundle = self._load_bundle(entry)
            self._cache[entry.meta.id] = bundle
            return bundle

    def _load_bundle(self, entry: ModelEntry) -> LoadedBundle:
        meta = entry.meta
        folder = entry.dir_path
        try:
            if meta.kind == "lgbm_native":
                import lightgbm as lgb

                classifier = regressor = None
                if meta.predictor in ("classifier_regressor", "classifier"):
                    classifier = lgb.Booster(model_file=str(folder / str(meta.classifier_file)))
                if meta.predictor in ("classifier_regressor", "regressor"):
                    regressor = lgb.Booster(model_file=str(folder / str(meta.regressor_file)))
                return LoadedBundle(classifier=classifier, regressor=regressor)

            path = folder / str(meta.model_file)
            with path.open("rb") as fh:
                artifact = pickle.load(fh)  # noqa: S301 - 로컬 파일만 읽어요
            if isinstance(artifact, dict):
                return LoadedBundle(
                    classifier=artifact.get("classifier"),
                    regressor=artifact.get("regressor"),
                )
            if hasattr(artifact, "predict_proba"):
                return LoadedBundle(classifier=artifact)
            return LoadedBundle(regressor=artifact)
        except Exception as exc:  # noqa: BLE001
            raise ModelNotReadyError(f"모델을 불러오지 못했어요: {exc}") from exc

    def _matrix(self, entry: ModelEntry, row: list[float], for_booster: bool):
        if for_booster:
            import numpy as np

            return np.asarray([row], dtype=float)
        import pandas as pd

        return pd.DataFrame([row], columns=entry.meta.feature_columns)

    def _is_booster(self, estimator: Any) -> bool:
        return type(estimator).__name__ == "Booster"

    def _classify(self, entry: ModelEntry, bundle: LoadedBundle, row: list[float]) -> float:
        clf = bundle.classifier
        if clf is None:
            raise ModelNotReadyError("분류기가 없어요. meta.json의 predictor를 확인해 주세요.")
        if self._is_booster(clf):
            return float(clf.predict(self._matrix(entry, row, True))[0])
        frame = self._matrix(entry, row, False)
        proba = clf.predict_proba(frame)
        return float(proba[0, 1] if proba.shape[1] > 1 else proba[0, 0])

    def _regress(self, entry: ModelEntry, bundle: LoadedBundle, row: list[float]) -> float:
        reg = bundle.regressor
        if reg is None:
            raise ModelNotReadyError("회귀기가 없어요. meta.json의 predictor를 확인해 주세요.")
        if self._is_booster(reg):
            return float(reg.predict(self._matrix(entry, row, True))[0])
        return float(reg.predict(self._matrix(entry, row, False))[0])


def artifact_path(entry: ModelEntry, name: str) -> Path:
    return entry.dir_path / name
