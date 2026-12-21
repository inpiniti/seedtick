from __future__ import annotations

import json
from collections import deque
from pathlib import Path
from typing import Any

import pytest

from persistent_lab.cli import main
from persistent_lab.gateway import GatewayError
from persistent_lab.master_prompt import REPORT_QUESTION
from persistent_lab.store import StateStore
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


def test_sequence_mode_cli_init_run_and_live_prediction(
    tmp_path: Path,
    synthetic_timing_dir: Path,
    capsys: pytest.CaptureFixture[str],
    fake_gateway: type[FakeGatewayClient],
) -> None:
    state = tmp_path / "sequence-state"
    rc = main(
        _init_args(
            state,
            synthetic_timing_dir,
            "--mode",
            "sequence",
            "--cutoff",
            "2023-01-01",
            "--val-end",
            "2025-01-01",
            "--json",
        )
    )
    assert rc == 0
    initialized = json.loads(capsys.readouterr().out)
    assert initialized["run_id"] == 1
    assert initialized["champion"]["metrics"]["mode"] == "sequence"

    fake_gateway.responses = [
        json.dumps(
            {
                "rationale": "문맥 차수를 유지해 기준 모델을 재평가한다.",
                "proposal": {"order": 4, "smoothing": 0.5},
            },
            ensure_ascii=False,
        )
    ]
    rc = main(["run", "--run-id", "1", "--steps", "1", "--state-dir", str(state), "--json"])
    assert rc == 0
    run_result = json.loads(capsys.readouterr().out)
    assert run_result["run_id"] == 1
    assert run_result["steps_run"] == 1
    assert fake_gateway.instances[-1].closed is True

    input_path = tmp_path / "live.json"
    input_path.write_text(
        json.dumps(
            {
                "history": [
                    {"holding_days": 3, "net_return_pct": 1.2},
                    {"holding_days": 7, "net_return_pct": -2.4},
                ],
                "elapsed_days": 2,
                "unrealized_return_pct": 0.8,
            }
        ),
        encoding="utf-8",
    )
    rc = main(
        [
            "predict-sequence",
            "--input-json",
            str(input_path),
            "--state-dir",
            str(state),
            "--json",
        ]
    )
    assert rc == 0
    prediction = json.loads(capsys.readouterr().out)
    assert 2 <= prediction["best"]["holding_days"] <= 60
    assert sum(pair["probability"] for pair in prediction["distribution"]) == pytest.approx(1.0)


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


