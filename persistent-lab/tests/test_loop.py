from __future__ import annotations

import json
from collections import deque
from collections.abc import Callable, Mapping
from pathlib import Path
from typing import Any

import pytest

from persistent_lab.gateway import GatewayError
from persistent_lab.loop import PersistentLoop
from persistent_lab.projects.base import ProjectAdapter
from persistent_lab.scoring import Guardrail, ScoringPolicy
from persistent_lab.store import StateStore
from persistent_lab.types import (
    ChatResult,
    EvaluationError,
    EvaluationResult,
    PersistentLabError,
    ProposalError,
)


class DummyAdapter(ProjectAdapter):
    name = "dummy_project"
    title = "더미 프로젝트"

    def __init__(
        self,
        *,
        min_delta: float = 1.0,
        guardrail_limit: float = 2.0,
        risk_multiplier: float = 1.0,
        fail_baseline: bool = False,
    ) -> None:
        self.min_delta = min_delta
        self.guardrail_limit = guardrail_limit
        self.risk_multiplier = risk_multiplier
        self.fail_baseline = fail_baseline
        self.evaluations: list[dict[str, Any]] = []
        self.work_dirs: list[Path] = []
        self.guidance_calls = 0

    def baseline_proposal(self) -> dict[str, Any]:
        return {"x": 1}

    def scoring_policy(self) -> ScoringPolicy:
        return ScoringPolicy(
            primary_metric="score",
            primary_mode="max",
            min_delta=self.min_delta,
            guardrails=(Guardrail("risk", self.guardrail_limit, "min"),),
        )

    def proposal_guidance(self) -> str:
        self.guidance_calls += 1
        return '[더미 제안 스키마] {"x": 양의 정수}'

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
        if self.fail_baseline and x == 1:
            raise EvaluationError("기본 평가 실패")
        if x == 999:
            raise EvaluationError("평가 폭발")
        self.evaluations.append(proposal)
        self.work_dirs.append(Path(work_dir))
        work_dir.mkdir(parents=True, exist_ok=True)
        (work_dir / "artifact.txt").write_text(f"artifact-{x}", encoding="utf-8")
        metrics = {"score": float(x), "risk": float(x) * self.risk_multiplier}
        return EvaluationResult(
            metrics=metrics,
            summary=f"x={x} 평가 결과",
            artifacts={"artifact": "artifact.txt"},
        )


class FakeGateway:
    def __init__(self, responses: list[Any], *, on_call: Callable[[], None] | None = None) -> None:
        self.responses = deque(responses)
        self.calls: list[dict[str, Any]] = []
        self.on_call = on_call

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
        if self.on_call is not None:
            self.on_call()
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
    adapter: DummyAdapter | None = None,
    gateway: Any = None,
    clock: Callable[[], float] | None = None,
) -> tuple[StateStore, DummyAdapter, PersistentLoop]:
    store = StateStore(tmp_path / "state")
    chosen_adapter = adapter or DummyAdapter()
    kwargs: dict[str, Any] = {}
    if clock is not None:
        kwargs["clock"] = clock
    loop = PersistentLoop(store, chosen_adapter, gateway, **kwargs)
    return store, chosen_adapter, loop


