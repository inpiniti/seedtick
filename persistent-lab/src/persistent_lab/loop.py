"""챔피언 유지형 지속 연구 루프.

- 최초 부트스트랩은 LLM 없이 프로젝트 기본 제안을 평가해 챔피언으로 등록한다.
- 매 스텝은 게이트웨이 LLM에 `{"rationale","proposal"}` JSON을 요청하고,
  JSON/검증 실패 시 오류를 알려 1회 복구 요청한다.
- 후보는 임시 디렉터리에서 평가한 뒤 승격 게이트를 통과하면 챔피언 디렉터리를
  원자적으로 교체하고, 탈락 후보의 산출물은 삭제한다 (챔피언만 보존).
- 게이트웨이/LLM 오류 또는 예산 종료는 상태를 보존한 채 `paused`/stop_reason으로
  멈추고 다음 실행에서 이어서 진행할 수 있다.
"""

from __future__ import annotations

import math
import shutil
import time
import uuid
from collections.abc import Callable, Mapping
from pathlib import Path
from typing import Any

from persistent_lab.gateway import GatewayError, GatewayResponseError, extract_json_object
from persistent_lab.projects.base import ProjectAdapter
from persistent_lab.prompts import build_proposal_messages
from persistent_lab.scoring import evaluate_promotion
from persistent_lab.store import StateStore
from persistent_lab.types import (
    EvaluationError,
    PersistentLabError,
    ProposalError,
    jsonable,
)

DEFAULT_HISTORY_LIMIT = 8
LLM_TEMPERATURE = 0.2
LLM_MAX_TOKENS = 2048
REPAIR_TEMPERATURE = 0.0
REPAIR_MAX_TOKENS = 2048
_RAW_RESPONSE_LIMIT = 8000


class GatewayCallError(PersistentLabError):
    """LLM 호출 자체(네트워크/게이트웨이) 실패."""


class ProposalInvalidError(PersistentLabError):
    """복구 요청까지 포함해 JSON/스키마 검증에 실패."""

    def __init__(
        self,
        message: str,
        *,
        raw_payload: dict[str, Any] | None = None,
        rationale: str | None = None,
        model_used: str | None = None,
        raw_content: str = "",
    ) -> None:
        super().__init__(message)
        self.raw_payload = raw_payload
        self.rationale = rationale
        self.model_used = model_used
        self.raw_content = raw_content


def _repair_prompt(error: str, guidance: str) -> str:
    return (
        f"직전 응답을 처리하지 못했습니다: {error}\n"
        '반드시 {"rationale": "한두 문장 근거", "proposal": {...}} 형식의 '
        "JSON 객체 하나만 코드블록 없이 다시 출력하세요.\n\n"
        f"{guidance}"
    )


def _extract_rationale(payload: Mapping[str, Any]) -> str:
    rationale_raw = payload.get("rationale")
    if not isinstance(rationale_raw, str) or not rationale_raw.strip():
        raise ProposalError("rationale은 비어 있지 않은 문자열이어야 합니다")
    return rationale_raw.strip()


