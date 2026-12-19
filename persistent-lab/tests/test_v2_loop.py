from __future__ import annotations

import json
from collections import deque
from collections.abc import Callable, Mapping
from pathlib import Path
from typing import Any

import pytest

from persistent_lab.failure_analysis import analyze_failures, failure_signature
from persistent_lab.gateway import GatewayError
from persistent_lab.loop import PersistentLoop
from persistent_lab.projects.base import ProjectAdapter
from persistent_lab.scoring import Guardrail, ScoringPolicy
from persistent_lab.store import StateStore
from persistent_lab.types import (
    ChatResult,
    EvaluationError,
    EvaluationResult,
    ProposalError,
)


class V2Adapter(ProjectAdapter):
    name = "v2_project"
    title = "V2 프로젝트"

    def __init__(
        self,
        *,
        min_delta: float = 1.0,
        guardrail_metric: str = "risk",
        guardrail_mode: str = "min",
        guardrail_limit: float = 2.0,
        risk_multiplier: float = 1.0,
        fail_x: int | None = None,
        include_holdout: bool = False,
    ) -> None:
        self.min_delta = min_delta
        self.guardrail_metric = guardrail_metric
        self.guardrail_mode = guardrail_mode
        self.guardrail_limit = guardrail_limit
        self.risk_multiplier = risk_multiplier
        self.fail_x = fail_x
        self.include_holdout = include_holdout
        self.evaluations: list[dict[str, Any]] = []
        self.guidance_calls = 0

    def baseline_proposal(self) -> dict[str, Any]:
        return {"x": 1}

    def scoring_policy(self) -> ScoringPolicy:
        return ScoringPolicy(
            primary_metric="score",
            primary_mode="max",
            min_delta=self.min_delta,
            guardrails=(
                Guardrail(self.guardrail_metric, self.guardrail_limit, self.guardrail_mode),  # type: ignore[arg-type]
            ),
        )

    def proposal_guidance(self) -> str:
        self.guidance_calls += 1
        return '[V2 제안 스키마] {"x": 양의 정수}'

    def validate_proposal(self, proposal: Mapping[str, Any]) -> dict[str, Any]:
        if not isinstance(proposal, Mapping):
            raise ProposalError("proposal은 객체여야 합니다")
        if set(proposal) != {"x"}:
            raise ProposalError("proposal에는 x 키만 허용됩니다")
        x = proposal["x"]
        if isinstance(x, bool) or not isinstance(x, int) or x <= 0:
            raise ProposalError("x는 양의 정수여야 합니다")
        return {"x": x}

    def evaluate(self, proposal: dict[str, Any], work_dir: Path) -> EvaluationResult:
        x = int(proposal["x"])
        if self.fail_x is not None and x == self.fail_x:
            raise EvaluationError("평가 폭발")
        self.evaluations.append(proposal)
        work_dir.mkdir(parents=True, exist_ok=True)
        (work_dir / "artifact.txt").write_text(f"artifact-{x}", encoding="utf-8")
        metrics: dict[str, Any] = {
            "score": float(x),
            "risk": float(x) * self.risk_multiplier,
            "guard": float(x),
        }
        if self.include_holdout:
            metrics["holdout_secret"] = 99.9
            metrics["extra"] = {"holdout_nested": 88.8, "ok": float(x)}
        return EvaluationResult(
            metrics=metrics,
            summary=f"x={x} 평가 결과",
            artifacts={"artifact": "artifact.txt"},
        )


class FakeGateway:
    def __init__(self, responses: list[Any]) -> None:
        self.responses = deque(responses)
        self.calls: list[dict[str, Any]] = []

    def chat_completion(
        self,
        messages: list[dict[str, str]],
        *,
        model: str | None = None,
        temperature: float = 0.2,
        max_tokens: int = 2048,
        response_format: dict[str, Any] | None = None,
    ) -> ChatResult:
        self.calls.append(
            {
                "messages": [dict(m) for m in messages],
                "model": model,
                "temperature": temperature,
                "max_tokens": max_tokens,
                "response_format": response_format,
            }
        )
        if not self.responses:
            raise AssertionError("예상하지 못한 게이트웨이 호출")
        item = self.responses.popleft()
        if isinstance(item, BaseException):
            raise item
        if isinstance(item, str):
            return ChatResult(
                content=item, requested_model="fake-model", response_model="fake-model"
            )
        return item