def test_init_run_bootstraps_baseline_without_gateway(tmp_path: Path) -> None:
    store, adapter, loop = _make_loop(tmp_path)
    result = loop.init_run("타이밍 연구 목표", {"mode": "policy"})
    run_id = result["run_id"]
    assert result["status"] == "paused"
    assert result["stop_reason"] == "initialized"
    baseline = result["baseline"]
    assert baseline["status"] == "promoted"
    assert baseline["bootstrapped"] is True
    assert baseline["promoted"] is True
    assert baseline["experiment_id"] == 1
    assert baseline["score"] == 1.0
    assert baseline["metrics"] == {"score": 1.0, "risk": 1.0}
    assert baseline["artifact_dir"] == str(loop.champion_dir)
    assert adapter.guidance_calls == 0
    assert len(adapter.evaluations) == 1

    champion = store.get_champion("dummy_project")
    assert champion is not None
    assert champion["experiment_id"] == 1
    assert champion["proposal"] == {"x": 1}
    assert champion["metrics"] == {"score": 1.0, "risk": 1.0}
    assert champion["artifact_dir"] == str(loop.champion_dir)
    assert (loop.champion_dir / "artifact.txt").read_text(encoding="utf-8") == "artifact-1"
    assert not loop.staging_root.exists()

    run = store.get_run(run_id)
    assert run is not None
    assert run["status"] == "paused"
    assert run["stop_reason"] == "initialized"
    assert run["goal"] == "타이밍 연구 목표"
    assert run["config"] == {"mode": "policy"}

    exp = store.get_experiment(1)
    assert exp is not None
    assert exp["status"] == "promoted"
    assert exp["valid"] is True
    assert exp["promoted"] is True
    assert exp["artifact_dir"] == str(loop.champion_dir)
    assert exp["rationale"] == "baseline bootstrap (LLM 없이 기본 제안 평가)"
    assert exp["model_used"] is None
    event_kinds = [e["kind"] for e in store.list_events(run_id=run_id, order="asc")]
    assert event_kinds[0] == "run_created"
    assert "baseline_started" in event_kinds
    assert "champion_promoted" in event_kinds
    assert event_kinds[-1] == "run_initialized"

    second = loop.init_run("두 번째 목표", {})
    assert second["run_id"] != run_id
    assert second["baseline"]["bootstrapped"] is False
    assert second["baseline"]["experiment_id"] == 1
    assert second["baseline"]["status"] == "promoted"
    assert store.get_champion("dummy_project")["experiment_id"] == 1  # type: ignore[index]
    assert len(adapter.evaluations) == 1
    store.close()


def test_init_baseline_failure_marks_run_failed(tmp_path: Path) -> None:
    store, adapter, loop = _make_loop(tmp_path, DummyAdapter(fail_baseline=True))
    with pytest.raises(EvaluationError):
        loop.init_run("목표", {})
    run = store.latest_run("dummy_project")
    assert run is not None
    assert run["status"] == "failed"
    assert str(run["stop_reason"]).startswith("baseline_error:")
    assert "기본 평가 실패" in run["stop_reason"]
    assert store.get_champion("dummy_project") is None
    experiments = store.list_experiments(project="dummy_project")
    assert len(experiments) == 1
    assert experiments[0]["status"] == "failed"
    assert experiments[0]["valid"] is False
    assert experiments[0]["error"] == "기본 평가 실패"
    assert not loop.staging_root.exists()
    kinds = [e["kind"] for e in store.list_events(run_id=run["id"], order="asc")]
    assert "baseline_failed" in kinds
    store.close()


def test_run_steps_promotes_and_replaces_champion(tmp_path: Path) -> None:
    gateway = FakeGateway([_proposal_text(3, "더 좋은 제안")])
    store, adapter, loop = _make_loop(tmp_path, gateway=gateway)
    init = loop.init_run("목표 달성", {})
    run_id = init["run_id"]

    result = loop.run_steps(run_id, max_steps=1)
    assert result["run_id"] == run_id
    assert result["project"] == "dummy_project"
    assert result["status"] == "paused"
    assert result["stop_reason"] == "step_budget"
    assert result["steps_run"] == 1
    assert result["evaluated"] == 1
    assert result["promoted"] == 1
    assert result["invalid"] == 0
    assert result["errors"] == []
    assert result["champion_experiment_id"] == 2
    assert result["champion_score"] == 3.0
    assert result["champion_metrics"] == {"score": 3.0, "risk": 3.0}

    champion = store.get_champion("dummy_project")
    assert champion is not None
    assert champion["experiment_id"] == 2
    assert champion["proposal"] == {"x": 3}
    assert champion["metrics"] == {"score": 3.0, "risk": 3.0}
    assert champion["rationale"] == "더 좋은 제안"
    assert (loop.champion_dir / "artifact.txt").read_text(encoding="utf-8") == "artifact-3"
    project_dir = loop.project_dir
    assert [p.name for p in project_dir.iterdir()] == ["champion"]
    assert not loop.staging_root.exists()

    exp = store.get_experiment(2)
    assert exp is not None
    assert exp["status"] == "promoted"
    assert exp["valid"] is True
    assert exp["promoted"] is True
    assert exp["score"] == 3.0
    assert exp["metrics"] == {"score": 3.0, "risk": 3.0}
    assert exp["summary"] == "x=3 평가 결과"
    assert exp["model_used"] == "fake-model"
    assert exp["rationale"] == "더 좋은 제안"
    assert exp["artifact_dir"] == str(loop.champion_dir)
    assert exp["duration_s"] >= 0

    run = store.get_run(run_id)
    assert run is not None
    assert run["status"] == "paused"
    assert run["stop_reason"] == "step_budget"
    assert run["steps_done"] == 1
    events = store.list_events(run_id=run_id, order="asc")
    kinds = [e["kind"] for e in events]
    assert "run_started" in kinds
    assert "champion_promoted" in kinds
    assert "step_completed" in kinds
    assert kinds[-1] == "run_paused"

    assert len(gateway.calls) == 1
    call = gateway.calls[0]
    assert call["temperature"] == 0.2
    assert call["max_tokens"] == 2048
    assert call["response_format"] == {"type": "json_object"}
    assert [m["role"] for m in call["messages"]] == ["system", "user"]
    assert "목표 달성" in call["messages"][1]["content"]
    assert "더미 프로젝트" in call["messages"][1]["content"]
    assert "현재 챔피언" in call["messages"][1]["content"]
    assert '"experiment_id":1' in call["messages"][1]["content"]
    assert "더미 제안 스키마" in call["messages"][1]["content"]
    assert adapter.guidance_calls == 1
    store.close()


