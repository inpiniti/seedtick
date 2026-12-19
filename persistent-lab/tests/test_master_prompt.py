from __future__ import annotations

import re
from pathlib import Path

from persistent_lab.master_prompt import (
    MASTER_PROMPT,
    REPORT_QUESTION,
    build_easy_report,
    render_easy_report,
)

_HOLDOUT_MARKER = "[잠금된 홀드아웃 정보는 프롬프트에서 제외됨]"


def _normalize(text: str) -> str:
    return re.sub(r"\s+", " ", text.replace("`", "")).strip()


def test_master_prompt_markdown_mirrors_code_constant() -> None:
    md_path = Path(__file__).resolve().parents[1] / "MASTER_PROMPT.md"
    markdown = md_path.read_text(encoding="utf-8")
    normalized_master = _normalize(MASTER_PROMPT)
    for needle in (
        "진짜 의도",
        "무자비한 단순화",
        "추측보다 증명",
        "지속 개선 루프",
        "쉬운 진단 리포트 규칙",
        "feature_code",
        "walk-forward",
        "잠금",
    ):
        assert needle in MASTER_PROMPT
        assert needle in markdown
    body_lines = [
        line
        for line in markdown.splitlines()
        if line.strip() and not line.lstrip().startswith(("#", ">"))
    ]
    assert body_lines
    for line in body_lines:
        assert _normalize(line) in normalized_master, line
    assert "7개 항목" in MASTER_PROMPT
    assert "홀드아웃 수치는 어떤 형태로도 쓰지 않는다" in markdown


def _full_payload() -> dict:
    return {
        "project": "timing_drill",
        "run": {
            "id": 7,
            "status": "paused",
            "stop_reason": "step_budget",
            "steps_done": 4,
            "goal": "SPY 대비 초과수익\n홀드아웃 99.9 비밀",
        },
        "champion": {
            "experiment_id": 3,
            "score": 1.5,
            "metrics": {
                "val_top_mean_excess_pct": 2.5,
                "val_auc": True,
                "holdout_secret": 77.7,
                "nested": {"holdout_hidden": 66.6, "flag": 1},
                "items": [{"holdout_list": 55.5, "keep": 2}],
            },
            "proposal": {"features": ["ret_20d"], "holdout_note": "비밀"},
            "rationale": "검증 근거\n홀드아웃 44.4 비밀",
        },
        "experiments": [
            {
                "id": 3,
                "status": "promoted",
                "promoted": True,
                "score": 1.5,
                "rationale": "좋은 근거\nholdout 33.3",
            },
            {
                "id": 2,
                "status": "rejected",
                "promoted": False,
                "score": 0.5,
                "rationale": "아쉬운 근거",
            },
            {
                "id": 1,
                "status": "promoted",
                "promoted": True,
                "score": 1.0,
                "rationale": "기본",
            },
            {
                "id": 4,
                "status": "failed",
                "promoted": False,
                "score": None,
                "rationale": "",
            },
        ],
        "memories": [
            {
                "kind": "rejected",
                "experiment_id": 2,
                "summary": "가드레일 위반: risk 악화\n홀드아웃 22.2",
            },
            {"kind": "failed", "experiment_id": 4, "summary": "평가 실패"},
            {"kind": "promoted", "experiment_id": 3, "summary": "승격: 개선"},
        ],
        "failure_analysis": {
            "total_failures": 2,
            "unique_signatures": 1,
            "repeated_count": 1,
            "patterns": [
                "rejected 실패 1회",
                "failed 실패 1회",
                "반복 실패 2회: rejected: 가드레일 위반\n홀드아웃 11.1",
            ],
            "lessons": [
                "가드레일 지표를 함께 확인하라.",
                "holdout 8.8 수치는 보지 마라.",
            ],
        },
    }


