from __future__ import annotations

import sqlite3
from pathlib import Path

import numpy as np
import pytest

from persistent_lab.store import StateStore


def test_run_lifecycle_and_persistence(tmp_path: Path) -> None:
    state_dir = tmp_path / "state"
    with StateStore(state_dir) as store:
        run_id = store.create_run("proj_a", "목표", {"mode": "policy", "k": 1})
        run = store.get_run(run_id)
        assert run is not None
        assert run["project"] == "proj_a"
        assert run["goal"] == "목표"
        assert run["status"] == "active"
        assert run["config"] == {"mode": "policy", "k": 1}
        assert run["steps_done"] == 0
        store.update_run(run_id, status="paused", stop_reason="initialized", steps_done=0)
        store.increment_run_steps(run_id, 2)
        store.increment_run_steps(run_id)
        updated = store.get_run(run_id)
        assert updated is not None
        assert updated["status"] == "paused"
        assert updated["stop_reason"] == "initialized"
        assert updated["steps_done"] == 3

        other_run = store.create_run("proj_b", "other", {})
        assert store.latest_run("proj_a")["id"] == run_id  # type: ignore[index]
        assert store.latest_run("proj_b")["id"] == other_run  # type: ignore[index]
        assert store.latest_run()["id"] == other_run  # type: ignore[index]
        assert [r["id"] for r in store.list_runs("proj_a")] == [run_id]
        assert {r["id"] for r in store.list_runs()} == {run_id, other_run}
        assert store.get_run(99999) is None

    # reopen: data persisted, WAL journal mode enabled
    with StateStore(state_dir) as reopened:
        run = reopened.get_run(run_id)
        assert run is not None
        assert run["steps_done"] == 3
        assert run["config"] == {"mode": "policy", "k": 1}
        with sqlite3.connect(reopened.db_path) as conn:
            mode = conn.execute("PRAGMA journal_mode").fetchone()[0]
        assert str(mode).lower() == "wal"


def test_experiments_and_filters(tmp_path: Path) -> None:
    with StateStore(tmp_path) as store:
        run_a = store.create_run("proj_a", "goal", {})
        run_b = store.create_run("proj_b", "goal", {})
        exp1 = store.record_experiment(run_a, {"x": 1}, status="running", rationale="첫 시도")
        exp2 = store.record_experiment(run_a, {"x": 2}, model_used="m1")
        exp3 = store.record_experiment(run_b, {"x": 3})
        store.update_experiment(
            exp1,
            status="promoted",
            valid=True,
            promoted=True,
            metrics={"score": 1.5},
            summary="요약",
            score=1.5,
            duration_s=0.125,
            artifact_dir="/tmp/champ",
        )
        store.update_experiment(
            exp2,
            status="failed",
            valid=False,
            promoted=False,
            metrics={"score": None},
            error="boom",
            duration_s=0.5,
        )
        got = store.get_experiment(exp1)
        assert got is not None
        assert got["proposal"] == {"x": 1}
        assert got["metrics"] == {"score": 1.5}
        assert got["status"] == "promoted"
        assert got["valid"] is True
        assert got["promoted"] is True
        assert got["score"] == 1.5
        assert got["summary"] == "요약"
        assert got["rationale"] == "첫 시도"
        assert got["artifact_dir"] == "/tmp/champ"

        failed = store.get_experiment(exp2)
        assert failed is not None
        assert failed["valid"] is False
        assert failed["promoted"] is False
        assert failed["error"] == "boom"
        assert failed["model_used"] == "m1"
        assert failed["metrics"] == {"score": None}

        assert [e["id"] for e in store.list_experiments(run_id=run_a)] == [exp2, exp1]
        assert [e["id"] for e in store.list_experiments(run_id=run_a, order="asc")] == [
            exp1,
            exp2,
        ]
        assert [e["id"] for e in store.list_experiments(run_id=run_a, limit=1)] == [exp2]
        assert {e["id"] for e in store.list_experiments(project="proj_a")} == {exp1, exp2}
        assert [e["id"] for e in store.list_experiments(project="proj_b")] == [exp3]
        assert store.count_experiments(run_id=run_a) == 2
        assert store.count_experiments(project="proj_b") == 1
        assert store.count_experiments() == 3
        assert store.get_experiment(99999) is None
        assert store.list_experiments(run_id=run_a, limit=0) == []