def _proposal_text(x: int, rationale: str = "개선 제안") -> str:
    return json.dumps({"rationale": rationale, "proposal": {"x": x}}, ensure_ascii=False)


def _make_loop(
    tmp_path: Path,
    *,
    adapter: V2Adapter | None = None,
    gateway: Any = None,
    sleep: Callable[[float], None] | None = None,
    **loop_kwargs: Any,
) -> tuple[StateStore, V2Adapter, PersistentLoop]:
    store = StateStore(tmp_path / "state")
    chosen = adapter or V2Adapter()
    if sleep is not None:
        loop_kwargs["sleep"] = sleep
    loop = PersistentLoop(store, chosen, gateway, **loop_kwargs)
    return store, chosen, loop


def test_constructor_validates_target_and_retry_options(tmp_path: Path) -> None:
    store = StateStore(tmp_path / "state")
    adapter = V2Adapter()
    invalid_kwargs: list[dict[str, Any]] = [
        {"target_metric": "score"},
        {"target_value": 1.0},
        {"target_metric": "", "target_value": 1.0},
        {"target_metric": 1, "target_value": 1.0},
        {"target_metric": "score", "target_value": True},
        {"target_metric": "score", "target_value": float("nan")},
        {"target_metric": "score", "target_value": float("inf")},
        {"target_metric": "score", "target_value": "1.0"},
        {"max_consecutive_errors": True},
        {"max_consecutive_errors": 0},
        {"max_consecutive_errors": -1},
        {"max_consecutive_errors": 1.5},
        {"max_consecutive_errors": "3"},
        {"retry_sleep_s": True},
        {"retry_sleep_s": -0.1},
        {"retry_sleep_s": float("nan")},
        {"retry_sleep_s": float("inf")},
        {"retry_sleep_s": "0.5"},
    ]
    for kwargs in invalid_kwargs:
        with pytest.raises(ValueError):
            PersistentLoop(store, adapter, **kwargs)

    loop = PersistentLoop(
        store,
        adapter,
        target_metric=" score ",
        target_value=3,
        auto_resume=True,
        max_consecutive_errors=2,
        retry_sleep_s=0,
        sleep=lambda _s: None,
    )
    assert loop.target_metric == "score"
    assert loop.target_value == 3.0
    assert loop.max_consecutive_errors == 2
    assert loop.retry_sleep_s == 0.0
    store.close()


def test_init_run_records_promoted_memory(tmp_path: Path) -> None:
    store, _adapter, loop = _make_loop(tmp_path)
    init = loop.init_run("목표", {"mode": "v2"})
    run_id = init["run_id"]
    memories = store.list_memories("v2_project")
    assert len(memories) == 1
    memory = memories[0]
    assert memory["project"] == "v2_project"
    assert memory["run_id"] == run_id
    assert memory["experiment_id"] == 1
    assert memory["kind"] == "promoted"
    assert memory["summary"].startswith("승격: ")
    assert memory["detail"]["proposal"] == {"x": 1}
    assert memory["detail"]["metrics"]["score"] == 1.0
    assert memory["detail"]["is_baseline"] is True
    store.close()


