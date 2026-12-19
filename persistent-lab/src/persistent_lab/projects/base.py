"""프로젝트 어댑터 계약."""

from __future__ import annotations

from abc import ABC, abstractmethod
from collections.abc import Mapping
from pathlib import Path
from typing import Any

from persistent_lab.scoring import ScoringPolicy
from persistent_lab.types import EvaluationResult


class ProjectAdapter(ABC):
    name: str
    title: str

    @abstractmethod
    def baseline_proposal(self) -> dict[str, Any]:
        """최초 챔피언으로 평가할 기본 제안."""

    @abstractmethod
    def scoring_policy(self) -> ScoringPolicy:
        """승격 게이트 정책."""

    @abstractmethod
    def proposal_guidance(self) -> str:
        """LLM 프롬프트에 넣을 스키마·범위·데이터 요약."""

    @abstractmethod
    def validate_proposal(self, proposal: Mapping[str, Any]) -> dict[str, Any]:
        """제안 검증/정규화. 실패 시 ProposalError."""

    @abstractmethod
    def evaluate(self, proposal: dict[str, Any], work_dir: Path) -> EvaluationResult:
        """후보 평가. 산출물은 work_dir에 기록한다."""