def test_run_steps_rejects_insufficient_improvement(tmp_path: Path) -> None:
    adapter = DummyAdapter(min_delta=2.0)
    gateway = FakeGateway([_proposal_text(2, "아쉬운 제안")])
    store, _adapter, loop = _make_loop(tmp_path, adapter, gateway)
    run_id = loop.init_run("목표", {})["run_id"]

    result = loop.run_steps(run_id, max_steps=1)
    assert result["steps_run"] == 1
    assert result["evaluated"] == 1
    assert result["promoted"] == 0
    assert result["champion_experiment_id"] == 1
    assert result["champion_score"] == 1.0
    champion = store.get_champion("dummy_project")
    assert champion["proposal"] == {"x": 1}  # type: ignore[index]
    assert (loop.champion_dir / "artifact.txt").read_text(encoding="utf-8") == "artifact-1"
    assert not loop.staging_root.exists()

    exp = store.get_experiment(2)
    assert exp is not None
    assert exp["status"] == "rejected"
    assert exp["valid"] is True
    assert exp["promoted"] is False
    assert exp["artifact_dir"] is None
    assert exp["metrics"] == {"score": 2.0, "risk": 2.0}
    assert exp["score"] == 2.0
    assert exp["summary"] == "x=2 평가 결과"
    assert exp["rationale"] == "아쉬운 제안"
    events = [e["kind"] for e in store.list_events(run_id=run_id, order="asc")]
    assert "candidate_rejected" in events
    store.close()


def test_run_steps_rejects_guardrail_violation(tmp_path: Path) -> None:
    adapter = DummyAdapter(min_delta=1.0, guardrail_limit=2.0, risk_multiplier=3.0)
    gateway = FakeGateway([_proposal_text(3)])
    store, _adapter, loop = _make_loop(tmp_path, adapter, gateway)
    run_id = loop.init_run("목표", {})["run_id"]
    result = loop.run_steps(run_id, max_steps=1)
    assert result["promoted"] == 0
    assert result["champion_experiment_id"] == 1
    exp = store.get_experiment(2)
    assert exp is not None
    assert exp["status"] == "rejected"
    assert exp["promoted"] is False
    events = store.list_events(run_id=run_id, order="asc")
    rejected = [e for e in events if e["kind"] == "candidate_rejected"]
    assert rejected and "risk" in rejected[-1]["payload"]["reason"]
    store.close()


def test_invalid_json_is_repaired_once(tmp_path: Path) -> None:
    gateway = FakeGateway(["설명만 있고 JSON 없음", _proposal_text(3, "복구 성공")])
    store, adapter, loop = _make_loop(tmp_path, gateway=gateway)
    run_id = loop.init_run("목표", {})["run_id"]
    result = loop.run_steps(run_id, max_steps=1)
    assert result["promoted"] == 1
    assert result["invalid"] == 0
    assert result["steps_run"] == 1
    assert store.get_champion("dummy_project")["experiment_id"] == 2  # type: ignore[index]
    assert len(gateway.calls) == 2
    assert gateway.calls[0]["temperature"] == 0.2
    assert gateway.calls[1]["temperature"] == 0.0
    repair_messages = gateway.calls[1]["messages"]
    assert len(repair_messages) == 4
    assert repair_messages[2]["role"] == "assistant"
    assert "설명만 있고 JSON 없음" in repair_messages[2]["content"]
    assert repair_messages[3]["role"] == "user"
    assert "다시 출력" in repair_messages[3]["content"]
    assert "더미 제안 스키마" in repair_messages[3]["content"]
    store.close()


