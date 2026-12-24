"""모델 카탈로그: data/models/<id>/meta.json + 아티팩트 파일을 스캔해요.

모델 등록은 파일 배치로 해요 (MVP 범위).
폴더를 만들고 meta.json과 아티팩트를 넣으면 목록에 바로 나타나요.
"""

from __future__ import annotations

import json
import re
from dataclasses import dataclass, field
from pathlib import Path
from typing import Literal

from pydantic import BaseModel, Field

MODEL_ID_PATTERN = re.compile(r"^[a-z0-9][a-z0-9_-]*$")

ArtifactKind = Literal["lgbm_native", "sklearn_pickle"]
PredictorKind = Literal["classifier_regressor", "classifier", "regressor"]


class ModelMeta(BaseModel):
    id: str
    name: str
    description: str = ""
    purpose: str = ""
    version: str = "0.1.0"
    created_at: str = ""
    updated_at: str = ""
    kind: ArtifactKind
    predictor: PredictorKind
    feature_columns: list[str] = Field(min_length=1)
    threshold: float | None = None
    calibration: dict | None = None
    metrics: dict = Field(default_factory=dict)
    tags: list[str] = Field(default_factory=list)
    # kind별 아티팩트 파일명 (폴더 기준 상대 경로)
    classifier_file: str | None = None
    regressor_file: str | None = None
    model_file: str | None = None
    output_description: str = ""
    sample_input: dict[str, float] = Field(default_factory=dict)


def required_artifact_files(meta: ModelMeta) -> list[str]:
    files: list[str] = []
    if meta.kind == "lgbm_native":
        if meta.predictor in ("classifier_regressor", "classifier") and meta.classifier_file:
            files.append(meta.classifier_file)
        if meta.predictor in ("classifier_regressor", "regressor") and meta.regressor_file:
            files.append(meta.regressor_file)
    elif meta.model_file:
        files.append(meta.model_file)
    return files


@dataclass
class ModelEntry:
    meta: ModelMeta
    dir_path: Path
    # ready | missing_artifact | invalid
    status: str
    error: str | None = None
    artifacts: list[dict] = field(default_factory=list)


def build_input_schema(meta: ModelMeta) -> dict:
    return {
        "type": "object",
        "properties": {
            name: {"type": "number", "title": name} for name in meta.feature_columns
        },
        "required": list(meta.feature_columns),
        "additionalProperties": False,
    }


def build_output_schema(meta: ModelMeta) -> dict:
    properties: dict = {}
    if meta.predictor in ("classifier_regressor", "classifier"):
        properties["probability"] = {"type": "number", "minimum": 0, "maximum": 1}
        properties["prediction"] = {"type": "integer"}
    if meta.predictor in ("classifier_regressor", "regressor"):
        key = "expected_value" if meta.predictor == "classifier_regressor" else "prediction"
        properties[key] = {"type": "number"}
    if meta.threshold is not None:
        properties["label"] = {"type": "string"}
    return {"type": "object", "properties": properties}


class ModelStore:
    """data/models 아래 모델 폴더들을 읽어요. 쓰는 건 하지 않아요."""

    def __init__(self, root: Path):
        self.root = root

    def list(self) -> list[ModelEntry]:
        if not self.root.is_dir():
            return []
        entries: list[ModelEntry] = []
        for child in sorted(self.root.iterdir(), key=lambda p: p.name):
            if not child.is_dir():
                continue
            entry = self._load_entry(child)
            if entry is not None:
                entries.append(entry)
        entries.sort(key=lambda e: (e.meta.created_at, e.meta.id), reverse=True)
        return entries

    def get(self, model_id: str) -> ModelEntry | None:
        if not MODEL_ID_PATTERN.match(model_id):
            return None
        for entry in self.list():
            if entry.meta.id == model_id:
                return entry
        return None

    def _load_entry(self, folder: Path) -> ModelEntry | None:
        meta_path = folder / "meta.json"
        if not meta_path.is_file():
            return None
        try:
            meta = ModelMeta.model_validate(json.loads(meta_path.read_text(encoding="utf-8")))
        except Exception as exc:  # noqa: BLE001 - 카탈로그 한 항목이 깨져도 전체가 죽지 않아요
            return ModelEntry(
                meta=ModelMeta(
                    id=folder.name,
                    name=folder.name,
                    kind="sklearn_pickle",
                    predictor="classifier",
                    feature_columns=["_invalid"],
                ),
                dir_path=folder,
                status="invalid",
                error=f"meta.json을 읽지 못했어요: {exc}",
                artifacts=[],
            )

        artifacts: list[dict] = []
        missing: list[str] = []
        for name in required_artifact_files(meta):
            path = folder / name
            exists = path.is_file()
            if not exists:
                missing.append(name)
            artifacts.append(
                {"file": name, "exists": exists, "size_bytes": path.stat().st_size if exists else 0}
            )
        return ModelEntry(
            meta=meta,
            dir_path=folder,
            status="missing_artifact" if missing else "ready",
            error=(f"아티팩트 파일이 없어요: {', '.join(missing)}" if missing else None),
            artifacts=artifacts,
        )
