"""챔피언 유지형 지속 연구 루프.

- 최초 부트스트랩은 LLM 없이 프로젝트 기본 제안을 평가해 챔피언으로 등록한다.
- 매 스텝은 게이트웨이 LLM에 `{"rationale","proposal"}` JSON을 요청하고,
  JSON/검증 실패 시 오류를 알려 1회 복구 요청한다.
- 후보는 임시 디렉터리에서 평가한 뒤 승격 게이트를 통과하면 챔피언 디렉터리를
  원자적으로 교체하고, 탈락 후보의 산출물은 삭제한다 (챔피언만 보존).
- 게이트웨이/LLM 오류 또는 예산 종료는 상태를 보존한 채 `paused`/stop_reason으로
  멈추고 다음 실행에서 이어서 진행할 수 있다.
- v2부터 장기 실험 기억을 저장하고, 선택적으로 목표 지표 도달 시 `completed`로
  자동 종료하며, 오류 발생 시 `auto_resume`으로 연속 오류 한도까지 재시도한다.
"""

from __future__ import annotations

import math
import shutil
import time
import uuid
from collections.abc import Callable, Mapping
from pathlib import Path
from typing import Any

from persistent_lab.failure_analysis import analyze_failures, failure_signature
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
DEFAULT_MEMORY_LIMIT = 100
DEFAULT_MAX_CONSECUTIVE_ERRORS = 3
DEFAULT_RETRY_SLEEP_S = 1.0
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
        target_metric: str | None = None,
        target_value: float | None = None,
        auto_resume: bool = False,
        max_consecutive_errors: int = DEFAULT_MAX_CONSECUTIVE_ERRORS,
        retry_sleep_s: float = DEFAULT_RETRY_SLEEP_S,
        sleep: Callable[[float], None] | None = None,
    ) -> None:
        if (target_metric is None) != (target_value is None):
            raise ValueError("target_metric와 target_value는 함께 지정해야 합니다")
        if target_metric is not None:
            if not isinstance(target_metric, str) or not target_metric.strip():
                raise ValueError("target_metric은 비어 있지 않은 문자열이어야 합니다")
            target_metric = target_metric.strip()
        if target_value is not None:
            if (
                isinstance(target_value, bool)
                or not isinstance(target_value, (int, float))
                or not math.isfinite(float(target_value))
            ):
                raise ValueError("target_value는 유한한 숫자여야 합니다")
            target_value = float(target_value)
        if isinstance(max_consecutive_errors, bool):
            raise ValueError("max_consecutive_errors는 1 이상의 정수여야 합니다")
        try:
            parsed_max_errors = int(max_consecutive_errors)
        except (TypeError, ValueError) as exc:
            raise ValueError("max_consecutive_errors는 1 이상의 정수여야 합니다") from exc
        if parsed_max_errors != max_consecutive_errors or parsed_max_errors < 1:
            raise ValueError("max_consecutive_errors는 1 이상의 정수여야 합니다")
        if (
            isinstance(retry_sleep_s, bool)
            or not isinstance(retry_sleep_s, (int, float))
            or not math.isfinite(float(retry_sleep_s))
            or float(retry_sleep_s) < 0
        ):
            raise ValueError("retry_sleep_s는 0 이상의 유한한 숫자여야 합니다")

        self.store = store
        self.adapter = adapter
        self.gateway = gateway
        self.project = project or getattr(adapter, "name", "project")
        self.clock = clock
        self.target_metric = target_metric
        self.target_value = target_value
        self.auto_resume = bool(auto_resume)
        self.max_consecutive_errors = parsed_max_errors
        self.retry_sleep_s = float(retry_sleep_s)
        self._sleep = sleep or time.sleep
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

    def _record_memory(
        self,
        run_id: int,
        experiment_id: int | None,
        kind: str,
        summary: str,
        *,
        signature: str = "",
        detail: Mapping[str, Any] | None = None,
    ) -> None:
        try:
            self.store.add_memory(
                self.project,
                kind,
                summary,
                signature=signature,
                run_id=run_id,
                experiment_id=experiment_id,
                detail=detail,
            )
        except Exception:
            # 기억 기록 실패가 연구 루프 본 흐름을 중단시키지 않게 한다.
            pass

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
            self._record_memory(
                run_id,
                experiment_id,
                "failed",
                error,
                signature=failure_signature("failed", error),
                detail={
                    "stage": "evaluate",
                    "error": error,
                    "proposal": proposal,
                    "is_baseline": is_baseline,
                },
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
                self._record_memory(
                    run_id,
                    experiment_id,
                    "failed",
                    error,
                    signature=failure_signature("failed", error),
                    detail={"stage": "promote", "error": error, "proposal": proposal},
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
            self._record_memory(
                run_id,
                experiment_id,
                "promoted",
                f"승격: {decision.reason}",
                detail={
                    "reason": decision.reason,
                    "proposal": proposal,
                    "metrics": metrics,
                    "summary": summary,
                    "score": score_value,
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
        self._record_memory(
            run_id,
            experiment_id,
            "rejected",
            decision.reason,
            signature=failure_signature("rejected", decision.reason),
            detail={
                "reason": decision.reason,
                "proposal": proposal,
                "metrics": metrics,
                "summary": summary,
                "score": score_value,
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
        memories = self.store.list_memories(self.project, limit=DEFAULT_MEMORY_LIMIT)
        failure_analysis = analyze_failures(memories)
        goal = str(run.get("goal") or "")
        guidance = self.adapter.proposal_guidance()
        messages = build_proposal_messages(
            goal=goal,
            project_title=self.adapter.title,
            guidance=guidance,
            champion=champion,
            history=history,
            memories=memories,
            failure_analysis=failure_analysis,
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

    # --- 목표/자동 재개 -------------------------------------------------------
    def _target_mode(self, metric: str) -> str:
        try:
            policy = self.adapter.scoring_policy()
        except Exception:
            return "max"
        if getattr(policy, "primary_metric", None) == metric:
            return str(getattr(policy, "primary_mode", "max"))
        for guard in getattr(policy, "guardrails", ()):
            if getattr(guard, "metric", None) == metric:
                return str(getattr(guard, "mode", "max"))
        return "max"

    def _target_status(self) -> dict[str, Any] | None:
        if self.target_metric is None or self.target_value is None:
            return None
        champion = self.store.get_champion(self.project)
        metrics = champion.get("metrics") if champion else None
        if not isinstance(metrics, Mapping):
            return None
        raw = metrics.get(self.target_metric)
        if isinstance(raw, bool) or raw is None:
            return None
        try:
            value = float(raw)
        except (TypeError, ValueError):
            return None
        if not math.isfinite(value):
            return None
        mode = self._target_mode(self.target_metric)
        if mode == "min":
            reached = value <= self.target_value
            op = "<="
        else:
            mode = "max"
            reached = value >= self.target_value
            op = ">="
        if not reached:
            return None
        return {
            "metric": self.target_metric,
            "value": value,
            "target": self.target_value,
            "mode": mode,
            "stop_reason": (
                f"target_reached: {self.target_metric}={value:.6g} "
                f"{op} {self.target_value:.6g}"
            ),
        }

    @staticmethod
    def _target_event_payload(target: Mapping[str, Any]) -> dict[str, Any]:
        return {
            "metric": target["metric"],
            "value": target["value"],
            "target": target["target"],
            "mode": target["mode"],
            "stop_reason": target["stop_reason"],
        }

    def _emit_auto_resume(self, run_id: int, *, kind: str, error: str, attempt: int) -> None:
        self.store.add_event(
            run_id,
            "auto_resume",
            {
                "kind": kind,
                "error": error,
                "attempt": attempt,
                "max_consecutive_errors": self.max_consecutive_errors,
                "sleep_s": self.retry_sleep_s,
            },
        )

    def _sleep_before_retry(self) -> None:
        if self.retry_sleep_s > 0:
            self._sleep(self.retry_sleep_s)

    def _result_payload(
        self,
        run_id: int,
        *,
        status: str,
        stop_reason: str,
        steps_run: int,
        evaluated: int,
        promoted: int,
        invalid: int,
        errors: list[str],
    ) -> dict[str, Any]:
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

    def _complete_for_target(
        self,
        run_id: int,
        target: Mapping[str, Any],
        *,
        steps_run: int,
        evaluated: int,
        promoted: int,
        invalid: int,
        errors: list[str],
    ) -> dict[str, Any]:
        stop_reason = str(target["stop_reason"])
        payload = {
            "stop_reason": stop_reason,
            "steps_run": steps_run,
            "evaluated": evaluated,
            "promoted": promoted,
            "invalid": invalid,
        }
        self.store.update_run(run_id, status="completed", stop_reason=stop_reason)
        self.store.add_event(run_id, "target_reached", self._target_event_payload(target))
        self.store.add_event(run_id, "run_completed", payload)
        return self._result_payload(
            run_id,
            status="completed",
            stop_reason=stop_reason,
            steps_run=steps_run,
            evaluated=evaluated,
            promoted=promoted,
            invalid=invalid,
            errors=errors,
        )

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

        initial_target = self._target_status()
        if initial_target is not None:
            return self._complete_for_target(
                run_id,
                initial_target,
                steps_run=0,
                evaluated=0,
                promoted=0,
                invalid=0,
                errors=[],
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
        consecutive_errors = 0

        baseline_target = self._target_status()
        if baseline_target is not None:
            return self._complete_for_target(
                run_id,
                baseline_target,
                steps_run=0,
                evaluated=0,
                promoted=0,
                invalid=0,
                errors=[],
            )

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
                error_text = str(exc)
                errors.append(error_text)
                consecutive_errors += 1
                will_retry = bool(
                    self.auto_resume and consecutive_errors < self.max_consecutive_errors
                )
                terminal_reason = f"gateway_error: {error_text}"
                self.store.add_event(
                    run_id,
                    "gateway_error",
                    {
                        "error": error_text,
                        "stop_reason": None if will_retry else terminal_reason,
                        "attempt": consecutive_errors,
                        "will_retry": will_retry,
                    },
                )
                if will_retry:
                    self._emit_auto_resume(
                        run_id,
                        kind="gateway_error",
                        error=error_text,
                        attempt=consecutive_errors,
                    )
                    self._sleep_before_retry()
                    continue
                stop_reason = terminal_reason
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
                invalid += 1
                error_text = str(exc)
                errors.append(error_text)
                self._record_memory(
                    run_id,
                    experiment_id,
                    "invalid",
                    error_text,
                    signature=failure_signature("invalid", error_text),
                    detail={
                        "error": error_text,
                        "rationale": exc.rationale,
                        "model_used": exc.model_used,
                    },
                )
                consecutive_errors += 1
                will_retry = bool(
                    self.auto_resume and consecutive_errors < self.max_consecutive_errors
                )
                if will_retry:
                    self._emit_auto_resume(
                        run_id,
                        kind="proposal_invalid",
                        error=error_text,
                        attempt=consecutive_errors,
                    )
                    self._sleep_before_retry()
                    continue
                steps_run += 1
                self.store.increment_run_steps(run_id, 1)
                stop_reason = f"proposal_invalid: {exc}"
                break

            outcome = self._evaluate_candidate(run_id, proposal, rationale, model_used)
            if outcome.get("status") == "failed":
                error_text = str(outcome.get("error") or "experiment failed")
                errors.append(error_text)
                if self.auto_resume:
                    consecutive_errors += 1
                    will_retry = consecutive_errors < self.max_consecutive_errors
                    if will_retry:
                        self._emit_auto_resume(
                            run_id,
                            kind="experiment_failed",
                            error=error_text,
                            attempt=consecutive_errors,
                        )
                        self._sleep_before_retry()
                        continue
                    steps_run += 1
                    evaluated += 1
                    self.store.increment_run_steps(run_id, 1)
                    self.store.add_event(
                        run_id,
                        "step_completed",
                        {
                            "experiment_id": outcome.get("experiment_id"),
                            "status": outcome.get("status"),
                            "promoted": bool(outcome.get("promoted")),
                        },
                    )
                    stop_reason = f"experiment_failed: {error_text}"
                    break
                steps_run += 1
                evaluated += 1
                self.store.increment_run_steps(run_id, 1)
                self.store.add_event(
                    run_id,
                    "step_completed",
                    {
                        "experiment_id": outcome.get("experiment_id"),
                        "status": outcome.get("status"),
                        "promoted": bool(outcome.get("promoted")),
                    },
                )
                continue

            consecutive_errors = 0
            steps_run += 1
            evaluated += 1
            self.store.increment_run_steps(run_id, 1)
            if outcome.get("status") == "promoted":
                promoted += 1
            self.store.add_event(
                run_id,
                "step_completed",
                {
                    "experiment_id": outcome.get("experiment_id"),
                    "status": outcome.get("status"),
                    "promoted": bool(outcome.get("promoted")),
                },
            )
            target = self._target_status()
            if target is not None:
                status = "completed"
                stop_reason = str(target["stop_reason"])
                self.store.add_event(run_id, "target_reached", self._target_event_payload(target))
                break

        summary_payload = {
            "stop_reason": stop_reason,
            "steps_run": steps_run,
            "evaluated": evaluated,
            "promoted": promoted,
            "invalid": invalid,
        }
        if status == "completed":
            self.store.update_run(run_id, status="completed", stop_reason=stop_reason)
            self.store.add_event(run_id, "run_completed", summary_payload)
        else:
            self.store.update_run(run_id, status=status, stop_reason=stop_reason)
            self.store.add_event(run_id, "run_paused", summary_payload)
        return self._result_payload(
            run_id,
            status=status,
            stop_reason=stop_reason,
            steps_run=steps_run,
            evaluated=evaluated,
            promoted=promoted,
            invalid=invalid,
            errors=errors,
        )
