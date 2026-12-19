"""SQLite WAL 영속 상태 저장소.

상태 디렉터리에 `persistent_lab.sqlite3`를 두고 runs/experiments/events/champion을
보존해 프로세스를 재시작해도 이어서 연구할 수 있게 한다.
"""

from __future__ import annotations

import sqlite3
from collections.abc import Iterable, Mapping
from pathlib import Path
from typing import Any

from persistent_lab.types import dumps_json, jsonable, loads_json, utc_now

SCHEMA = """
CREATE TABLE IF NOT EXISTS runs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    project TEXT NOT NULL,
    goal TEXT NOT NULL DEFAULT '',
    config_json TEXT NOT NULL DEFAULT '{}',
    status TEXT NOT NULL DEFAULT 'active',
    stop_reason TEXT,
    steps_done INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS experiments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    run_id INTEGER NOT NULL REFERENCES runs(id),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    proposal_json TEXT NOT NULL,
    status TEXT NOT NULL,
    valid INTEGER NOT NULL DEFAULT 1,
    promoted INTEGER NOT NULL DEFAULT 0,
    score REAL,
    metrics_json TEXT,
    summary TEXT,
    model_used TEXT,
    duration_s REAL,
    error TEXT,
    artifact_dir TEXT,
    rationale TEXT
);
CREATE INDEX IF NOT EXISTS idx_experiments_run ON experiments(run_id, id);
CREATE TABLE IF NOT EXISTS champion (
    project TEXT PRIMARY KEY,
    experiment_id INTEGER NOT NULL,
    run_id INTEGER,
    proposal_json TEXT NOT NULL,
    metrics_json TEXT NOT NULL,
    score REAL,
    artifact_dir TEXT,
    rationale TEXT,
    updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    run_id INTEGER,
    created_at TEXT NOT NULL,
    kind TEXT NOT NULL,
    payload_json TEXT NOT NULL DEFAULT '{}'
);
CREATE INDEX IF NOT EXISTS idx_events_run ON events(run_id, id);
CREATE TABLE IF NOT EXISTS memories (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    project TEXT NOT NULL,
    run_id INTEGER,
    experiment_id INTEGER,
    kind TEXT NOT NULL,
    signature TEXT NOT NULL DEFAULT '',
    summary TEXT NOT NULL DEFAULT '',
    detail_json TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_memories_project ON memories(project, id);
"""


def _row_to_dict(row: sqlite3.Row | None) -> dict[str, Any] | None:
    return dict(row) if row is not None else None