def test_promoted_rejected_memories_and_prompt_redaction(tmp_path: Path) -> None:
    adapter = V2Adapter(include_holdout=True)
    gateway = FakeGateway(
        [_proposal_text(3, "첫 승격"), _proposal_text(2, "아쉬운 거절"), _proposal_text(4, "재도전")]
    )
    store, _adapter, loop = _make_loop(tmp_path, adapter=adapter, gateway=gateway)
    run_id = loop.init_run("장기 개선 목표", {})["run_id"]

    result = loop.run_steps(run_id, max_steps=3)
    assert result["steps_run"] == 3
    assert result["evaluated"] == 3
    assert result["promoted"] == 2
    assert result["invalid"] == 0
    assert result["status"] == "paused"
    assert result["stop_reason"] == "step_budget"
    assert store.get_champion("v2_project")["proposal"] == {"x": 4}  # type: ignore[index]

    # 프롬프트에는 장기 기억/실패 분석이 들어가되 잠금 지표는 새지 않는다.
    assert len(gateway.calls) == 3
    for call in gateway.calls:
        content = call["messages"][1]["content"]
        assert "실패 분석:" in content
        assert "장기 실험 기억(최신순, 잠금 지표 제외):" in content
        assert "holdout_secret" not in content
        assert "holdout_nested" not in content
        assert "99.9" not in content
        assert "88.8" not in content
    first_content = gateway.calls[0]["messages"][1]["content"]
    assert "기록된 실패 없음." in first_content
    assert '"kind":"promoted"' in first_content
    third_content = gateway.calls[2]["messages"][1]["content"]
    assert "총 실패 1건" in third_content
    assert "rejected:" in third_content
    assert "아쉬운 거절" in third_content

    memories = store.list_memories("v2_project", order="asc")
    assert [m["kind"] for m in memories] == ["promoted", "promoted", "rejected", "promoted"]
    rejected = memories[2]
    assert rejected["experiment_id"] == 3
    assert rejected["signature"].startswith("rejected: ")
    assert rejected["detail"]["proposal"] == {"x": 2}
    store.close()


def test_memory_kinds_and_failure_analysis_after_steps(tmp_path: Path) -> None:
    gateway = FakeGateway([_proposal_text(3), _proposal_text(2, "거절 사유")])
    store, _adapter, loop = _make_loop(tmp_path, gateway=gateway)
    run_id = loop.init_run("목표", {})["run_id"]

    result = loop.run_steps(run_id, max_steps=2)
    assert result["promoted"] == 1
    memories = store.list_memories("v2_project", order="asc")
    assert [m["kind"] for m in memories] == ["promoted", "promoted", "rejected"]
    rejected = memories[-1]
    assert rejected["experiment_id"] == 3
    assert rejected["summary"]
    assert rejected["signature"] == failure_signature("rejected", rejected["summary"])
    assert rejected["detail"]["proposal"] == {"x": 2}
    assert rejected["detail"]["metrics"]["score"] == 2.0

    analysis = analyze_failures(memories)
    assert analysis["total_failures"] == 1
    assert analysis["groups"][0]["signature"] == rejected["signature"]
    events = [e["kind"] for e in store.list_events(run_id=run_id, order="asc")]
    assert "candidate_rejected" in events
    store.close()


def test_invalid_and_failed_retries_record_memories_without_step_counters(
    tmp_path: Path,
) -> None:
    adapter = V2Adapter(fail_x=999)
    gateway = FakeGateway(
        [
            "설명만 있고 JSON 없음",
            "여전히 JSON 없음",
            _proposal_text(999),
            _proposal_text(3, "복구 성공"),
        ]
    )
    store, _adapter, loop = _make_loop(
        tmp_path,
        adapter=adapter,
        gateway=gateway,
        auto_resume=True,
        max_consecutive_errors=3,
        retry_sleep_s=0.0,
        sleep=lambda _s: None,
    )
    run_id = loop.init_run("목표", {})["run_id"]
    result = loop.run_steps(run_id, max_steps=1)

    assert result["steps_run"] == 1
    assert result["evaluated"] == 1
    assert result["promoted"] == 1
    assert result["invalid"] == 1
    assert len(result["errors"]) == 2
    assert result["status"] == "paused"
    assert result["stop_reason"] == "step_budget"
    assert store.get_run(run_id)["steps_done"] == 1  # type: ignore[index]

    memories = store.list_memories("v2_project", order="asc")
    assert [m["kind"] for m in memories] == ["promoted", "invalid", "failed", "promoted"]
    invalid_memory, failed_memory = memories[1], memories[2]
    assert invalid_memory["signature"].startswith("invalid: ")
    assert invalid_memory["detail"]["error"]
    assert failed_memory["signature"] == "failed: 평가 폭발"
    assert failed_memory["detail"]["stage"] == "evaluate"
    assert failed_memory["detail"]["proposal"] == {"x": 999}
    analysis = analyze_failures(memories)
    assert analysis["total_failures"] == 2
    assert analysis["unique_signatures"] == 2

    events = store.list_events(run_id=run_id, order="asc")
    auto_events = [e for e in events if e["kind"] == "auto_resume"]
    assert [e["payload"]["kind"] for e in auto_events] == [
        "proposal_invalid",
        "experiment_failed",
    ]
    assert [e["payload"]["attempt"] for e in auto_events] == [1, 2]
    assert sum(1 for e in events if e["kind"] == "step_completed") == 1
    store.close()


