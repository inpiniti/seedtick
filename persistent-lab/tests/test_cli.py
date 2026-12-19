from __future__ import annotations

import json
from collections import deque
from pathlib import Path
from typing import Any

import pytest

from persistent_lab.cli import main
from persistent_lab.types import ChatResult


def _policy_proposal_content(q: float = 0.7) -> str:
    payload = {
        "rationale": "임계 분위수를 조정한다",
        "proposal": {
            "cache_model": "V5_OLD",
            "policy": {"q": q, "sell_streak": 3},
        },
    }
    return json.dumps(payload, ensure_ascii=False)


class FakeGatewayClient:
    models_payload: list[dict[str, Any]] = [
        {
            "id": "weak-model",
            "intelligenceIndex": 10,
            "supportsStructuredOutput": True,
            "contextLength": 100000,
        },
        {
            "id": "best-model",
            "intelligenceIndex": 50,
            "supportsStructuredOutput": True,
            "contextLength": 200000,
        },
    ]
    responses: list[Any] = []
    instances: list[FakeGatewayClient] = []

    def __init__(self, config: Any) -> None:
        self.config = config
        self.pinned_model = config.gateway_model
        self.queue = deque(type(self).responses)
        self.calls: list[dict[str, Any]] = []
        self.closed = False
        type(self).instances.append(self)

    def list_models(self) -> list[dict[str, Any]]:
        return [dict(m) for m in type(self).models_payload]

    def chat_completion(self, messages: list[dict[str, str]], **kwargs: Any) -> ChatResult:
        self.calls.append({"messages": messages, **kwargs})
        if not self.queue:
            raise AssertionError("예상하지 못한 chat_completion 호출")
        item = self.queue.popleft()
        if isinstance(item, BaseException):
            raise item
        return ChatResult(content=item, requested_model="fake", response_model="fake")

    def close(self) -> None:
        self.closed = True


@pytest.fixture()
def fake_gateway(monkeypatch: pytest.MonkeyPatch) -> type[FakeGatewayClient]:
    FakeGatewayClient.responses = []
    FakeGatewayClient.instances = []
    monkeypatch.setattr("persistent_lab.cli.GatewayClient", FakeGatewayClient)
    return FakeGatewayClient


def _init_args(state: Path, data_dir: Path, *extra: str) -> list[str]:
    return [
        "init",
        "--timing-data-dir",
        str(data_dir),
        "--policy-seeds",
        "2",
        "--late-seeds",
        "1",
        "--state-dir",
        str(state),
        *extra,
    ]


