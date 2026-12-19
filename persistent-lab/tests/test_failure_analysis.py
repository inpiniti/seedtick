from __future__ import annotations

from persistent_lab.failure_analysis import (
    analyze_failures,
    failure_signature,
    format_failure_analysis,
    is_failure_memory,
    normalize_signature,
    render_failure_analysis,
)


def test_normalize_signature_removes_numbers_and_quotes() -> None:
    assert normalize_signature("  x=12 실패   값 3.5  ") == "x=<n> 실패 값 <n>"
    assert normalize_signature('"bad" 제안') == "'bad' 제안"
    assert normalize_signature("") == "unknown"
    assert normalize_signature(None) == "unknown"
    long = "가" * 200
    shortened = normalize_signature(long, max_length=10)
    assert len(shortened) <= 11
    assert shortened.endswith("…")


def test_failure_signature_is_stable_and_lowercases_kind() -> None:
    assert failure_signature("FAILED", "x=3 오류") == "failed: x=<n> 오류"
    assert failure_signature("", "") == "failure: unknown"
    assert failure_signature("Rejected", "가드레일 위반") == "rejected: 가드레일 위반"


def test_is_failure_memory() -> None:
    for kind in ("rejected", "failed", "invalid", "candidate_rejected", "experiment_failed"):
        assert is_failure_memory({"kind": kind})
    assert is_failure_memory({"kind": "proposal_invalid"})
    assert not is_failure_memory({"kind": "promoted"})
    assert not is_failure_memory({"kind": ""})
    assert not is_failure_memory({})


def test_analyze_failures_empty() -> None:
    analysis = analyze_failures([])
    assert analysis["total_failures"] == 0
    assert analysis["unique_signatures"] == 0
    assert analysis["repeated_count"] == 0
    assert analysis["groups"] == []
    assert "아직 기록된 실패가 없다." in analysis["patterns"]
    assert any("검증" in lesson for lesson in analysis["lessons"])
    assert format_failure_analysis(analysis) == "기록된 실패 없음."
    assert format_failure_analysis(None) == "기록된 실패 없음."


def test_analyze_failures_groups_repeated_signatures() -> None:
    memories = [
        {
            "kind": "rejected",
            "experiment_id": 5,
            "summary": "가드레일 위반: risk 악화",
            "signature": "rejected: 가드레일 위반",
        },
        {
            "kind": "rejected",
            "experiment_id": 2,
            "summary": "가드레일 위반: risk 악화",
            "signature": "rejected: 가드레일 위반",
        },
        {
            "kind": "failed",
            "experiment_id": 7,
            "summary": "LightGBM 학습 실패",
            "signature": "failed: lightgbm 학습 실패",
        },
        {"kind": "promoted", "experiment_id": 9, "summary": "승격"},
        {"kind": "rejected", "experiment_id": 8, "summary": "x=1 다른 실패"},
    ]
    analysis = analyze_failures(memories)
    assert analysis["total_failures"] == 4
    assert analysis["unique_signatures"] == 3
    assert analysis["repeated_count"] == 1
    assert analysis["kind_counts"] == {"failed": 1, "rejected": 3}
    top = analysis["groups"][0]
    assert top["signature"] == "rejected: 가드레일 위반"
    assert top["count"] == 2
    assert top["latest_experiment_id"] == 5
    assert top["examples"] == ["가드레일 위반: risk 악화"]
    assert any("반복 실패 2회" in pattern for pattern in analysis["patterns"])
    assert any("가드레일" in lesson for lesson in analysis["lessons"])


def test_analyze_failures_auto_signature_normalizes_numbers() -> None:
    memories = [
        {"kind": "rejected", "experiment_id": 1, "summary": "x=1 성능 부족"},
        {"kind": "rejected", "experiment_id": 2, "summary": "x=2 성능 부족"},
    ]
    analysis = analyze_failures(memories)
    assert analysis["total_failures"] == 2
    assert analysis["unique_signatures"] == 1
    assert analysis["groups"][0]["signature"] == "rejected: x=<n> 성능 부족"
    assert analysis["groups"][0]["latest_experiment_id"] == 2


def test_analyze_failures_runtime_lesson_and_max_groups() -> None:
    memories = [
        {"kind": "failed", "summary": "LightGBM 학습 실패", "signature": "failed: 학습"},
        {"kind": "invalid", "summary": "스키마 오류", "signature": "invalid: 스키마"},
    ]
    analysis = analyze_failures(memories, max_groups=1)
    assert len(analysis["groups"]) == 1
    assert len(analysis["repeated"]) == 0
    assert any("평가 실패" in lesson or "스키마" in lesson for lesson in analysis["lessons"])
    assert analyze_failures([{"kind": "promoted"}])["total_failures"] == 0
    assert analyze_failures(["not-a-mapping"])["total_failures"] == 0  # type: ignore[list-item]


def test_format_failure_analysis_contains_sections() -> None:
    memories = [
        {
            "kind": "rejected",
            "experiment_id": 4,
            "summary": "가드레일 위반: risk 악화",
            "signature": "rejected: 가드레일 위반",
        },
        {
            "kind": "rejected",
            "experiment_id": 3,
            "summary": "가드레일 위반: risk 악화",
            "signature": "rejected: 가드레일 위반",
        },
    ]
    analysis = analyze_failures(memories)
    text = format_failure_analysis(analysis)
    assert "총 실패 2건" in text
    assert "고유 원인 1건" in text
    assert "패턴:" in text
    assert "주요 실패 서명:" in text
    assert "rejected: 가드레일 위반 (x2)" in text
    assert "교훈:" in text
    assert render_failure_analysis(analysis) == text