class StateStore:
    def __init__(self, state_dir: str | Path) -> None:
        self.state_dir = Path(state_dir).expanduser()
        self.state_dir.mkdir(parents=True, exist_ok=True)
        self.db_path = self.state_dir / "persistent_lab.sqlite3"
        self._conn = sqlite3.connect(self.db_path, timeout=30.0)
        self._conn.row_factory = sqlite3.Row
        self._conn.execute("PRAGMA journal_mode=WAL")
        self._conn.execute("PRAGMA synchronous=NORMAL")
        self._conn.execute("PRAGMA foreign_keys=ON")
        self._conn.executescript(SCHEMA)
        self._conn.commit()

    def close(self) -> None:
        self._conn.close()

    def __enter__(self) -> StateStore:
        return self

    def __exit__(self, *_exc: object) -> None:
        self.close()

    # --- runs -----------------------------------------------------------------
    def create_run(self, project: str, goal: str, config: dict[str, Any]) -> int:
        now = utc_now()
        with self._conn:
            cursor = self._conn.execute(
                "INSERT INTO runs(project, goal, config_json, status, steps_done, created_at, updated_at) "
                "VALUES (?, ?, ?, 'active', 0, ?, ?)",
                (project, goal, dumps_json(config), now, now),
            )
        return int(cursor.lastrowid)

    def get_run(self, run_id: int) -> dict[str, Any] | None:
        row = self._conn.execute("SELECT * FROM runs WHERE id = ?", (int(run_id),)).fetchone()
        run = _row_to_dict(row)
        if run is not None:
            run["config"] = loads_json(run.pop("config_json", None), default={})
        return run

    def latest_run(self, project: str | None = None) -> dict[str, Any] | None:
        if project:
            row = self._conn.execute(
                "SELECT * FROM runs WHERE project = ? ORDER BY id DESC LIMIT 1", (project,)
            ).fetchone()
        else:
            row = self._conn.execute("SELECT * FROM runs ORDER BY id DESC LIMIT 1").fetchone()
        run = _row_to_dict(row)
        if run is not None:
            run["config"] = loads_json(run.pop("config_json", None), default={})
        return run

    def list_runs(self, project: str | None = None, limit: int = 10) -> list[dict[str, Any]]:
        if project:
            rows = self._conn.execute(
                "SELECT * FROM runs WHERE project = ? ORDER BY id DESC LIMIT ?",
                (project, int(limit)),
            ).fetchall()
        else:
            rows = self._conn.execute(
                "SELECT * FROM runs ORDER BY id DESC LIMIT ?", (int(limit),)
            ).fetchall()
        out: list[dict[str, Any]] = []
        for row in rows:
            item = dict(row)
            item["config"] = loads_json(item.pop("config_json", None), default={})
            out.append(item)
        return out

    def update_run(self, run_id: int, **fields: Any) -> None:
        allowed = {"status", "stop_reason", "steps_done"}
        updates = {key: value for key, value in fields.items() if key in allowed}
        if "config" in fields and isinstance(fields["config"], Mapping):
            updates["config_json"] = dumps_json(dict(fields["config"]))
        if not updates:
            return
        updates["updated_at"] = utc_now()
        columns = ", ".join(f"{key} = ?" for key in updates)
        with self._conn:
            self._conn.execute(
                f"UPDATE runs SET {columns} WHERE id = ?",
                (*updates.values(), int(run_id)),
            )

    def update_run_config(self, run_id: int, config: Mapping[str, Any]) -> None:
        """실행 설정 JSON을 교체한다 (loop 옵션 등 재개용 설정 보존)."""
        self.update_run(run_id, config=config)

    def increment_run_steps(self, run_id: int, delta: int = 1) -> None:
        with self._conn:
            self._conn.execute(
                "UPDATE runs SET steps_done = steps_done + ?, updated_at = ? WHERE id = ?",
                (int(delta), utc_now(), int(run_id)),
            )

    # --- experiments ----------------------------------------------------------
    def record_experiment(
        self,
        run_id: int,
        proposal: dict[str, Any],
        *,
        status: str = "running",
        rationale: str | None = None,
        model_used: str | None = None,
        valid: bool = True,
    ) -> int:
        now = utc_now()
        with self._conn:
            cursor = self._conn.execute(
                "INSERT INTO experiments(run_id, created_at, updated_at, proposal_json, status, "
                "valid, rationale, model_used) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                (
                    int(run_id),
                    now,
                    now,
                    dumps_json(proposal),
                    status,
                    1 if valid else 0,
                    rationale,
                    model_used,
                ),
            )
        return int(cursor.lastrowid)

    def update_experiment(self, experiment_id: int, **fields: Any) -> None:
        allowed = {
            "status",
            "valid",
            "promoted",
            "score",
            "summary",
            "model_used",
            "duration_s",
            "error",
            "artifact_dir",
            "rationale",
        }
        updates: dict[str, Any] = {key: value for key, value in fields.items() if key in allowed}
        if "metrics" in fields and fields["metrics"] is not None:
            updates["metrics_json"] = dumps_json(fields["metrics"])
        if "valid" in updates:
            updates["valid"] = 1 if updates["valid"] else 0
        if "promoted" in updates:
            updates["promoted"] = 1 if updates["promoted"] else 0
        if not updates:
            return
        updates["updated_at"] = utc_now()
        columns = ", ".join(f"{key} = ?" for key in updates)
        with self._conn:
            self._conn.execute(
                f"UPDATE experiments SET {columns} WHERE id = ?",
                (*updates.values(), int(experiment_id)),
            )

    def _decode_experiment(self, row: sqlite3.Row) -> dict[str, Any]:
        item = dict(row)
        item["proposal"] = loads_json(item.pop("proposal_json", None), default={})
        item["metrics"] = loads_json(item.pop("metrics_json", None), default=None)
        item["valid"] = bool(item.get("valid"))
        item["promoted"] = bool(item.get("promoted"))
        return item

    def get_experiment(self, experiment_id: int) -> dict[str, Any] | None:
        row = self._conn.execute(
            "SELECT * FROM experiments WHERE id = ?", (int(experiment_id),)
        ).fetchone()
        return self._decode_experiment(row) if row is not None else None

    def list_experiments(
        self,
        *,
        run_id: int | None = None,
        project: str | None = None,
        limit: int = 20,
        order: str = "desc",
    ) -> list[dict[str, Any]]:
        direction = "DESC" if order.lower() == "desc" else "ASC"
        clauses: list[str] = []
        params: list[Any] = []
        if run_id is not None:
            clauses.append("e.run_id = ?")
            params.append(int(run_id))
        if project is not None:
            clauses.append("r.project = ?")
            params.append(project)
        where = f"WHERE {' AND '.join(clauses)}" if clauses else ""
        join = "JOIN runs r ON r.id = e.run_id" if project is not None else ""
        rows = self._conn.execute(
            f"SELECT e.* FROM experiments e {join} {where} ORDER BY e.id {direction} LIMIT ?",
            (*params, int(limit)),
        ).fetchall()
        return [self._decode_experiment(row) for row in rows]

    def count_experiments(
        self, *, run_id: int | None = None, project: str | None = None
    ) -> int:
        clauses: list[str] = []
        params: list[Any] = []
        if run_id is not None:
            clauses.append("e.run_id = ?")
            params.append(int(run_id))
        if project is not None:
            clauses.append("r.project = ?")
            params.append(project)
        where = f"WHERE {' AND '.join(clauses)}" if clauses else ""
        join = "JOIN runs r ON r.id = e.run_id" if project is not None else ""
        row = self._conn.execute(
            f"SELECT COUNT(*) AS n FROM experiments e {join} {where}", tuple(params)
        ).fetchone()
        return int(row["n"]) if row is not None else 0

    # --- champion -------------------------------------------------------------
    def get_champion(self, project: str) -> dict[str, Any] | None:
        row = self._conn.execute(
            "SELECT * FROM champion WHERE project = ?", (project,)
        ).fetchone()
        if row is None:
            return None
        item = dict(row)
        item["proposal"] = loads_json(item.pop("proposal_json", None), default={})
        item["metrics"] = loads_json(item.pop("metrics_json", None), default={})
        return item

    def set_champion(
        self,
        project: str,
        *,
        experiment_id: int,
        run_id: int | None,
        proposal: dict[str, Any],
        metrics: dict[str, Any],
        score: float | None,
        artifact_dir: str | None,
        rationale: str | None = None,
    ) -> None:
        now = utc_now()
        with self._conn:
            self._conn.execute(
                "INSERT INTO champion(project, experiment_id, run_id, proposal_json, metrics_json, "
                "score, artifact_dir, rationale, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) "
                "ON CONFLICT(project) DO UPDATE SET "
                "experiment_id = excluded.experiment_id, run_id = excluded.run_id, "
                "proposal_json = excluded.proposal_json, metrics_json = excluded.metrics_json, "
                "score = excluded.score, artifact_dir = excluded.artifact_dir, "
                "rationale = excluded.rationale, updated_at = excluded.updated_at",
                (
                    project,
                    int(experiment_id),
                    int(run_id) if run_id is not None else None,
                    dumps_json(proposal),
                    dumps_json(metrics),
                    float(score) if score is not None else None,
                    artifact_dir,
                    rationale,
                    now,
                ),
            )

    # --- events ---------------------------------------------------------------
    def add_event(
        self, run_id: int | None, kind: str, payload: dict[str, Any] | None = None
    ) -> None:
        with self._conn:
            self._conn.execute(
                "INSERT INTO events(run_id, created_at, kind, payload_json) VALUES (?, ?, ?, ?)",
                (
                    int(run_id) if run_id is not None else None,
                    utc_now(),
                    kind,
                    dumps_json(jsonable(payload or {})),
                ),
            )

    def list_events(
        self, *, run_id: int | None = None, limit: int = 50, order: str = "desc"
    ) -> list[dict[str, Any]]:
        direction = "DESC" if order.lower() == "desc" else "ASC"
        if run_id is not None:
            rows: Iterable[sqlite3.Row] = self._conn.execute(
                f"SELECT * FROM events WHERE run_id = ? ORDER BY id {direction} LIMIT ?",
                (int(run_id), int(limit)),
            ).fetchall()
        else:
            rows = self._conn.execute(
                f"SELECT * FROM events ORDER BY id {direction} LIMIT ?", (int(limit),)
            ).fetchall()
        out: list[dict[str, Any]] = []
        for row in rows:
            item = dict(row)
            item["payload"] = loads_json(item.pop("payload_json", None), default={})
            out.append(item)
        return out

    # --- memories -------------------------------------------------------------
    def add_memory(
        self,
        project: str,
        kind: str,
        summary: str,
        *,
        signature: str = "",
        run_id: int | None = None,
        experiment_id: int | None = None,
        detail: Mapping[str, Any] | None = None,
    ) -> int:
        """장기 실험 기억(성공/거절/실패/무효)을 저장한다."""
        kind_text = str(kind).strip()
        if not kind_text:
            raise ValueError("memory kind는 비어 있을 수 없습니다")
        now = utc_now()
        with self._conn:
            cursor = self._conn.execute(
                "INSERT INTO memories(project, run_id, experiment_id, kind, signature, "
                "summary, detail_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                (
                    str(project),
                    int(run_id) if run_id is not None else None,
                    int(experiment_id) if experiment_id is not None else None,
                    kind_text,
                    str(signature or ""),
                    str(summary or ""),
                    dumps_json(jsonable(dict(detail or {}))),
                    now,
                ),
            )
        return int(cursor.lastrowid)

    def _decode_memory(self, row: sqlite3.Row) -> dict[str, Any]:
        item = dict(row)
        item["detail"] = loads_json(item.pop("detail_json", None), default={})
        return item

    def list_memories(
        self,
        project: str | None = None,
        *,
        run_id: int | None = None,
        kind: str | None = None,
        limit: int = 20,
        order: str = "desc",
    ) -> list[dict[str, Any]]:
        direction = "DESC" if order.lower() == "desc" else "ASC"
        clauses: list[str] = []
        params: list[Any] = []
        if project is not None:
            clauses.append("project = ?")
            params.append(str(project))
        if run_id is not None:
            clauses.append("run_id = ?")
            params.append(int(run_id))
        if kind is not None:
            clauses.append("kind = ?")
            params.append(str(kind))
        where = f"WHERE {' AND '.join(clauses)}" if clauses else ""
        if int(limit) <= 0:
            return []
        rows = self._conn.execute(
            f"SELECT * FROM memories {where} ORDER BY id {direction} LIMIT ?",
            (*params, int(limit)),
        ).fetchall()
        return [self._decode_memory(row) for row in rows]

    def count_memories(
        self,
        project: str | None = None,
        *,
        run_id: int | None = None,
        kind: str | None = None,
    ) -> int:
        clauses: list[str] = []
        params: list[Any] = []
        if project is not None:
            clauses.append("project = ?")
            params.append(str(project))
        if run_id is not None:
            clauses.append("run_id = ?")
            params.append(int(run_id))
        if kind is not None:
            clauses.append("kind = ?")
            params.append(str(kind))
        where = f"WHERE {' AND '.join(clauses)}" if clauses else ""
        row = self._conn.execute(
            f"SELECT COUNT(*) AS n FROM memories {where}", tuple(params)
        ).fetchone()
        return int(row["n"]) if row is not None else 0