def test_cli_init_and_status_json(
    tmp_path: Path, synthetic_timing_dir: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    state = tmp_path / "state"
    rc = main(_init_args(state, synthetic_timing_dir, "--goal", "CLI 연구", "--json"))
    assert rc == 0
    init_payload = json.loads(capsys.readouterr().out)
    assert init_payload["run_id"] == 1
    assert init_payload["status"] == "paused"
    assert init_payload["stop_reason"] == "initialized"
    assert init_payload["baseline"]["status"] == "promoted"
    assert init_payload["baseline"]["bootstrapped"] is True
    assert init_payload["champion"]["experiment_id"] == 1
    assert (state / "persistent_lab.sqlite3").exists()
    artifact_dir = Path(init_payload["baseline"]["artifact_dir"])
    assert artifact_dir.is_dir()
    assert (artifact_dir / "metrics.json").is_file()
    assert (artifact_dir / "evaluation.json").is_file()
    assert (artifact_dir / "summary.txt").is_file()

    rc = main(["status", "--state-dir", str(state), "--json", "--limit", "5"])
    assert rc == 0
    status = json.loads(capsys.readouterr().out)
    assert status["project"] == "timing_drill"
    assert status["run"]["id"] == 1
    assert status["run"]["goal"] == "CLI 연구"
    assert status["run"]["status"] == "paused"
    assert status["champion"]["experiment_id"] == 1
    assert len(status["experiments"]) == 1
    assert status["experiments"][0]["status"] == "promoted"
    assert any(e["kind"] == "run_initialized" for e in status["events"])


def test_cli_run_latest_and_auto_new_run(
    tmp_path: Path,
    synthetic_timing_dir: Path,
    fake_gateway: type[FakeGatewayClient],
    capsys: pytest.CaptureFixture[str],
) -> None:
    state = tmp_path / "state"
    assert main(_init_args(state, synthetic_timing_dir, "--json")) == 0
    capsys.readouterr()

    fake_gateway.responses = [_policy_proposal_content(0.7)]
    rc = main(
        ["run", "--steps", "1", "--state-dir", str(state), "--json"]
    )
    assert rc == 0
    run_payload = json.loads(capsys.readouterr().out)
    assert run_payload["run_id"] == 1
    assert run_payload["steps_run"] == 1
    assert run_payload["evaluated"] == 1
    assert run_payload["invalid"] == 0
    assert run_payload["status"] == "paused"
    assert run_payload["stop_reason"] == "step_budget"
    assert "initialized" not in run_payload
    assert len(fake_gateway.instances) == 1
    assert fake_gateway.instances[0].closed is True
    assert len(fake_gateway.instances[0].calls) == 1
    call = fake_gateway.instances[0].calls[0]
    assert call["response_format"] == {"type": "json_object"}
    assert call["temperature"] == 0.2
    assert call["messages"][0]["role"] == "system"

    assert main(["status", "--state-dir", str(state), "--json"]) == 0
    status = json.loads(capsys.readouterr().out)
    assert status["run"]["steps_done"] == 1
    assert len(status["experiments"]) == 2
    experiment = status["experiments"][0]
    assert experiment["proposal"]["cache_model"] == "V5_OLD"
    assert experiment["proposal"]["policy"]["q"] == 0.7
    assert experiment["status"] in {"promoted", "rejected"}
    assert experiment["rationale"] == "임계 분위수를 조정한다"

    # --new-run: 새 실행을 만들고 init + 1스텝 진행
    fake_gateway.responses = [_policy_proposal_content(0.6)]
    args = [
        "run",
        "--new-run",
        "--goal",
        "새 실행 목표",
        "--steps",
        "1",
        "--mode",
        "policy",
        "--timing-data-dir",
        str(synthetic_timing_dir),
        "--policy-seeds",
        "1",
        "--late-seeds",
        "1",
        "--state-dir",
        str(state),
        "--json",
    ]
    assert main(args) == 0
    new_payload = json.loads(capsys.readouterr().out)
    assert new_payload["run_id"] == 2
    assert new_payload["initialized"]["run_id"] == 2
    assert new_payload["initialized"]["baseline_experiment_id"] == 1
    assert new_payload["steps_run"] == 1
    assert new_payload["status"] == "paused"
    assert fake_gateway.instances[-1].closed is True

    assert main(["status", "--state-dir", str(state), "--json"]) == 0
    status = json.loads(capsys.readouterr().out)
    assert status["run"]["id"] == 2
    assert status["run"]["goal"] == "새 실행 목표"


def test_cli_run_time_budget_and_errors(
    tmp_path: Path,
    synthetic_timing_dir: Path,
    fake_gateway: type[FakeGatewayClient],
    capsys: pytest.CaptureFixture[str],
) -> None:
    state = tmp_path / "state"
    assert main(_init_args(state, synthetic_timing_dir, "--json")) == 0
    capsys.readouterr()

    # steps=0 무제한은 max-seconds 필수
    rc = main(["run", "--run-id", "1", "--steps", "0", "--state-dir", str(state)])
    assert rc == 1
    captured = capsys.readouterr()
    assert "오류:" in captured.err
    assert "--max-seconds" in captured.err or "max_seconds" in captured.err

    # max-seconds=0이면 LLM 호출 없이 time_budget으로 종료
    rc = main(
        [
            "run",
            "--run-id",
            "1",
            "--steps",
            "0",
            "--max-seconds",
            "0",
            "--state-dir",
            str(state),
            "--json",
        ]
    )
    assert rc == 0
    payload = json.loads(capsys.readouterr().out)
    assert payload["steps_run"] == 0
    assert payload["stop_reason"] == "time_budget"
    assert payload["champion_experiment_id"] == 1
    assert fake_gateway.instances[-1].calls == []
    assert fake_gateway.instances[-1].closed is True

    # --run-id + --new-run 충돌
    rc = main(
        [
            "run",
            "--new-run",
            "--run-id",
            "1",
            "--steps",
            "1",
            "--timing-data-dir",
            str(synthetic_timing_dir),
            "--state-dir",
            str(state),
            "--json",
        ]
    )
    assert rc == 1
    error_payload = json.loads(capsys.readouterr().out)
    assert error_payload["ok"] is False
    assert "--new-run" in error_payload["error"]

    # 존재하지 않는 run
    rc = main(
        [
            "run",
            "--run-id",
            "99",
            "--steps",
            "1",
            "--timing-data-dir",
            str(synthetic_timing_dir),
            "--state-dir",
            str(state),
            "--json",
        ]
    )
    assert rc == 1
    error_payload = json.loads(capsys.readouterr().out)
    assert error_payload["ok"] is False
    assert "99" in error_payload["error"]


def test_cli_status_no_runs_and_unknown_run(
    tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    state = tmp_path / "state"
    rc = main(["status", "--state-dir", str(state), "--json"])
    assert rc == 0
    payload = json.loads(capsys.readouterr().out)
    assert payload["run"] is None
    assert payload["champion"] is None
    assert payload["experiments"] == []
    assert payload["events"] == []

    rc = main(["status", "--state-dir", str(state), "--run-id", "123", "--json"])
    assert rc == 1
    captured = capsys.readouterr()
    error_payload = json.loads(captured.out)
    assert error_payload["ok"] is False
    assert "123" in error_payload["error"]
    assert "오류:" in captured.err


def test_cli_models_json_and_pinned(
    tmp_path: Path,
    fake_gateway: type[FakeGatewayClient],
    capsys: pytest.CaptureFixture[str],
) -> None:
    state = tmp_path / "state"
    assert main(["models", "--state-dir", str(state), "--json"]) == 0
    payload = json.loads(capsys.readouterr().out)
    assert payload["selected"] == "best-model"
    assert payload["pinned_model"] is None
    assert payload["count"] == 2
    assert [m["id"] for m in payload["models"]] == ["weak-model", "best-model"]
    assert fake_gateway.instances[-1].closed is True

    assert (
        main(["models", "--model", "pinned-x", "--state-dir", str(state), "--json"])
        == 0
    )
    pinned = json.loads(capsys.readouterr().out)
    assert pinned["pinned_model"] == "pinned-x"
    assert pinned["selected"] == "pinned-x"


def test_cli_human_output(
    tmp_path: Path,
    synthetic_timing_dir: Path,
    fake_gateway: type[FakeGatewayClient],
    capsys: pytest.CaptureFixture[str],
) -> None:
    state = tmp_path / "state"
    assert main(_init_args(state, synthetic_timing_dir)) == 0
    init_out = capsys.readouterr().out
    assert "실행 생성: run_id=1" in init_out
    assert "기본 챔피언" in init_out

    assert main(["status", "--state-dir", str(state)]) == 0
    status_out = capsys.readouterr().out
    assert "프로젝트: timing_drill" in status_out
    assert "실행: run_id=1" in status_out
    assert "챔피언: experiment_id=1" in status_out

    assert main(["models", "--state-dir", str(state)]) == 0
    models_out = capsys.readouterr().out
    assert "자동 선택: best-model" in models_out
    assert "- best-model" in models_out

    fake_gateway.responses = [_policy_proposal_content(0.7)]
    assert main(
        ["run", "--run-id", "1", "--steps", "1", "--state-dir", str(state)]
    ) == 0
    run_out = capsys.readouterr().out
    assert "실행 1 (timing_drill)" in run_out
    assert "스텝 1회" in run_out
    assert "챔피언: experiment_id=" in run_out
