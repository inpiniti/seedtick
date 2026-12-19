"""프로젝트 어댑터 패키지."""

from __future__ import annotations

__all__ = ["PROJECT_NAMES", "create_adapter"]

PROJECT_NAMES = ("timing_drill",)


def create_adapter(project: str, config: dict):
    if project == "timing_drill":
        from persistent_lab.projects.timing_drill import TimingDrillAdapter

        return TimingDrillAdapter(**config)
    raise ValueError(f"알 수 없는 프로젝트: {project}")