def test_cli_loop_config_persist_override_and_walk_forward_flag(
    tmp_path: Path,
    synthetic_timing_dir: Path,
    fake_gateway: type[FakeGatewayClient],
    capsys: pytest.CaptureFixture[str],
) -> None:
    state = tmp_path / "state"
    rc = main(
        _init_args(
            state,
            synthetic_timing_dir,
            "--goal",
            "CLI v2 연구",
            "--walk-forward-folds",
            "4",
            "--target-metric",
            "alpha_win_rate",
            "--target-value",
            "99",
            "--auto-resume",
            "--max-consecutive-errors",
            "5",
            "--retry-sleep-s",
            "0.25",
            "--json",
        )
    )
    assert rc == 0
    init_payload = json.loads(capsys.readouterr().out)
    assert init_payload["run_id"] == 1
    assert init_payload["status"] == "paused"

    assert main(["status", "--state-dir", str(state), "--json"]) == 0
    status = json.loads(capsys.readouterr().out)
    config = status["run"]["config"]
    assert config["loop"] == {
        "target_metric": "alpha_win_rate",
        "target_value": 99.0,
        "auto_resume": True,
        "max_consecutive_errors": 5,
        "retry_sleep_s": 0.25,
    }
    assert config["walk_forward_folds"] == 4
    assert config["mode"] == "policy"
    assert config["min_delta"] is None
    assert set(config) == {
        "mode",
        "data_dir",
        "policy_seeds",
        "late_seeds",
        "cutoff",
        "eval_start",
        "val_end",
        "max_train_rows",
        "max_val_rows",
        "max_holdout_rows",
        "max_estimators",
        "n_jobs",
        "min_delta",
        "walk_forward_folds",
        "loop",
    }

    # 저장된 loop 설정이 adapter 설정으로 새지 않고 정상 1스텝이 진행된다.
    fake_gateway.responses = [_policy_proposal_content(0.7)]
    assert main(
        ["run", "--run-id", "1", "--steps", "1", "--state-dir", str(state), "--json"]
    ) == 0
    run_payload = json.loads(capsys.readouterr().out)
    assert run_payload["run_id"] == 1
    assert run_payload["steps_run"] == 1
    assert run_payload["evaluated"] == 1
    assert run_payload["status"] == "paused"
    assert run_payload["stop_reason"] == "step_budget"
    assert len(fake_gateway.instances[-1].calls) == 1

    assert main(["status", "--state-dir", str(state), "--json"]) == 0
    config = json.loads(capsys.readouterr().out)["run"]["config"]
    assert config["walk_forward_folds"] == 4
    assert config["loop"]["target_metric"] == "alpha_win_rate"
    assert config["loop"]["target_value"] == 99.0
    assert config["loop"]["auto_resume"] is True

    # CLI 옵션으로 저장된 loop 설정을 덮어쓴다 (auto-resume 해제, target 유지).
    fake_gateway.responses = [_policy_proposal_content(0.65)]
    assert main(
        [
            "run",
            "--run-id",
            "1",
            "--steps",
            "1",
            "--no-auto-resume",
            "--max-consecutive-errors",
            "7",
            "--retry-sleep-s",
            "0.5",
            "--state-dir",
            str(state),
            "--json",
        ]
    ) == 0
    override_payload = json.loads(capsys.readouterr().out)
    assert override_payload["steps_run"] == 1
    assert override_payload["evaluated"] == 1
    assert override_payload["status"] == "paused"
    assert main(["status", "--state-dir", str(state), "--json"]) == 0
    config = json.loads(capsys.readouterr().out)["run"]["config"]
    assert config["loop"] == {
        "target_metric": "alpha_win_rate",
        "target_value": 99.0,
        "auto_resume": False,
        "max_consecutive_errors": 7,
        "retry_sleep_s": 0.5,
    }
    assert config["walk_forward_folds"] == 4

    # 잘못된 --walk-forward-folds는 CLI 오류로 거부된다.
    rc = main(
        _init_args(tmp_path / "bad", synthetic_timing_dir, "--walk-forward-folds", "1", "--json")
    )
    assert rc == 1
    error_payload = json.loads(capsys.readouterr().out)
    assert error_payload["ok"] is False
    assert "walk_forward_folds" in error_payload["error"]


def test_cli_target_auto_stop_skips_llm(
    tmp_path: Path,
    synthetic_timing_dir: Path,
    fake_gateway: type[FakeGatewayClient],
    capsys: pytest.CaptureFixture[str],
) -> None:
    state = tmp_path / "state"
    assert main(
        _init_args(
            state,
            synthetic_timing_dir,
            "--target-metric",
            "alpha_win_rate",
            "--target-value",
            "0",
            "--json",
        )
    ) == 0
    capsys.readouterr()

    assert main(
        ["run", "--run-id", "1", "--steps", "2", "--state-dir", str(state), "--json"]
    ) == 0
    payload = json.loads(capsys.readouterr().out)
    assert payload["run_id"] == 1
    assert payload["status"] == "completed"
    assert str(payload["stop_reason"]).startswith("target_reached: alpha_win_rate=")
    assert payload["steps_run"] == 0
    assert payload["evaluated"] == 0
    assert payload["promoted"] == 0
    assert payload["champion_experiment_id"] == 1
    assert len(fake_gateway.instances) == 1
    assert fake_gateway.instances[0].calls == []
    assert fake_gateway.instances[0].closed is True
    assert fake_gateway.responses == []

    assert main(["status", "--state-dir", str(state), "--json"]) == 0
    status = json.loads(capsys.readouterr().out)
    assert status["run"]["status"] == "completed"
    assert status["run"]["config"]["loop"]["target_metric"] == "alpha_win_rate"
    assert status["run"]["config"]["loop"]["target_value"] == 0.0


def test_cli_run_auto_resume_retries_gateway_error(
    tmp_path: Path,
    synthetic_timing_dir: Path,
    fake_gateway: type[FakeGatewayClient],
    capsys: pytest.CaptureFixture[str],
) -> None:
    state = tmp_path / "state"
    assert main(_init_args(state, synthetic_timing_dir, "--json")) == 0
    capsys.readouterr()

    fake_gateway.responses = [GatewayError("임시 장애"), _policy_proposal_content(0.7)]
    rc = main(
        [
            "run",
            "--run-id",
            "1",
            "--steps",
            "1",
            "--auto-resume",
            "--max-consecutive-errors",
            "2",
            "--retry-sleep-s",
            "0",
            "--state-dir",
            str(state),
            "--json",
        ]
    )
    assert rc == 0
    payload = json.loads(capsys.readouterr().out)
    assert payload["run_id"] == 1
    assert payload["steps_run"] == 1
    assert payload["evaluated"] == 1
    assert payload["status"] == "paused"
    assert payload["stop_reason"] == "step_budget"
    assert payload["errors"] == ["임시 장애"]
    assert len(fake_gateway.instances[-1].calls) == 2
    assert fake_gateway.instances[-1].closed is True