def test_invalid_after_repair_records_invalid_experiment(tmp_path: Path) -> None:
    gateway = FakeGateway([_proposal_text(0, "잘못된 x"), _proposal_text(0, "여전히 잘못됨")])
    store, adapter, loop = _make_loop(tmp_path, gateway=gateway)
    run_id = loop.init_run("목표", {})["run_id"]
    result = loop.run_steps(run_id, max_steps=1)
    assert result["steps_run"] == 1
    assert result["evaluated"] == 0
    assert result["invalid"] == 1
    assert result["promoted"] == 0
    assert result["status"] == "paused"
    assert str(result["stop_reason"]).startswith("proposal_invalid:")
    assert "x는 양의 정수" in result["stop_reason"]
    assert result["champion_experiment_id"] == 1
    assert len(adapter.evaluations) == 1
    exp = store.get_experiment(2)
    assert exp is not None
    assert exp["status"] == "invalid"
    assert exp["valid"] is False
    assert exp["promoted"] is False
    assert exp["proposal"] == {"x": 0}
    assert exp["rationale"] == "여전히 잘못됨"
    assert exp["model_used"] == "fake-model"
    assert exp["error"] is not None
    run = store.get_run(run_id)
    assert run is not None
    assert run["steps_done"] == 1
    assert run["status"] == "paused"
    kinds = [e["kind"] for e in store.list_events(run_id=run_id, order="asc")]
    assert "proposal_invalid" in kinds
    store.close()


def test_invalid_raw_response_without_json_is_recorded(tmp_path: Path) -> None:
    gateway = FakeGateway(["쓰레기 응답 1", "쓰레기 응답 2"])
    store, adapter, loop = _make_loop(tmp_path, gateway=gateway)
    run_id = loop.init_run("목표", {})["run_id"]
    result = loop.run_steps(run_id, max_steps=1)
    assert result["invalid"] == 1
    assert result["stop_reason"].startswith("proposal_invalid:")
    exp = store.get_experiment(2)
    assert exp is not None
    assert exp["status"] == "invalid"
    assert exp["proposal"] == {"raw_response": "쓰레기 응답 2"}
    assert exp["rationale"] is None
    store.close()


def test_gateway_error_pauses_and_resumes(tmp_path: Path) -> None:
    gateway = FakeGateway(
        [
            _proposal_text(3),
            GatewayError("gateway down"),
            _proposal_text(5, "재개 개선"),
        ]
    )
    store, adapter, loop = _make_loop(tmp_path, gateway=gateway)
    run_id = loop.init_run("목표", {})["run_id"]

    first = loop.run_steps(run_id, max_steps=1)
    assert first["promoted"] == 1
    assert store.get_champion("dummy_project")["experiment_id"] == 2  # type: ignore[index]
    run = store.get_run(run_id)
    assert run is not None and run["steps_done"] == 1

    second = loop.run_steps(run_id, max_steps=1)
    assert second["steps_run"] == 0
    assert second["status"] == "paused"
    assert second["stop_reason"].startswith("gateway_error:")
    assert "gateway down" in second["stop_reason"]
    assert second["errors"] == ["gateway down"]
    assert store.get_run(run_id)["steps_done"] == 1  # type: ignore[index]
    assert store.get_champion("dummy_project")["experiment_id"] == 2  # type: ignore[index]
    assert store.count_experiments(project="dummy_project") == 2
    kinds = [e["kind"] for e in store.list_events(run_id=run_id, order="asc")]
    assert "gateway_error" in kinds

    third = loop.run_steps(run_id, max_steps=1)
    assert third["promoted"] == 1
    assert third["champion_experiment_id"] == 3
    assert third["champion_score"] == 5.0
    assert store.get_champion("dummy_project")["proposal"] == {"x": 5}  # type: ignore[index]
    assert store.get_run(run_id)["steps_done"] == 2  # type: ignore[index]
    kinds = [e["kind"] for e in store.list_events(run_id=run_id, order="asc")]
    assert kinds.count("run_resumed") >= 1
    assert len(adapter.evaluations) == 3
    store.close()


