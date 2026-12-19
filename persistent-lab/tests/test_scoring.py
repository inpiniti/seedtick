from __future__ import annotations

import math

import pytest

from persistent_lab.scoring import (
    Guardrail,
    ScoringPolicy,
    evaluate_promotion,
    improvement,
    regression,
)


def test_scoring_policy_validation() -> None:
    with pytest.raises(ValueError):
        ScoringPolicy(primary_metric="x", min_delta=-0.1)
    with pytest.raises(ValueError):
        ScoringPolicy(primary_metric="x", primary_mode="bad")  # type: ignore[arg-type]


def test_initial_champion_requires_finite_primary() -> None:
    policy = ScoringPolicy(primary_metric="acc", min_delta=0.1)
    decision = evaluate_promotion({"acc": 0.7}, None, policy)
    assert decision.promote is True
    assert decision.score == pytest.approx(0.7)
    assert "초기 챔피언" in decision.reason

    missing = evaluate_promotion({}, None, policy)
    assert missing.promote is False
    for bad in (None, float("nan"), float("inf"), True, "abc"):
        decision = evaluate_promotion({"acc": bad}, None, policy)
        assert decision.promote is False


def test_invalid_candidate_is_rejected() -> None:
    policy = ScoringPolicy(primary_metric="acc", min_delta=0.01)
    decision = evaluate_promotion({"acc": 1.0}, {"acc": 0.1}, policy, valid=False)
    assert decision.promote is False
    assert decision.score == float("-inf")


def test_max_primary_min_delta_boundary() -> None:
    policy = ScoringPolicy(primary_metric="acc", min_delta=1.0)
    champion = {"acc": 100.0}
    assert evaluate_promotion({"acc": 100.9}, champion, policy).promote is False
    assert evaluate_promotion({"acc": 100.0}, champion, policy).promote is False
    assert evaluate_promotion({"acc": 99.9}, champion, policy).promote is False
    decision = evaluate_promotion({"acc": 101.0}, champion, policy)
    assert decision.promote is True
    assert decision.primary_improvement == pytest.approx(1.0)
    assert decision.score == pytest.approx(101.0)
    assert "개선" in decision.reason


def test_min_primary_mode() -> None:
    policy = ScoringPolicy(primary_metric="loss", primary_mode="min", min_delta=0.02)
    champion = {"loss": 0.5}
    assert evaluate_promotion({"loss": 0.49}, champion, policy).promote is False
    decision = evaluate_promotion({"loss": 0.48}, champion, policy)
    assert decision.promote is True
    assert decision.primary_improvement == pytest.approx(0.02)
    assert decision.score == pytest.approx(-0.48)
    assert improvement(0.4, 0.5, "min") == pytest.approx(0.1)
    assert regression(0.45, 0.5, "min") == pytest.approx(-0.05)
    assert improvement(0.6, 0.5, "max") == pytest.approx(0.1)
    assert regression(0.55, 0.5, "max") == pytest.approx(-0.05)


def test_guardrails_max_and_min() -> None:
    policy = ScoringPolicy(
        primary_metric="acc",
        min_delta=0.01,
        guardrails=(
            Guardrail("risk", 0.02, "max"),
            Guardrail("brier", 0.01, "min"),
        ),
    )
    champion = {"acc": 0.80, "risk": 0.30, "brier": 0.20}

    ok = evaluate_promotion(
        {"acc": 0.82, "risk": 0.32, "brier": 0.19}, champion, policy
    )
    assert ok.promote is True
    assert [r["passed"] for r in ok.guardrails] == [True, True]
    assert ok.guardrails[0]["metric"] == "risk"
    assert ok.guardrails[0]["regression"] == pytest.approx(-0.02)
    assert ok.guardrails[1]["metric"] == "brier"
    assert ok.guardrails[1]["regression"] == pytest.approx(-0.01)

    risk_fail = evaluate_promotion(
        {"acc": 0.82, "risk": 0.2799, "brier": 0.19}, champion, policy
    )
    assert risk_fail.promote is False
    assert "risk" in risk_fail.reason
    assert risk_fail.guardrails[-1]["passed"] is False

    brier_fail = evaluate_promotion(
        {"acc": 0.82, "risk": 0.30, "brier": 0.2101}, champion, policy
    )
    assert brier_fail.promote is False
    assert "brier" in brier_fail.reason

    missing = evaluate_promotion({"acc": 0.82, "risk": 0.30}, champion, policy)
    assert missing.promote is False
    assert "brier" in missing.reason


def test_missing_champion_guardrail_is_skipped() -> None:
    policy = ScoringPolicy(
        primary_metric="acc",
        min_delta=0.01,
        guardrails=(Guardrail("risk", 0.0, "max"),),
    )
    decision = evaluate_promotion({"acc": 0.9, "risk": 99.0}, {"acc": 0.8}, policy)
    assert decision.promote is True
    assert decision.guardrails == []


def test_champion_primary_missing_allows_replacement() -> None:
    policy = ScoringPolicy(primary_metric="acc", min_delta=0.5)
    decision = evaluate_promotion({"acc": 0.2}, {"acc": None}, policy)
    assert decision.promote is True
    assert decision.score == pytest.approx(0.2)
    assert math.isfinite(decision.score)
