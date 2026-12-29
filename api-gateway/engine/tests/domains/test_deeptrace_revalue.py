"""DeepTRACE 인용 검증 + ReValue LMSR 감사 + decision_engine 배선 테스트."""
from types import SimpleNamespace

from app.config.constants import GURU_REPORT_PERSONA_KEYS
from app.domains.report.decision_engine import aggregate_report_consensus
from app.domains.report.deeptrace import _normalize_name, citation_summary, verify_citations
from app.domains.report.models import (
    PersonaSummaryBlock,
    StockDataPack,
    ValuationRow,
)
from app.domains.report.revalue import (
    anonymize_summaries,
    lmsr_prices,
    needs_revalue_audit,
    run_lmsr_audit,
)


def _datapack() -> StockDataPack:
    return StockDataPack(
        ticker="TEST",
        company_name="테스트",
        date="2026-12-18",
        current_price=100.0,
        overview="개요",
        valuation=ValuationRow(
            current_price=100.0, trailing_pe=20.0, dividend_yield_pct=2.0
        ),
    )


def _summary(persona, verdict="매수", confidence=7, metrics=None):
    return PersonaSummaryBlock(
        persona=persona,
        verdict=verdict,
        confidence=confidence,
        core_arguments=["논거"],
        target_price_low=90.0,
        target_price_high=110.0,
        key_metrics_used=metrics or [],
        quote="대표 발언",
        parse_mode="json",
    )


def test_normalize_name_keeps_korean_metric():
    # '배' 접미사 제거가 '배당수익률'의 본문 글자를 지우면 안 된다.
    assert _normalize_name("배당수익률") == "배당수익률"
    assert _normalize_name("PERx") == "per"
    assert _normalize_name("15배") == "15"


def test_verify_citations_statuses():
    summaries = [
        _summary(
            "워런-버핏",
            metrics=[
                {"name": "PER", "value": 20.4},       # 상대오차 2% 이내 → verified
                {"name": "배당수익률", "value": 9.9},  # 원본 2.0과 불일치 → mismatch
                {"name": "없는지표", "value": 1.0},     # 대조 불가 → unverifiable
            ],
        )
    ]
    verdicts = verify_citations(summaries, _datapack())
    by_metric = {v["metric"]: v["status"] for v in verdicts}
    assert by_metric == {
        "PER": "verified",
        "배당수익률": "mismatch",
        "없는지표": "unverifiable",
    }
    summary = citation_summary(verdicts)
    assert summary["verified"] == 1
    assert summary["mismatch"] == 1
    assert summary["mismatch_personas"] == ["워런-버핏"]


def test_aggregate_with_datapack_wires_deeptrace_and_style():
    summaries = [
        _summary(key, metrics=[{"name": "PER", "value": 30.0}] if idx == 0 else [])
        for idx, key in enumerate(GURU_REPORT_PERSONA_KEYS)
    ]
    consensus = aggregate_report_consensus(summaries, _datapack())
    assert consensus.citation_mismatch_count == 1
    assert consensus.citation_verified_count == 0
    assert len(consensus.deeptrace_flags) == 1
    assert any("DeepTRACE" in flag for flag in consensus.review_flags)
    # 전원 매수 → 스타일 버킷 부호 일치
    assert consensus.style_sign_agree is True
    assert consensus.revalue_audit_recommended is False


def test_style_sign_disagreement_and_revalue_recommendation():
    from app.domains.report.decision_engine import GURU_STYLE_BUCKETS

    value_personas = set(GURU_STYLE_BUCKETS["가치/안전마진"][:2])
    growth_persona = GURU_STYLE_BUCKETS["성장/GARP"][0]
    summaries = []
    for key in GURU_REPORT_PERSONA_KEYS:
        if key in value_personas:
            summaries.append(_summary(key, verdict="매도", confidence=8))
        elif key == growth_persona:
            summaries.append(_summary(key, verdict="매수", confidence=8))
        else:
            summaries.append(_summary(key, verdict="보유", confidence=5))
    consensus = aggregate_report_consensus(summaries, _datapack())
    assert consensus.style_sign_agree is False
    # 강한 매도 소수파 2인 → ReValue 감사 권고
    assert consensus.revalue_audit_recommended is True
    assert consensus.revalue_reasons


def test_needs_revalue_audit_by_dispersion():
    need = needs_revalue_audit(SimpleNamespace(dispersion_pct=80.0), [])
    assert need["needed"] is True
    calm = needs_revalue_audit(SimpleNamespace(dispersion_pct=10.0), [])
    assert calm["needed"] is False


def test_anonymize_strips_identity():
    anon = anonymize_summaries([_summary("워런-버핏")])
    assert anon[0]["expert"] == "전문가 A"
    assert "워런-버핏" not in str(anon)
    assert "confidence" not in anon[0]


def test_lmsr_prices_sum_to_one():
    prices = lmsr_prices({"매수": 2.0, "매도": 1.0}, liquidity=1.0)
    assert abs(sum(prices.values()) - 1.0) < 1e-9
    assert prices["매수"] > prices["매도"]


def test_run_lmsr_audit_early_stop_when_unanimous():
    voters = {"gemini": lambda payload: "매수", "qwen": lambda payload: "buy"}
    result = run_lmsr_audit([{"expert": "전문가 A"}], voters)
    assert result["early_stopped"] is True
    assert result["consensus"] == "매수"


def test_run_lmsr_audit_second_round_on_split():
    def voter_split(payload):
        if "lmsr_prices" in payload:
            return "매수"
        return "매수"

    voters = {
        "gemini": voter_split,
        "qwen": lambda payload: "매도" if "lmsr_prices" not in payload else "매수",
        "glm": lambda payload: "buy",
    }
    result = run_lmsr_audit([{"expert": "전문가 A"}], voters)
    assert result["early_stopped"] is False
    assert "round2_votes" in result
    assert abs(sum(result["final_prices"].values()) - 1.0) < 1e-9