def test_champion_upsert_and_events(tmp_path: Path) -> None:
    with StateStore(tmp_path) as store:
        run_id = store.create_run("proj", "goal", {})
        assert store.get_champion("proj") is None
        store.set_champion(
            "proj",
            experiment_id=1,
            run_id=run_id,
            proposal={"x": 1},
            metrics={"score": 1.0},
            score=1.0,
            artifact_dir="a1",
            rationale="r1",
        )
        champ = store.get_champion("proj")
        assert champ is not None
        assert champ["experiment_id"] == 1
        assert champ["proposal"] == {"x": 1}
        assert champ["metrics"] == {"score": 1.0}
        assert champ["artifact_dir"] == "a1"
        assert champ["rationale"] == "r1"
        store.set_champion(
            "proj",
            experiment_id=2,
            run_id=run_id,
            proposal={"x": 2},
            metrics={"score": 2.0},
            score=2.0,
            artifact_dir="a2",
            rationale="r2",
        )
        champ = store.get_champion("proj")
        assert champ is not None
        assert champ["experiment_id"] == 2
        assert champ["artifact_dir"] == "a2"

        store.add_event(run_id, "evt", {"msg": "한글", "n": np.int64(3), "arr": np.array([1.0, 2.0])})
        store.add_event(run_id, "evt2", {"bad": float("nan")})
        store.add_event(None, "global", {"ok": True})
        events = store.list_events(run_id=run_id)
        assert [e["kind"] for e in events] == ["evt2", "evt"]
        assert events[1]["payload"] == {"msg": "한글", "n": 3, "arr": [1.0, 2.0]}
        assert events[0]["payload"] == {"bad": None}
        assert [e["kind"] for e in store.list_events(run_id=run_id, order="asc")] == [
            "evt",
            "evt2",
        ]
        assert store.list_events(limit=10)[0]["kind"] == "global"
        assert len(store.list_events(run_id=run_id, limit=1)) == 1


def test_memories_store_list_count_and_filters(tmp_path: Path) -> None:
    state_dir = tmp_path / "state"
    with StateStore(state_dir) as store:
        run_a = store.create_run("proj_a", "goal", {})
        run_b = store.create_run("proj_b", "goal", {})
        first = store.add_memory(
            "proj_a",
            "rejected",
            "가드레일 위반",
            signature="rejected: 가드레일 위반",
            run_id=run_a,
            experiment_id=2,
            detail={"reason": "risk 악화", "metrics": {"score": 1.0}},
        )
        second = store.add_memory(
            "proj_a",
            "promoted",
            "승격: score 개선",
            run_id=run_a,
            experiment_id=3,
            detail={"nested": {"ok": True}},
        )
        third = store.add_memory(
            "proj_b",
            "failed",
            "평가 실패",
            signature="failed: 평가 실패",
            run_id=run_b,
            experiment_id=1,
        )
        assert first < second < third
        assert store.count_memories() == 3
        assert store.count_memories("proj_a") == 2
        assert store.count_memories("proj_a", kind="rejected") == 1
        assert store.count_memories(run_id=run_b) == 1

        memories = store.list_memories("proj_a")
        assert [m["kind"] for m in memories] == ["promoted", "rejected"]
        assert memories[0]["summary"] == "승격: score 개선"
        assert memories[0]["detail"] == {"nested": {"ok": True}}
        assert memories[0]["experiment_id"] == 3
        assert memories[1]["signature"] == "rejected: 가드레일 위반"
        assert memories[1]["detail"]["reason"] == "risk 악화"
        assert [m["kind"] for m in store.list_memories("proj_a", order="asc")] == [
            "rejected",
            "promoted",
        ]
        assert [m["kind"] for m in store.list_memories("proj_a", kind="rejected")] == [
            "rejected"
        ]
        assert store.list_memories("proj_a", limit=1)[0]["kind"] == "promoted"
        assert store.list_memories("proj_a", limit=0) == []
        assert store.list_memories("missing") == []
        with pytest.raises(ValueError):
            store.add_memory("proj_a", "  ", "요약")

    with StateStore(state_dir) as reopened:
        memories = reopened.list_memories("proj_a")
        assert len(memories) == 2
        assert memories[0]["detail"] == {"nested": {"ok": True}}
        assert memories[1]["signature"] == "rejected: 가드레일 위반"


def test_update_run_config_preserves_other_fields(tmp_path: Path) -> None:
    with StateStore(tmp_path) as store:
        run_id = store.create_run("proj", "goal", {"mode": "policy"})
        store.update_run(run_id, status="paused", stop_reason="initialized")
        store.increment_run_steps(run_id, 2)
        store.update_run_config(run_id, {"mode": "policy", "loop": {"auto_resume": True}})
        run = store.get_run(run_id)
        assert run is not None
        assert run["config"] == {"mode": "policy", "loop": {"auto_resume": True}}
        assert run["status"] == "paused"
        assert run["stop_reason"] == "initialized"
        assert run["steps_done"] == 2
        store.update_run(run_id, config={"only": "config"})
        assert store.get_run(run_id)["config"] == {"only": "config"}  # type: ignore[index]