def test_build_easy_report_full_payload_and_redaction() -> None:
    payload = _full_payload()
    report = build_easy_report(payload)
    assert report["project"] == "timing_drill"
    assert report["run_id"] == 7
    assert report["question"] == REPORT_QUESTION
    items = report["items"]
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
    text = report["report"]
    assert text.startswith("[Persistent Lab 쉬운 진단 리포트]\n1. 실행 현황:")
    assert text.endswith(REPORT_QUESTION)
    assert text.splitlines()[-1] == REPORT_QUESTION
    assert build_easy_report(payload) == report
    assert render_easy_report(payload) == text

    assert "프로젝트=timing_drill" in items[0]
    assert "run #7" in items[0]
    assert "status=paused" in items[0]
    assert "stop_reason=step_budget" in items[0]
    assert "steps_done=4" in items[0]
    assert "goal=SPY 대비 초과수익" in items[0]
    assert _HOLDOUT_MARKER in items[0]

    assert "experiment_id=3" in items[1]
    assert "score=1.5" in items[1]
    assert "val_top_mean_excess_pct=2.5" in items[1]
    assert "val_auc=true" in items[1]
    assert '"flag": 1' in items[1]
    assert '"keep": 2' in items[1]
    assert "holdout_secret" not in items[1]
    assert "holdout_hidden" not in items[1]
    assert "holdout_list" not in items[1]
    assert "holdout_note" not in items[1]

    assert "failed 1건, promoted 2건, rejected 1건" in items[2]
    assert "#3 promoted promoted=true score=1.5" in items[2]
    assert "#2 rejected promoted=false score=0.5" in items[2]
    assert "#1 promoted promoted=true score=1" in items[2]
    assert "#4" not in items[2]
    assert _HOLDOUT_MARKER in items[2]

    assert "총 2건, 고유 원인 1건, 반복 원인 1건" in items[3]
    assert "패턴: rejected 실패 1회 | failed 실패 1회 | 반복 실패 2회:" in items[3]
    assert "교훈: 가드레일 지표를 함께 확인하라." in items[3]
    assert _HOLDOUT_MARKER in items[3]

    assert "failed 1건, promoted 1건, rejected 1건" in items[4]
    assert "#2 rejected: 가드레일 위반: risk 악화" in items[4]
    assert "#4 failed: 평가 실패" in items[4]
    assert "#3 promoted: 승격: 개선" in items[4]
    assert _HOLDOUT_MARKER in items[4]

    assert "실패 교훈 1순위 반영: 가드레일 지표를 함께 확인하라." in items[5]
    assert "잠금 구간 수치는 표시하지 않았고" in items[6]
    assert "과적합·누수 제안은 버린다" in items[6]

    for hidden in (
        "99.9",
        "77.7",
        "66.6",
        "55.5",
        "44.4",
        "33.3",
        "22.2",
        "11.1",
        "8.8",
        "holdout_secret",
        "holdout_hidden",
        "holdout_list",
        "holdout_note",
    ):
        assert hidden not in text
    assert "비밀" not in text


def test_build_easy_report_empty_payload_defaults() -> None:
    report = build_easy_report({})
    assert report["project"] == "unknown"
    assert report["run_id"] is None
    assert len(report["items"]) == 7
    assert report["report"].splitlines()[-1] == REPORT_QUESTION
    assert "프로젝트=unknown" in report["items"][0]
    assert "실행 기록 없음" in report["items"][0]
    assert "챔피언 없음" in report["items"][1]
    assert "실험 기록 없음; 최근 최근 실험 없음" in report["items"][2]
    assert "기록된 실패 없음. 검증 기준으로 첫/다음 실험을 판단한다." in report["items"][3]
    assert "기억 없음; 최근: 최근 기억 없음" in report["items"][4]
    assert "실패 교훈 1순위 반영: 검증(walk-forward)" in report["items"][5]


def test_build_easy_report_falls_back_to_memory_failure_analysis() -> None:
    payload = {
        "project": "p",
        "memories": [
            {
                "kind": "rejected",
                "experiment_id": 1,
                "summary": "같은 사유",
                "signature": "rejected: 같은 사유",
            },
            {
                "kind": "rejected",
                "experiment_id": 2,
                "summary": "같은 사유",
                "signature": "rejected: 같은 사유",
            },
        ],
        "failure_analysis": {},
    }
    report = build_easy_report(payload)
    assert "총 2건, 고유 원인 1건, 반복 원인 1건" in report["items"][3]
    assert "rejected: 같은 사유" in report["items"][3]
    assert "실패 교훈 1순위 반영:" in report["items"][5]


def test_build_easy_report_priority_branches_and_metrics_edge_cases() -> None:
    no_lessons = {
        "total_failures": 0,
        "unique_signatures": 0,
        "repeated_count": 0,
        "patterns": [],
        "lessons": [],
    }

    rejected = build_easy_report(
        {
            "experiments": [{"id": 1, "status": "rejected"}],
            "failure_analysis": no_lessons,
        }
    )
    assert "거절된 제안과 다른" in rejected["items"][5]
    assert "score=-" in rejected["items"][2]
    assert "promoted=false" in rejected["items"][2]

    no_champion = build_easy_report(
        {
            "experiments": [{"id": 1, "status": "promoted"}],
            "failure_analysis": no_lessons,
        }
    )
    assert "기본 챔피언을 먼저" in no_champion["items"][5]

    default = build_easy_report(
        {
            "champion": {"experiment_id": 2, "score": 1.0, "metrics": "bad"},
            "failure_analysis": no_lessons,
        }
    )
    assert "현재 챔피언의 검증 지표를 기준으로" in default["items"][5]
    assert "metrics[지표 없음]" in default["items"][1]

    only_hidden = build_easy_report(
        {
            "champion": {
                "experiment_id": 2,
                "score": 1.0,
                "metrics": {"holdout_auc": 0.9, "nested": {"holdout_x": 1}},
            },
            "failure_analysis": no_lessons,
        }
    )
    assert "metrics[공개 가능한 지표 없음]" in only_hidden["items"][1]
    assert "0.9" not in only_hidden["report"]
    assert "holdout" not in only_hidden["report"]

    unknown = build_easy_report(
        {
            "experiments": [{"id": 5, "promoted": False, "score": None, "rationale": ""}],
            "failure_analysis": no_lessons,
        }
    )
    assert "unknown 1건" in unknown["items"][2]
    assert "#5 unknown promoted=false score=-" in unknown["items"][2]
