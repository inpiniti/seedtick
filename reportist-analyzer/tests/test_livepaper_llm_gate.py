"""livepaper LLM 감사 게이트 (llm_gate) 단위 테스트 — 네트워크 없음."""
import pytest

from app.domains.livepaper import llm_gate


def _card(direction="buy", min_expected_net=0.05, fact_score=0.6, belief_score=0.7):
    return {
        "direction": direction,
        "confidence": 0.8,
        "bull_pct": 0.6,
        "base_pct": 0.3,
        "bear_pct": 0.1,
        "min_expected_net": min_expected_net,
        "fact_score": fact_score,
        "belief_score": belief_score,
        "risks": ["반증 증거 없음"],
    }


class FakeClient:
    def __init__(self, cards):
        self._cards = list(cards)
        self.calls = 0

    async def chat_json(self, messages, *, temperature=0.2):
        self.calls += 1
        card = self._cards.pop(0)
        if isinstance(card, Exception):
            raise card
        return card


def test_fbpa_gaps():
    gaps = llm_gate.fbpa_gaps(0.5, 0.9, 10.0)
    assert gaps["p_mkt_score"] == 0.5
    assert gaps["delta_hype"] == pytest.approx(0.4)
    assert gaps["delta_misprice"] == pytest.approx(0.0)

    gaps_none = llm_gate.fbpa_gaps(0.5, 0.2, None)
    assert gaps_none["p_mkt_score"] == 0.0
    assert gaps_none["delta_misprice"] == pytest.approx(0.5)


def test_sign_agree_and_earn_guard():
    assert llm_gate.sign_agree(1, 1)
    assert llm_gate.sign_agree(-1, -1)
    assert not llm_gate.sign_agree(1, -1)
    assert not llm_gate.sign_agree(0, 1)
    assert not llm_gate.sign_agree(1, 0)

    assert llm_gate.earn_guard(2.0)
    assert llm_gate.earn_guard(0.0)
    assert not llm_gate.earn_guard(10.0)
    assert not llm_gate.earn_guard(None)


def test_hysteresis_entry_ok():
    assert llm_gate.hysteresis_entry_ok(0.03)
    assert not llm_gate.hysteresis_entry_ok(0.02)


def test_parse_decision_card_normalizes():
    text = '설명입니다 {"direction": "buy", "confidence": 1.5, "bull_pct": 6, "base_pct": 3, "bear_pct": 1, "min_expected_net": 0.04, "fact_score": 2, "belief_score": -2, "risks": ["x"]} 끝'
    card = llm_gate.parse_decision_card(text)
    assert card["direction"] == "buy"
    assert card["confidence"] == 1.0
    assert card["bull_pct"] == pytest.approx(0.6)
    assert card["fact_score"] == 1.0
    assert card["belief_score"] == -1.0


def test_parse_decision_card_rejects_bad_direction():
    with pytest.raises(ValueError):
        llm_gate.parse_decision_card('{"direction": "moon"}')


@pytest.mark.asyncio
async def test_audit_candidate_majority_and_min():
    client = FakeClient(
        [
            _card("buy", min_expected_net=0.05),
            _card("buy", min_expected_net=0.03),
            _card("sell", min_expected_net=0.09),
        ]
    )
    quant = {"prob": 0.7, "exp_ret": 0.04, "seg_days": 6, "ret_20d": 0.1, "rs_20d_pct": 5.0}
    audit = await llm_gate.audit_candidate(client, "AAPL", quant, k=3)
    assert not audit["abstain"]
    assert audit["direction"] == "buy"
    assert audit["min_expected_net"] == pytest.approx(0.03)
    assert "delta_hype" in audit["gaps"]


@pytest.mark.asyncio
async def test_audit_candidate_abstains_on_all_failures():
    client = FakeClient([RuntimeError("boom"), RuntimeError("boom")])
    audit = await llm_gate.audit_candidate(client, "AAPL", {"prob": 0.7}, k=2)
    assert audit["abstain"] is True


def _audit(direction="buy", fact_score=0.6, min_expected_net=0.05, delta_hype=0.1):
    return {
        "direction": direction,
        "fact_score": fact_score,
        "belief_score": fact_score + delta_hype,
        "min_expected_net": min_expected_net,
        "gaps": {"delta_hype": delta_hype, "delta_misprice": 0.0, "p_mkt_score": 0.0},
    }


def test_ir_decide_entry_gates():
    quant = {"prob": 0.7, "exp_ret": 0.04}
    ok = llm_gate.ir_decide(quant, _audit(), buy_threshold=0.6, earnings_in_days=None, held=False)
    assert ok["verdict"] == "BUY_OK"

    blocked_earn = llm_gate.ir_decide(
        quant, _audit(), buy_threshold=0.6, earnings_in_days=2.0, held=False
    )
    assert blocked_earn["verdict"] == "BUY_BLOCKED"

    mismatch = llm_gate.ir_decide(
        quant, _audit(direction="sell"), buy_threshold=0.6, earnings_in_days=None, held=False
    )
    assert mismatch["verdict"] == "BUY_BLOCKED"

    abstain = llm_gate.ir_decide(quant, None, buy_threshold=0.6, earnings_in_days=None, held=False)
    assert abstain["verdict"] == "ABSTAIN"


def test_ir_decide_held_panic_block():
    quant = {"prob": 0.4, "exp_ret": -0.01}
    sell_ok = llm_gate.ir_decide(
        quant, _audit(direction="sell", fact_score=0.2), buy_threshold=0.6,
        earnings_in_days=None, held=True,
    )
    assert sell_ok["verdict"] == "SELL_OK"

    panic_blocked = llm_gate.ir_decide(
        quant, _audit(direction="sell", fact_score=0.9), buy_threshold=0.6,
        earnings_in_days=None, held=True,
    )
    assert panic_blocked["verdict"] == "HOLD"


def test_apply_hybrid_scores_does_not_mutate_original():
    scores = [{"symbol": "AAA", "prob": 0.8, "exp_ret": 0.05, "weak_streak": 0}]
    audits = {"AAA": {"abstain": False, "ir_verdict": "BUY_BLOCKED"}}
    adjusted = llm_gate.apply_hybrid_scores(scores, audits)
    assert adjusted[0]["prob"] == 0.0
    assert adjusted[0]["exp_ret"] == -1.0
    assert scores[0]["prob"] == 0.8

    sell = llm_gate.apply_hybrid_scores(
        scores, {"AAA": {"abstain": False, "ir_verdict": "SELL_OK"}}
    )
    assert sell[0]["weak_streak"] == 3


def test_llm_gate_disabled_by_default(monkeypatch):
    monkeypatch.delenv("LIVE_PAPER_LLM_GATE", raising=False)
    assert llm_gate.llm_gate_enabled() is False
    monkeypatch.setenv("LIVE_PAPER_LLM_GATE", "1")
    assert llm_gate.llm_gate_enabled() is True