def test_auto_resume_gateway_retry_success_and_terminal(tmp_path: Path) -> None:
    sleeps: list[float] = []
    gateway = FakeGateway([GatewayError("gateway down"), _proposal_text(3)])
    store, _adapter, loop = _make_loop(
        tmp_path / "retry_ok",
        gateway=gateway,
        auto_resume=True,
        max_consecutive_errors=2,
        retry_sleep_s=0.5,
        sleep=sleeps.append,
    )
    run_id = loop.init_run("목표", {})["run_id"]
    result = loop.run_steps(run_id, max_steps=1)
    assert result["steps_run"] == 1
    assert result["evaluated"] == 1
    assert result["promoted"] == 1
    assert result["errors"] == ["gateway down"]
    assert result["status"] == "paused"
    assert result["stop_reason"] == "step_budget"
    assert sleeps == [0.5]
    events = store.list_events(run_id=run_id, order="asc")
    gateway_errors = [e for e in events if e["kind"] == "gateway_error"]
    assert len(gateway_errors) == 1
    assert gateway_errors[0]["payload"]["will_retry"] is True
    assert gateway_errors[0]["payload"]["stop_reason"] is None
    assert gateway_errors[0]["payload"]["attempt"] == 1
    auto = [e for e in events if e["kind"] == "auto_resume"]
    assert len(auto) == 1
    assert auto[0]["payload"]["kind"] == "gateway_error"
    assert auto[0]["payload"]["attempt"] == 1
    assert auto[0]["payload"]["max_consecutive_errors"] == 2
    assert auto[0]["payload"]["sleep_s"] == 0.5
    store.close()

    terminal_sleeps: list[float] = []
    terminal_gateway = FakeGateway([GatewayError("e1"), GatewayError("e2")])
    store2, _adapter2, loop2 = _make_loop(
        tmp_path / "retry_fail",
        gateway=terminal_gateway,
        auto_resume=True,
        max_consecutive_errors=2,
        retry_sleep_s=0.7,
        sleep=terminal_sleeps.append,
    )
    run2 = loop2.init_run("목표", {})["run_id"]
    terminal = loop2.run_steps(run2, max_steps=1)
    assert terminal["steps_run"] == 0
    assert terminal["evaluated"] == 0
    assert terminal["promoted"] == 0
    assert terminal["status"] == "paused"
    assert terminal["stop_reason"] == "gateway_error: e2"
    assert terminal["errors"] == ["e1", "e2"]
    assert terminal_sleeps == [0.7]
    assert store2.get_run(run2)["steps_done"] == 0  # type: ignore[index]
    events2 = store2.list_events(run_id=run2, order="asc")
    gateway_errors2 = [e for e in events2 if e["kind"] == "gateway_error"]
    assert [e["payload"]["will_retry"] for e in gateway_errors2] == [True, False]
    assert gateway_errors2[-1]["payload"]["stop_reason"] == "gateway_error: e2"
    assert len([e for e in events2 if e["kind"] == "auto_resume"]) == 1
    store2.close()