class PersistentLoop:
    """SQLite 상태 + 프로젝트 어댑터 + 게이트웨이 클라이언트를 묶은 연구 루프."""

    def __init__(
        self,
        store: StateStore,
        adapter: ProjectAdapter,
        gateway: Any = None,
        *,
        project: str | None = None,
        clock: Callable[[], float] = time.monotonic,
    ) -> None:
        self.store = store
        self.adapter = adapter
        self.gateway = gateway
        self.project = project or getattr(adapter, "name", "project")
        self.clock = clock
        self.project_dir = Path(store.state_dir) / "projects" / self.project
        self.champion_dir = self.project_dir / "champion"
        self.staging_root = self.project_dir / "staging"

    # --- 실행/초기화 ----------------------------------------------------------
    def init_run(self, goal: str, config: Mapping[str, Any]) -> dict[str, Any]:
        run_id = self.store.create_run(self.project, goal, dict(config))
        self.store.add_event(run_id, "run_created", {"goal": goal})
        baseline = self.ensure_baseline(run_id)
        self.store.update_run(run_id, status="paused", stop_reason="initialized")
        self.store.add_event(
            run_id,
            "run_initialized",
            {
                "experiment_id": baseline.get("experiment_id"),
                "bootstrapped": bool(baseline.get("bootstrapped")),
            },
        )
        return {
            "run_id": run_id,
            "status": "paused",
            "stop_reason": "initialized",
            "baseline": baseline,
            "champion": self.store.get_champion(self.project),
        }

    def ensure_baseline(self, run_id: int) -> dict[str, Any]:
        existing = self.store.get_champion(self.project)
        if existing is not None:
            return {
                "bootstrapped": False,
                "experiment_id": existing.get("experiment_id"),
                "status": "promoted",
                "promoted": True,
                "champion": existing,
            }
        try:
            proposal = self.adapter.validate_proposal(self.adapter.baseline_proposal())
        except Exception as exc:
            error = f"baseline 검증 실패: {exc}"
            self.store.add_event(run_id, "baseline_failed", {"error": error})
            self.store.update_run(run_id, status="failed", stop_reason=error)
            raise EvaluationError(error) from exc
        self.store.add_event(run_id, "baseline_started", {"proposal": proposal})
        outcome = self._evaluate_candidate(
            run_id,
            proposal,
            "baseline bootstrap (LLM 없이 기본 제안 평가)",
            None,
            is_baseline=True,
        )
        if outcome.get("status") != "promoted":
            error = str(
                outcome.get("error")
                or (
                    outcome.get("decision", {}).get("reason")
                    if isinstance(outcome.get("decision"), Mapping)
                    else None
                )
                or "baseline이 승격되지 못했습니다"
            )
            self.store.update_run(run_id, status="failed", stop_reason=f"baseline_error: {error}")
            self.store.add_event(run_id, "baseline_failed", {"error": error})
            raise EvaluationError(f"baseline 평가 실패: {error}")
        return {"bootstrapped": True, **outcome}

    # --- 후보 평가/승격 -------------------------------------------------------
    def _remove_staging(self, work_dir: Path) -> None:
        shutil.rmtree(work_dir, ignore_errors=True)
        try:
            if self.staging_root.exists() and not any(self.staging_root.iterdir()):
                self.staging_root.rmdir()
        except OSError:
            pass

    def _promote_dir(self, experiment_id: int, staging_dir: Path) -> str:
        self.champion_dir.parent.mkdir(parents=True, exist_ok=True)
        backup: Path | None = None
        if self.champion_dir.exists():
            backup = self.champion_dir.parent / (
                f".champion-backup-{experiment_id}-{uuid.uuid4().hex[:8]}"
            )
            self.champion_dir.rename(backup)
        try:
            staging_dir.rename(self.champion_dir)
        except Exception:
            if backup is not None and backup.exists() and not self.champion_dir.exists():
                backup.rename(self.champion_dir)
            raise
        if backup is not None and backup.exists():
            shutil.rmtree(backup, ignore_errors=False)
        try:
            if self.staging_root.exists() and not any(self.staging_root.iterdir()):
                self.staging_root.rmdir()
        except OSError:
            pass
        return str(self.champion_dir)

    def _evaluate_candidate(
        self,
        run_id: int,
        proposal: dict[str, Any],
        rationale: str | None,
        model_used: str | None,
        *,
        is_baseline: bool = False,
    ) -> dict[str, Any]:
        experiment_id = self.store.record_experiment(
            run_id,
            proposal,
            status="running",
            rationale=rationale,
            model_used=model_used,
            valid=True,
        )
        work_dir = self.staging_root / f"exp-{experiment_id}-{uuid.uuid4().hex[:8]}"
        work_dir.mkdir(parents=True, exist_ok=True)
        started = self.clock()
        try:
            result = self.adapter.evaluate(proposal, work_dir)
        except Exception as exc:
            duration_s = max(self.clock() - started, 0.0)
            self._remove_staging(work_dir)
            error = str(exc) or exc.__class__.__name__
            self.store.update_experiment(
                experiment_id,
                status="failed",
                valid=False,
                promoted=False,
                error=error,
                duration_s=round(duration_s, 4),
                artifact_dir=None,
            )
            self.store.add_event(
                run_id,
                "experiment_failed",
                {"experiment_id": experiment_id, "error": error, "is_baseline": is_baseline},
            )
            return {
                "experiment_id": experiment_id,
                "status": "failed",
                "valid": False,
                "promoted": False,
                "error": error,
                "duration_s": round(duration_s, 4),
            }

        duration_s = max(self.clock() - started, 0.0)
        metrics = jsonable(dict(result.metrics)) if isinstance(result.metrics, Mapping) else {}
        if not isinstance(metrics, dict):
            metrics = {}
        summary = str(result.summary)
        champion = self.store.get_champion(self.project)
        policy = self.adapter.scoring_policy()
        decision = evaluate_promotion(
            metrics,
            champion.get("metrics") if champion else None,
            policy,
            valid=True,
        )
        score_value = decision.score if math.isfinite(decision.score) else None
        if decision.promote:
            try:
                artifact_dir = self._promote_dir(experiment_id, work_dir)
            except Exception as exc:
                error = f"챔피언 디렉터리 교체 실패: {exc}"
                self._remove_staging(work_dir)
                self.store.update_experiment(
                    experiment_id,
                    status="failed",
                    valid=False,
                    promoted=False,
                    metrics=metrics,
                    summary=summary,
                    score=score_value,
                    duration_s=round(duration_s, 4),
                    error=error,
                    artifact_dir=None,
                )
                self.store.add_event(
                    run_id,
                    "promotion_failed",
                    {"experiment_id": experiment_id, "error": error},
                )
                return {
                    "experiment_id": experiment_id,
                    "status": "failed",
                    "valid": False,
                    "promoted": False,
                    "error": error,
                    "duration_s": round(duration_s, 4),
                    "decision": {"promote": False, "reason": error},
                }
            self.store.update_experiment(
                experiment_id,
                status="promoted",
                valid=True,
                promoted=True,
                metrics=metrics,
                summary=summary,
                score=score_value,
                duration_s=round(duration_s, 4),
                artifact_dir=artifact_dir,
            )
            self.store.set_champion(
                self.project,
                experiment_id=experiment_id,
                run_id=run_id,
                proposal=proposal,
                metrics=metrics,
                score=score_value,
                artifact_dir=artifact_dir,
                rationale=rationale,
            )
            self.store.add_event(
                run_id,
                "champion_promoted",
                {
                    "experiment_id": experiment_id,
                    "reason": decision.reason,
                    "primary_improvement": decision.primary_improvement,
                    "guardrails": decision.guardrails,
                    "is_baseline": is_baseline,
                },
            )
            return {
                "experiment_id": experiment_id,
                "status": "promoted",
                "valid": True,
                "promoted": True,
                "score": score_value,
                "metrics": metrics,
                "summary": summary,
                "duration_s": round(duration_s, 4),
                "artifact_dir": artifact_dir,
                "decision": {
                    "promote": True,
                    "reason": decision.reason,
                    "primary_improvement": decision.primary_improvement,
                    "guardrails": decision.guardrails,
                },
            }

        self._remove_staging(work_dir)
        self.store.update_experiment(
            experiment_id,
            status="rejected",
            valid=True,
            promoted=False,
            metrics=metrics,
            summary=summary,
            score=score_value,
            duration_s=round(duration_s, 4),
            artifact_dir=None,
        )
        self.store.add_event(
            run_id,
            "candidate_rejected",
            {
                "experiment_id": experiment_id,
                "reason": decision.reason,
                "primary_improvement": decision.primary_improvement,
                "guardrails": decision.guardrails,
                "is_baseline": is_baseline,
            },
        )
        return {
            "experiment_id": experiment_id,
            "status": "rejected",
            "valid": True,
            "promoted": False,
            "score": score_value,
            "metrics": metrics,
            "summary": summary,
            "duration_s": round(duration_s, 4),
            "artifact_dir": None,
            "decision": {
                "promote": False,
                "reason": decision.reason,
                "primary_improvement": decision.primary_improvement,
                "guardrails": decision.guardrails,
            },
        }

    # --- LLM 제안 -------------------------------------------------------------
    def _call_gateway(self, messages: list[dict[str, str]], *, temperature: float) -> Any:
        if self.gateway is None:
            raise GatewayCallError("게이트웨이 클라이언트가 구성되지 않았습니다")
        try:
            return self.gateway.chat_completion(
                messages,
                temperature=temperature,
                max_tokens=LLM_MAX_TOKENS,
                response_format={"type": "json_object"},
            )
        except GatewayError as exc:
            raise GatewayCallError(str(exc)) from exc

    def _generate_proposal(self, run: Mapping[str, Any]) -> tuple[str, dict[str, Any], str | None]:
        champion = self.store.get_champion(self.project)
        history = self.store.list_experiments(
            project=self.project, limit=DEFAULT_HISTORY_LIMIT
        )
        goal = str(run.get("goal") or "")
        guidance = self.adapter.proposal_guidance()
        messages = build_proposal_messages(
            goal=goal,
            project_title=self.adapter.title,
            guidance=guidance,
            champion=champion,
            history=history,
        )
        for attempt in range(2):
            temperature = LLM_TEMPERATURE if attempt == 0 else REPAIR_TEMPERATURE
            result = self._call_gateway(messages, temperature=temperature)
            raw_content = str(getattr(result, "content", "") or "")
            model_used = (
                getattr(result, "response_model", None)
                or getattr(result, "requested_model", None)
                or "gateway-auto"
            )
            payload: Any = None
            raw_proposal: Any = None
            rationale: str | None = None
            try:
                payload = extract_json_object(raw_content)
                if not isinstance(payload, dict):
                    raise ProposalError("응답 JSON 최상위 값이 객체여야 합니다")
                rationale = _extract_rationale(payload)
                if "proposal" not in payload:
                    raise ProposalError("응답 JSON에 proposal 키가 없습니다")
                raw_proposal = payload["proposal"]
                if not isinstance(raw_proposal, dict):
                    raise ProposalError("proposal은 JSON 객체여야 합니다")
                proposal = self.adapter.validate_proposal(raw_proposal)
                return rationale, proposal, str(model_used)
            except (GatewayResponseError, ProposalError) as exc:
                error_text = str(exc)
                if attempt == 0:
                    messages = [
                        *messages,
                        {"role": "assistant", "content": raw_content[:_RAW_RESPONSE_LIMIT]},
                        {"role": "user", "content": _repair_prompt(error_text, guidance)},
                    ]
                    continue
                invalid_payload: dict[str, Any] | None
                if isinstance(raw_proposal, dict):
                    invalid_payload = raw_proposal
                elif isinstance(payload, dict):
                    invalid_payload = payload
                else:
                    invalid_payload = {"raw_response": raw_content[:_RAW_RESPONSE_LIMIT]}
                raise ProposalInvalidError(
                    error_text,
                    raw_payload=invalid_payload,
                    rationale=rationale,
                    model_used=str(model_used),
                    raw_content=raw_content,
                ) from exc
        raise ProposalInvalidError("제안 생성에 실패했습니다")

    # --- 스텝 실행 ------------------------------------------------------------
    def run_steps(
        self,
        run_id: int,
        *,
        max_steps: int | None = 1,
        max_seconds: float | None = None,
    ) -> dict[str, Any]:
        if max_steps is not None and max_steps < 0:
            raise ValueError("max_steps는 0 이상이어야 합니다")
        if max_seconds is not None and max_seconds < 0:
            raise ValueError("max_seconds는 0 이상이어야 합니다")
        unlimited = not max_steps
        if unlimited and max_seconds is None:
            raise ValueError("max_steps=0(무제한)이면 max_seconds가 필요합니다")
        run = self.store.get_run(run_id)
        if run is None:
            raise PersistentLabError(f"run {run_id}을 찾을 수 없습니다")
        if run.get("project") != self.project:
            raise PersistentLabError(
                f"run {run_id}의 프로젝트({run.get('project')})가 어댑터({self.project})와 다릅니다"
            )

        self.store.update_run(run_id, status="active", stop_reason=None)
        self.store.add_event(
            run_id,
            "run_resumed" if int(run.get("steps_done") or 0) > 0 else "run_started",
            {},
        )
        self.ensure_baseline(run_id)

        started = self.clock()
        steps_run = 0
        evaluated = 0
        promoted = 0
        invalid = 0
        errors: list[str] = []
        stop_reason = "step_budget"
        status = "paused"

        while True:
            if max_seconds is not None and (self.clock() - started) >= max_seconds:
                stop_reason = "time_budget"
                break
            if not unlimited and steps_run >= int(max_steps or 1):
                stop_reason = "step_budget"
                break
            try:
                rationale, proposal, model_used = self._generate_proposal(run)
            except GatewayCallError as exc:
                stop_reason = f"gateway_error: {exc}"
                errors.append(str(exc))
                self.store.add_event(
                    run_id, "gateway_error", {"error": str(exc), "stop_reason": stop_reason}
                )
                break
            except ProposalInvalidError as exc:
                invalid_payload = exc.raw_payload or {
                    "raw_response": exc.raw_content[:_RAW_RESPONSE_LIMIT]
                }
                experiment_id = self.store.record_experiment(
                    run_id,
                    invalid_payload,
                    status="invalid",
                    rationale=exc.rationale,
                    model_used=exc.model_used,
                    valid=False,
                )
                self.store.update_experiment(
                    experiment_id,
                    status="invalid",
                    valid=False,
                    promoted=False,
                    error=str(exc),
                    rationale=exc.rationale,
                )
                self.store.add_event(
                    run_id,
                    "proposal_invalid",
                    {"experiment_id": experiment_id, "error": str(exc)},
                )
                steps_run += 1
                invalid += 1
                self.store.increment_run_steps(run_id, 1)
                errors.append(str(exc))
                stop_reason = f"proposal_invalid: {exc}"
                break

            outcome = self._evaluate_candidate(run_id, proposal, rationale, model_used)
            steps_run += 1
            evaluated += 1
            self.store.increment_run_steps(run_id, 1)
            if outcome.get("status") == "promoted":
                promoted += 1
            if outcome.get("status") == "failed":
                errors.append(str(outcome.get("error") or "experiment failed"))
            self.store.add_event(
                run_id,
                "step_completed",
                {
                    "experiment_id": outcome.get("experiment_id"),
                    "status": outcome.get("status"),
                    "promoted": bool(outcome.get("promoted")),
                },
            )

        self.store.update_run(run_id, status=status, stop_reason=stop_reason)
        self.store.add_event(
            run_id,
            "run_paused",
            {
                "stop_reason": stop_reason,
                "steps_run": steps_run,
                "evaluated": evaluated,
                "promoted": promoted,
                "invalid": invalid,
            },
        )
        champion = self.store.get_champion(self.project)
        return {
            "run_id": int(run_id),
            "project": self.project,
            "status": status,
            "stop_reason": stop_reason,
            "steps_run": steps_run,
            "evaluated": evaluated,
            "promoted": promoted,
            "invalid": invalid,
            "errors": errors,
            "champion_experiment_id": champion.get("experiment_id") if champion else None,
            "champion_score": champion.get("score") if champion else None,
            "champion_metrics": champion.get("metrics") if champion else None,
        }