def test_cli_review_errors_text_json_and_redaction(
    tmp_path: Path,
    synthetic_timing_dir: Path,
    capsys: pytest.CaptureFixture[str],
) -> None:
    state = tmp_path / "state"
    rc = main(["review", "--state-dir", str(state), "--json"])
    assert rc == 1
    captured = capsys.readouterr()
    error_payload = json.loads(captured.out)
    assert error_payload["ok"] is False
    assert "실행 기록" in error_payload["error"]
    assert "오류:" in captured.err

    rc = main(["review", "--state-dir", str(state), "--run-id", "42"])
    assert rc == 1
    captured = capsys.readouterr()
    assert captured.out == ""
    assert "42" in captured.err

    assert main(_init_args(state, synthetic_timing_dir, "--goal", "CLI 리뷰", "--json")) == 0
    capsys.readouterr()

    rc = main(
        ["review", "--run-id", "1", "--project", "other", "--state-dir", str(state), "--json"]
    )
    assert rc == 1
    mismatch = json.loads(capsys.readouterr().out)
    assert mismatch["ok"] is False
    assert "other" in mismatch["error"]

    with StateStore(state) as store:
        store.set_champion(
            "timing_drill",
            experiment_id=1,
            run_id=1,
            proposal={"mode": "model", "holdout_note": "비밀"},
            metrics={
                "val_auc": 0.61,
                "holdout_auc": 0.777,
                "nested": {"holdout_top": 99.99, "ok": 2},
            },
            score=0.61,
            artifact_dir=None,
            rationale="검증 근거\n홀드아웃 44.44",
        )
        store.add_memory(
            "timing_drill",
            "rejected",
            "가드레일 위반\n홀드아웃 55.55",
            signature="rejected: 가드레일 위반",
            run_id=1,
            experiment_id=2,
        )
        store.add_memory(
            "timing_drill",
            "failed",
            "평가 실패",
            signature="failed: 평가 실패",
            run_id=1,
            experiment_id=3,
        )

    assert main(["review", "--state-dir", str(state), "--json"]) == 0
    raw_json = capsys.readouterr().out
    payload = json.loads(raw_json)
    assert payload["project"] == "timing_drill"
    assert payload["run_id"] == 1
    assert payload["question"] == REPORT_QUESTION
    items = payload["items"]
    assert len(items) == 7
    prefixes = [
        "1. 실행 현황:",
        "2. 현재 챔피언:",
        "3. 최근 실험 흐름:",
        "4. 실패 분석:",
        "5. 장기 기억:",
        "6. 다음 실험 우선순위:",
        "7. 잠금 구간·가드레일 점검:",
    ]
    for item, prefix in zip(items, prefixes, strict=True):
        assert item.startswith(prefix)
    assert payload["report"].startswith("[Persistent Lab 쉬운 진단 리포트]\n1. 실행 현황:")
    assert payload["report"].endswith(REPORT_QUESTION)
    assert "goal=CLI 리뷰" in items[0]
    assert "status=paused" in items[0]
    assert "val_auc=0.61" in items[1]
    assert '"ok": 2' in items[1]
    assert "promoted 1건" in items[2]
    assert "총 2건, 고유 원인 2건" in items[3]
    assert "failed 1건, promoted 1건, rejected 1건" in items[4]
    assert "가드레일 위반" in items[4]
    for token in (
        "holdout",
        "holdout_note",
        "holdout_auc",
        "holdout_top",
        "0.777",
        "99.99",
        "77.7",
        "44.44",
        "55.55",
        "비밀",
    ):
        assert token not in raw_json

    assert main(["review", "--state-dir", str(state)]) == 0
    text_output = capsys.readouterr().out
    assert text_output.startswith("[Persistent Lab 쉬운 진단 리포트]\n1. 실행 현황:")
    assert text_output.rstrip().splitlines()[-1] == REPORT_QUESTION
    assert "2. 현재 챔피언:" in text_output
    assert "7. 잠금 구간·가드레일 점검:" in text_output
    for token in ("0.777", "99.99", "44.44", "55.55", "holdout"):
        assert token not in text_output