def test_auto_resume_terminal_invalid_and_eval_failure_count_one_step(tmp_path: Path) -> None:
    gateway = FakeGateway(["bad1", "bad2", "bad3", "bad4"])
    store, _adapter, loop = _make_loop(
        tmp_path / "invalid",
        gateway=gateway,
        auto_resume=True,
        max_consecutive_errors=2,
        retry_sleep_s=0.0,
        sleep=lambda _s: None,
    )
    run_id = loop.init_run("목표", {})["run_id"]
    result = loop.run_steps(run_id, max_steps=5)
    assert result["steps_run"] == 1
    assert result["evaluated"] == 0
    assert result["invalid"] == 2
    assert result["promoted"] == 0
    assert result["status"] == "paused"
    assert str(result["stop_reason"]).startswith("proposal_invalid:")
    assert len(result["errors"]) == 2
    assert store.get_run(run_id)["steps_done"] == 1  # type: ignore[index]
    assert store.count_experiments(project="v2_project") == 3
    assert store.count_memories("v2_project", kind="invalid") == 2
    assert len(gateway.responses) == 0
    store.close()

    adapter = V2Adapter(fail_x=999)
    gateway2 = FakeGateway([_proposal_text(999), _proposal_text(999), _proposal_text(3)])
    store2, _adapter2, loop2 = _make_loop(
        tmp_path / "failed",
        adapter=adapter,
        gateway=gateway2,
        auto_resume=True,
        max_consecutive_errors=2,
        retry_sleep_s=0.0,
        sleep=lambda _s: None,
    )
    run2 = loop2.init_run("목표", {})["run_id"]
    result2 = loop2.run_steps(run2, max_steps=5)
    assert result2["steps_run"] == 1
    assert result2["evaluated"] == 1
    assert result2["promoted"] == 0
    assert result2["invalid"] == 0
    assert result2["status"] == "paused"
    assert result2["stop_reason"] == "experiment_failed: 평가 폭발"
    assert result2["errors"] == ["평가 폭발", "평가 폭발"]
    assert store2.get_run(run2)["steps_done"] == 1  # type: ignore[index]
    assert store2.count_memories("v2_project", kind="failed") == 2
    assert store2.count_experiments(project="v2_project") == 3
    assert len(gateway2.responses) == 1
    store2.close()


def test_auto_resume_consecutive_errors_reset_after_success(tmp_path: Path) -> None:
    sleeps: list[float] = []
    gateway = FakeGateway(
        [
            GatewayError("g1"),
            _proposal_text(3),
            GatewayError("g2"),
            _proposal_text(5),
        ]
    )
    store, _adapter, loop = _make_loop(
        tmp_path,
        gateway=gateway,
        auto_resume=True,
        max_consecutive_errors=2,
        retry_sleep_s=0.25,
        sleep=sleeps.append,
    )
    run_id = loop.init_run("목표", {})["run_id"]
    result = loop.run_steps(run_id, max_steps=2)
    assert result["steps_run"] == 2
    assert result["promoted"] == 2
    assert result["errors"] == ["g1", "g2"]
    assert result["status"] == "paused"
    assert result["stop_reason"] == "step_budget"
    assert sleeps == [0.25, 0.25]
    assert store.get_champion("v2_project")["proposal"] == {"x": 5}  # type: ignore[index]
    assert store.get_run(run_id)["steps_done"] == 2  # type: ignore[index]
    store.close()


def test_target_auto_stop_initial_after_baseline_and_after_step(tmp_path: Path) -> None:
    # 1) 이미 챔피언이 목표를 달성한 상태로 run_steps 시작 → LLM 호출 없이 완료
    gateway = FakeGateway([])
    store, _adapter, loop = _make_loop(
        tmp_path / "initial",
        gateway=gateway,
        target_metric="score",
        target_value=1.0,
    )
    run_id = loop.init_run("목표", {})["run_id"]
    result = loop.run_steps(run_id, max_steps=5)
    assert result["status"] == "completed"
    assert result["stop_reason"] == "target_reached: score=1 >= 1"
    assert result["steps_run"] == 0
    assert result["evaluated"] == 0
    assert result["champion_experiment_id"] == 1
    assert len(gateway.calls) == 0
    assert store.get_run(run_id)["status"] == "completed"  # type: ignore[index]
    events = store.list_events(run_id=run_id, order="asc")
    kinds = [e["kind"] for e in events]
    assert "target_reached" in kinds
    assert kinds[-1] == "run_completed"
    target_event = next(e for e in events if e["kind"] == "target_reached")
    assert target_event["payload"]["metric"] == "score"
    assert target_event["payload"]["value"] == 1.0
    assert target_event["payload"]["target"] == 1.0
    assert target_event["payload"]["mode"] == "max"
    assert target_event["payload"]["stop_reason"] == "target_reached: score=1 >= 1"
    completed = next(e for e in events if e["kind"] == "run_completed")
    assert completed["payload"]["steps_run"] == 0
    store.close()

    # 2) 챔피언이 없던 run을 ensure_baseline한 직후 목표 달성 → baseline 평가 후 완료
    store2, _adapter2, loop2 = _make_loop(
        tmp_path / "baseline",
        gateway=FakeGateway([]),
        target_metric="score",
        target_value=1.0,
    )
    run2 = store2.create_run("v2_project", "목표", {})
    result2 = loop2.run_steps(run2, max_steps=5)
    assert result2["status"] == "completed"
    assert result2["steps_run"] == 0
    assert result2["champion_experiment_id"] == 1
    assert len(store2.list_events(run_id=run2, order="asc"))
    kinds2 = [e["kind"] for e in store2.list_events(run_id=run2, order="asc")]
    assert kinds2.index("champion_promoted") < kinds2.index("target_reached")
    assert kinds2[-1] == "run_completed"
    assert store2.get_run(run2)["status"] == "completed"  # type: ignore[index]
    store2.close()

    # 3) 거절 1회 후 다음 스텝에서 목표 달성 → 즉시 completed, 추가 스텝/호출 없음
    gateway3 = FakeGateway([_proposal_text(1), _proposal_text(3)])
    store3, _adapter3, loop3 = _make_loop(
        tmp_path / "after_step",
        gateway=gateway3,
        target_metric="score",
        target_value=3.0,
    )
    run3 = loop3.init_run("목표", {})["run_id"]
    result3 = loop3.run_steps(run3, max_steps=10)
    assert result3["status"] == "completed"
    assert result3["stop_reason"] == "target_reached: score=3 >= 3"
    assert result3["steps_run"] == 2
    assert result3["evaluated"] == 2
    assert result3["promoted"] == 1
    assert result3["champion_score"] == 3.0
    assert len(gateway3.calls) == 2
    assert store3.get_run(run3)["status"] == "completed"  # type: ignore[index]
    kinds3 = [e["kind"] for e in store3.list_events(run_id=run3, order="asc")]
    assert kinds3[-2:] == ["target_reached", "run_completed"]
    assert "run_paused" not in kinds3
    store3.close()


