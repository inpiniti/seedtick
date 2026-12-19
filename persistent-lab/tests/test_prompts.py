from __future__ import annotations

import copy
import json

from persistent_lab.prompts import (
    build_proposal_messages,
    redact_locked_metrics,
    redact_locked_text,
)


def _payload() -> dict:
    return {
        "goal": "SPY 대비 초과수익",
        "project_title": "타이밍 연구",
        "guidance": "[제안 스키마] {\"x\": 1}",
        "champion": {
            "experiment_id": 1,
            "metrics": {
                "val_top_mean_excess_pct": 1.25,
                "holdout_top_mean_excess_pct": 88.8,
                "nested": {"holdout_auc": 0.99, "ok": 1},
            },
            "proposal": {"x": 1, "holdout_note": "비밀"},
            "rationale": "검증 기준 근거\n홀드아웃 88.8은 비밀",
        },
        "history": [
            {
                "id": 2,
                "status": "rejected",
                "valid": True,
                "promoted": False,
                "score": 0.5,
                "summary": "x=2 평가 결과\n- 홀드아웃(2025-06-01~): top_mean_excess=88.8%",
                "rationale": "holdout 88.8 참고",
                "proposal": {"x": 2},
                "metrics": {"val_auc": 0.6, "holdout_auc": 0.99},
                "error": "오류 없음\nholdout_top_mean_excess_pct=88.8",
            }
        ],
        "memories": [
            {
                "kind": "rejected",
                "experiment_id": 2,
                "signature": "rejected: 가드레일 위반",
                "summary": "가드레일 위반\n홀드아웃 88.8",
                "detail": {
                    "reason": "risk 악화",
                    "metrics": {"holdout_top_mean_excess_pct": 88.8, "val_auc": 0.5},
                    "note": "holdout 88.8 비밀",
                },
            }
        ],
        "failure_analysis": {
            "total_failures": 2,
            "unique_signatures": 1,
            "repeated_count": 1,
            "patterns": ["rejected 실패 2회", "반복 실패 2회: rejected: 가드레일 위반"],
            "groups": [
                {
                    "signature": "rejected: 가드레일 위반",
                    "count": 2,
                    "latest_experiment_id": 2,
                }
            ],
            "lessons": ["가드레일 지표를 함께 확인하라."],
        },
    }


def test_redact_locked_metrics_recursively() -> None:
    value = {
        "holdout_auc": 1,
        "ok": {
            "holdout_n": 2,
            "keep": 3,
            "items": [{"holdout_x": 4, "y": 5}],
        },
        "list": [{"HOLDOUT_z": 6, "z": 7}],
    }
    clean = redact_locked_metrics(value)
    assert clean == {"ok": {"keep": 3, "items": [{"y": 5}]}, "list": [{"z": 7}]}
    assert value["holdout_auc"] == 1
    assert value["ok"]["items"][0]["holdout_x"] == 4


def test_redact_locked_text_removes_lines() -> None:
    text = "검증: 좋음\n홀드아웃: 88.8\nholdout_auc=0.99\n마지막"
    cleaned = redact_locked_text(text)
    assert "88.8" not in cleaned
    assert "holdout_auc" not in cleaned
    assert "검증: 좋음" in cleaned
    assert "마지막" in cleaned
    assert "[잠금된 홀드아웃 정보는 프롬프트에서 제외됨]" in cleaned
    assert redact_locked_text("") == ""
    assert redact_locked_text(None) == ""


def test_build_proposal_messages_includes_memory_and_failure_analysis() -> None:
    payload = _payload()
    original = copy.deepcopy(payload)
    messages = build_proposal_messages(**payload)
    assert [m["role"] for m in messages] == ["system", "user"]
    system, user = messages[0]["content"], messages[1]["content"]
    assert "Persistent Lab" in system
    assert "JSON 객체 하나만" in system
    for needle in (
        "목표: SPY 대비 초과수익",
        "프로젝트: 타이밍 연구",
        "현재 챔피언:",
        '"experiment_id":1',
        "실패 분석:",
        "장기 실험 기억(최신순, 잠금 지표 제외):",
        "rejected 실패 2회",
        "가드레일 지표를 함께 확인하라.",
        "제안 가이드:",
        "[제안 스키마]",
        "락된 홀드아웃",
        "지금 바로 JSON 객체 하나만 출력하라.",
    ):
        assert needle in user
    assert "88.8" not in user
    assert "holdout_top_mean_excess_pct" not in user
    assert "holdout_auc" not in user
    assert '"holdout_note"' not in user
    assert "비밀" not in user
    assert payload == original


def test_build_proposal_messages_empty_optional_sections() -> None:
    messages = build_proposal_messages(
        goal="목표",
        project_title="프로젝트",
        guidance="가이드",
        champion=None,
        history=[],
        memories=None,
        failure_analysis=None,
    )
    user = messages[1]["content"]
    assert "현재 챔피언:\nnull" in user
    assert "최근 실험 기록(최신순):\n[]" in user
    assert "기록된 실패 없음." in user
    assert "장기 실험 기억(최신순, 잠금 지표 제외):\n[]" in user


def test_build_proposal_messages_compacts_memory_detail() -> None:
    long_note = "가" * 1000
    payload = _payload()
    payload["memories"][0]["detail"]["note"] = long_note
    messages = build_proposal_messages(**payload)
    user = messages[1]["content"]
    assert "…" in user
    assert long_note not in user
    # 메모리 JSON은 compact 형식으로 들어간다.
    memory_line = next(line for line in user.splitlines() if '"kind":"rejected"' in line)
    json.loads(memory_line)