def test_evaluation_failure_recorded_and_loop_continues(tmp_path: Path) -> None:
    gateway = FakeGateway([_proposal_text(999), _proposal_text(3)])
    store, adapter, loop = _make_loop(tmp_path, gateway=gateway)
    run_id = loop.init_run("목표", {})["run_id"]

    result = loop.run_steps(run_id, max_steps=2)
    assert result["steps_run"] == 2
    assert result["evaluated"] == 2
    assert result["promoted"] == 1
    assert result["errors"] == ["평가 폭발"]
    assert result["champion_experiment_id"] == 3
    assert result["champion_score"] == 3.0
    failed = store.get_experiment(2)
    assert failed is not None
    assert failed["status"] == "failed"
    assert failed["valid"] is False
    assert failed["promoted"] is False
    assert failed["error"] == "평가 폭발"
    assert failed["artifact_dir"] is None
    assert store.get_experiment(3)["status"] == "promoted"  # type: ignore[index]
    assert store.get_run(run_id)["steps_done"] == 2  # type: ignore[index]
    assert len(adapter.work_dirs) == 2
    assert all(not path.exists() for path in adapter.work_dirs)
    assert not loop.staging_root.exists()
    kinds = [e["kind"] for e in store.list_events(run_id=run_id, order="asc")]
    assert "experiment_failed" in kinds
    assert "champion_promoted" in kinds
    store.close()


def test_step_budget_and_validation(tmp_path: Path) -> None:
    gateway = FakeGateway([_proposal_text(3), _proposal_text(5), _proposal_text(7)])
    store, adapter, loop = _make_loop(tmp_path, gateway=gateway)
    run_id = loop.init_run("목표", {})["run_id"]

    result = loop.run_steps(run_id, max_steps=2)
    assert result["steps_run"] == 2
    assert result["promoted"] == 2
    assert result["stop_reason"] == "step_budget"
    assert result["champion_score"] == 5.0
    assert len(gateway.calls) == 2
    assert len(gateway.responses) == 1
    assert store.get_run(run_id)["steps_done"] == 2  # type: ignore[index]

    with pytest.raises(ValueError):
        loop.run_steps(run_id, max_steps=0, max_seconds=None)
    with pytest.raises(ValueError):
        loop.run_steps(run_id, max_steps=-1)
    with pytest.raises(ValueError):
        loop.run_steps(run_id, max_steps=1, max_seconds=-1.0)
    with pytest.raises(PersistentLabError):
        loop.run_steps(9999, max_steps=1)
    other = store.create_run("other_project", "남의 실행", {})
    with pytest.raises(PersistentLabError):
        loop.run_steps(other, max_steps=1)
    store.close()


def test_time_budget_stops_loop(tmp_path: Path) -> None:
    class FakeClock:
        def __init__(self) -> None:
            self.now = 0.0

        def __call__(self) -> float:
            return self.now

        def advance(self, seconds: float) -> None:
            self.now += seconds

    clock = FakeClock()
    gateway = FakeGateway([_proposal_text(3), _proposal_text(5)], on_call=lambda: clock.advance(6.0))
    store, adapter, loop = _make_loop(tmp_path, gateway=gateway, clock=clock)
    run_id = loop.init_run("목표", {})["run_id"]

    result = loop.run_steps(run_id, max_steps=10, max_seconds=5.0)
    assert result["steps_run"] == 1
    assert result["promoted"] == 1
    assert result["stop_reason"] == "time_budget"
    assert result["status"] == "paused"
    assert len(gateway.calls) == 1
    store.close()


def test_run_without_gateway_reports_gateway_error(tmp_path: Path) -> None:
    store, adapter, loop = _make_loop(tmp_path, gateway=None)
    run_id = loop.init_run("목표", {})["run_id"]
    result = loop.run_steps(run_id, max_steps=1)
    assert result["steps_run"] == 0
    assert result["status"] == "paused"
    assert result["stop_reason"].startswith("gateway_error:")
    store.close()