def test_target_auto_stop_min_guardrail_and_max_guardrail(tmp_path: Path) -> None:
    # min 가드레일(risk <= target)
    store, _adapter, loop = _make_loop(
        tmp_path / "min_mode",
        adapter=V2Adapter(guardrail_metric="risk", guardrail_mode="min", guardrail_limit=5.0),
        gateway=FakeGateway([]),
        target_metric="risk",
        target_value=1.0,
    )
    run_id = loop.init_run("목표", {})["run_id"]
    result = loop.run_steps(run_id, max_steps=1)
    assert result["status"] == "completed"
    assert result["stop_reason"] == "target_reached: risk=1 <= 1"
    assert result["steps_run"] == 0
    target_event = next(
        e
        for e in store.list_events(run_id=run_id, order="asc")
        if e["kind"] == "target_reached"
    )
    assert target_event["payload"]["mode"] == "min"
    store.close()

    # max 가드레일(guard >= target)은 스텝 평가 후 도달
    adapter2 = V2Adapter(guardrail_metric="guard", guardrail_mode="max", guardrail_limit=100.0)
    gateway2 = FakeGateway([_proposal_text(3)])
    store2, _adapter2, loop2 = _make_loop(
        tmp_path / "max_mode",
        adapter=adapter2,
        gateway=gateway2,
        target_metric="guard",
        target_value=3.0,
    )
    run2 = loop2.init_run("목표", {})["run_id"]
    result2 = loop2.run_steps(run2, max_steps=5)
    assert result2["status"] == "completed"
    assert result2["stop_reason"] == "target_reached: guard=3 >= 3"
    assert result2["steps_run"] == 1
    assert result2["promoted"] == 1
    store2.close()


def test_memory_write_failure_does_not_break_loop(tmp_path: Path) -> None:
    gateway = FakeGateway([_proposal_text(3)])
    store, _adapter, loop = _make_loop(tmp_path, gateway=gateway)

    def boom(*_args: Any, **_kwargs: Any) -> int:
        raise RuntimeError("memory down")

    store.add_memory = boom  # type: ignore[method-assign]
    run_id = loop.init_run("목표", {})["run_id"]
    result = loop.run_steps(run_id, max_steps=1)
    assert result["steps_run"] == 1
    assert result["promoted"] == 1
    assert result["status"] == "paused"
    assert store.get_champion("v2_project")["proposal"] == {"x": 3}  # type: ignore[index]
    store.close()
