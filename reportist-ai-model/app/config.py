"""환경 설정. 모델 폴더와 (선택) 예측 시크릿만 읽어요."""

from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path

PROJECT_ROOT = Path(__file__).resolve().parent.parent


@dataclass(frozen=True)
class Settings:
    model_dir: Path
    secret: str | None

    @classmethod
    def from_env(cls) -> Settings:
        override = os.environ.get("AI_MODEL_DIR", "").strip()
        model_dir = Path(override) if override else PROJECT_ROOT / "data" / "models"
        secret = os.environ.get("AI_MODEL_SECRET", "").strip() or None
        return cls(model_dir=model_dir, secret=secret)


settings = Settings.from_env()
