"""타이밍 게임 LLM 감사 게이트(ai-step 연동) 테스트.

- apply_verdict/is_hard_sell/선제 점검 순수 매핑
- 익명 프롬프트(실제 심볼·날짜 없음) + 구간 시퀀스 + K회 샘플 감사 후 IR 판정
- 타임아웃 시 ABSTAIN 폴백으로 ai-step이 막히지 않음
- ai_step 통합: BUY 차단→WAIT, BUY 허용→실행, 하드 매도는 게이트 미적용, 패닉 매도 차단,
  보유 약신호 선제 점검(SELL_OK만 매도)
"""
from __future__ import annotations

import asyncio
import time

import pytest

from app.config.settings import Settings, settings
from app.domains.timing import ai_player
from app.domains.timing import llm_gate as game_llm_gate
from app.domains.timing.models import TimingBar
from app.domains.timing.service import RoundState, TimingService


@pytest.fixture(autouse=True)
def _reset_gate_cache(monkeypatch):
    async def _no_models():
        return []

    # 실네트워크 조회 방지: 기본은 빈 목록이라 폴백 모델로 떨어진다.
    monkeypatch.setattr(game_llm_gate, "_fetch_gateway_models", _no_models)
    game_llm_gate.reset_cache_for_tests()
    yield
    game_llm_gate.reset_cache_for_tests()


def test_timing_ir_is_veto_only_for_quant_buy():
    # LLM hold/중립은 퀀트 매수를 허용한다 (livepaper처럼 buy 확인을 요구하지 않음).
    hold_audit = {"direction": "hold", "fact_score": 0.5, "belief_score": 0.4, "min_expected_net": 0.0}
    ir = game_llm_gate.timing_ir_decide({"prob": 0.6, "exp_ret": 0.03}, hold_audit, held=False)
    assert ir["verdict"] == "BUY_OK"
    neutral = {"direction": "abstain", "abstain": False, "min_expected_net": 0.0}
    assert game_llm_gate.timing_ir_decide({}, neutral, held=False)["verdict"] == "BUY_OK"
    # LLM sell·FBPA 과열·최악 기대순익 <= -왕복비용은 거부권으로 차단한다.
    sell_audit = {**hold_audit, "direction": "sell"}
    assert game_llm_gate.timing_ir_decide({}, sell_audit, held=False)["verdict"] == "BUY_BLOCKED"
    hot_audit = {
        "direction": "buy",
        "fact_score": 0.2,
        "belief_score": 0.8,
        "gaps": {"delta_hype": 0.6},  # > 0.4
        "min_expected_net": 0.05,
    }
    assert game_llm_gate.timing_ir_decide({}, hot_audit, held=False)["verdict"] == "BUY_BLOCKED"
    cost_audit = {"direction": "buy", "min_expected_net": -0.02}
    assert game_llm_gate.timing_ir_decide({}, cost_audit, held=False)["verdict"] == "BUY_BLOCKED"
    # 기권은 퀀트 단독(ABSTAIN) 유지.
    assert game_llm_gate.timing_ir_decide({}, {"abstain": True}, held=False)["verdict"] == "ABSTAIN"
    # 보유 중 매도 판정: 팩트 훼손(<0.4) 확인 시에만 SELL_OK, 아니면 HOLD.
    panic = {"direction": "sell", "fact_score": 0.2}
    assert game_llm_gate.timing_ir_decide({}, panic, held=True)["verdict"] == "SELL_OK"
    assert game_llm_gate.timing_ir_decide({}, {**panic, "fact_score": 0.6}, held=True)["verdict"] == "HOLD"
    assert game_llm_gate.timing_ir_decide({}, hold_audit, held=True)["verdict"] == "HOLD"


async def test_audit_decision_llm_hold_allows_quant_buy(monkeypatch):
    hold_card = {**_CARD, "direction": "hold"}
    captured: dict = {}
    monkeypatch.setattr(game_llm_gate, "GatewayAuditClient", _fake_client_class(captured, hold_card))
    monkeypatch.setenv("TIMING_LLM_K", "1")
    result = await game_llm_gate.audit_decision(
        quant={"prob": 0.7, "exp_ret": 0.03, "rs_20d_pct": 5.0},
        held=False,
        pnl_pct=None,
        buy_threshold=0.4755,
        cache_key="hold-allow-1",
    )
    assert result["verdict"] == "BUY_OK"
    assert result["direction"] == "hold"
    assert captured["calls"] == 1


def test_apply_verdict_mapping():
    assert game_llm_gate.apply_verdict("BUY", "BUY_BLOCKED") == "WAIT"
    assert game_llm_gate.apply_verdict("BUY", "BUY_OK") == "BUY"
    assert game_llm_gate.apply_verdict("BUY", "ABSTAIN") == "BUY"
    assert game_llm_gate.apply_verdict("SELL", "HOLD") == "WAIT"
    assert game_llm_gate.apply_verdict("SELL", "SELL_OK") == "SELL"
    assert game_llm_gate.apply_verdict("SELL", "ABSTAIN") == "SELL"
    assert game_llm_gate.apply_verdict("PASS", "BUY_BLOCKED") == "PASS"


def test_enabled_and_timeout_fall_back_to_settings(monkeypatch):
    # .env/.env.local 값은 settings 경유로 읽는다 (프로세스 env가 없을 때).
    monkeypatch.delenv("TIMING_LLM_GATE", raising=False)
    monkeypatch.delenv("TIMING_LLM_TIMEOUT_SECONDS", raising=False)
    monkeypatch.setattr(settings, "TIMING_LLM_GATE", "1")
    monkeypatch.setattr(settings, "TIMING_LLM_TIMEOUT_SECONDS", 7.5)
    assert game_llm_gate.enabled() is True
    assert game_llm_gate.timeout_seconds() == 7.5


def test_default_timeout_covers_measured_gateway_latency(monkeypatch):
    monkeypatch.delenv("TIMING_LLM_TIMEOUT_SECONDS", raising=False)
    # HF 게이트웨이 deep-judge 실측 성공 15~17초, 실패 중단 약 19초 (2026-12-18 측정).
    # 기본·상한 60초로 프론트 aiStep 타임아웃(60초)과 정렬한다.
    assert game_llm_gate.DEFAULT_TIMEOUT_SECONDS == 60.0
    assert Settings.model_fields["TIMING_LLM_TIMEOUT_SECONDS"].default == 60.0
    assert game_llm_gate.timeout_seconds() == 60.0


def test_timeout_env_above_cap_is_clamped(monkeypatch):
    monkeypatch.setenv("TIMING_LLM_TIMEOUT_SECONDS", "120")
    assert game_llm_gate.timeout_seconds() == 60.0


def test_audit_samples_defaults_to_three_and_clamps(monkeypatch):
    monkeypatch.delenv("TIMING_LLM_K", raising=False)
    assert Settings.model_fields["TIMING_LLM_K"].default == 3
    assert game_llm_gate.audit_samples() == 3
    monkeypatch.setenv("TIMING_LLM_K", "1")
    assert game_llm_gate.audit_samples() == 1
    monkeypatch.setenv("TIMING_LLM_K", "99")
    assert game_llm_gate.audit_samples() == game_llm_gate.MAX_SAMPLES
    monkeypatch.setenv("TIMING_LLM_K", "abc")
    assert game_llm_gate.audit_samples() == 3
    monkeypatch.setenv("TIMING_LLM_K", "")
    assert game_llm_gate.audit_samples() == 3


def test_proactive_sell_due_only_for_held_weak_streak():
    # 최소 보유 5봉을 넘기고 약신호가 2봉 연속이면 선제 점검 대상
    assert game_llm_gate.proactive_sell_due(holding=True, weak_streak=2, held_bars=5, pnl_pct=1.0)
    assert game_llm_gate.proactive_sell_due(holding=True, weak_streak=3, held_bars=6, pnl_pct=-1.0)
    # 미보유·약신호 부족·최소 보유 전·하드 매도(손절/익절/만료)는 제외
    assert not game_llm_gate.proactive_sell_due(holding=False, weak_streak=2, held_bars=9, pnl_pct=None)
    assert not game_llm_gate.proactive_sell_due(holding=True, weak_streak=1, held_bars=9, pnl_pct=0.0)
    assert not game_llm_gate.proactive_sell_due(holding=True, weak_streak=2, held_bars=4, pnl_pct=0.0)
    assert not game_llm_gate.proactive_sell_due(holding=True, weak_streak=2, held_bars=9, pnl_pct=-8.0)
    assert not game_llm_gate.proactive_sell_due(holding=True, weak_streak=2, held_bars=9, pnl_pct=25.0)
    assert not game_llm_gate.proactive_sell_due(
        holding=True, weak_streak=2, held_bars=ai_player.MAX_HOLD_BARS, pnl_pct=0.0
    )


def test_apply_proactive_verdict_only_sell_ok_escalates():
    assert game_llm_gate.apply_proactive_verdict("WAIT", "SELL_OK") == "SELL"
    assert game_llm_gate.apply_proactive_verdict("WAIT", "HOLD") == "WAIT"
    assert game_llm_gate.apply_proactive_verdict("WAIT", "ABSTAIN") == "WAIT"
    assert game_llm_gate.apply_proactive_verdict("WAIT", "BUY_BLOCKED") == "WAIT"


def test_segment_sequence_for_bars_marks_ongoing_last_segment():
    closes = [100.0, 101.0, 102.0, 103.0, 102.0, 101.0, 100.0]
    bars = [
        TimingBar(
            time=1_700_000_000 + i * 86400,
            label=f"2024-01-{i + 1:02d}",
            open=c,
            high=c,
            low=c,
            close=c,
            volume=1000,
        )
        for i, c in enumerate(closes)
    ]
    seq = ai_player.segment_sequence_for_bars(bars, limit=5)
    assert [(s["direction"], s["days"]) for s in seq] == [(1, 3), (-1, 3)]
    assert seq[-1]["cum_pct"] == pytest.approx((100.0 / 103.0 - 1.0) * 100.0, abs=0.01)
    assert len(ai_player.segment_sequence_for_bars(bars, limit=1)) == 1
    assert ai_player.segment_sequence_for_bars(bars[:1]) == []


def test_pinned_model_env_and_settings(monkeypatch):
    monkeypatch.delenv("TIMING_LLM_MODEL", raising=False)
    monkeypatch.setattr(settings, "TIMING_LLM_MODEL", "")
    assert game_llm_gate.pinned_model() is None
    monkeypatch.setattr(settings, "TIMING_LLM_MODEL", "opencode/deepseek-v4.1-flash-free")
    assert game_llm_gate.pinned_model() == "opencode/deepseek-v4.1-flash-free"
    monkeypatch.setenv("TIMING_LLM_MODEL", "opencode/muse-ember-1.1-free")
    assert game_llm_gate.pinned_model() == "opencode/muse-ember-1.1-free"
    monkeypatch.setenv("TIMING_LLM_MODEL", "")
    assert game_llm_gate.pinned_model() is None


def _catalog_model(model_id, idx, structured, ctx, created, description="", **extra):
    return {
        "id": model_id,
        "intelligenceIndex": idx,
        "supportsStructuredOutput": structured,
        "contextLength": ctx,
        "created": created,
        "description": description,
        "outputModalities": ["text"],
        "inputModalities": ["text"],
        **extra,
    }


def test_select_best_model_excludes_tiny_quota_and_prefers_structured():
    catalog = [
        _catalog_model("gemini-4-hydrogen", 54, None, 1_048_576, 100, "Free tier quota: 20 RPD."),
        _catalog_model("opencode/deepseek-v4.1-flash-free", 41, True, 200_000, 99),
        _catalog_model("opencode/muse-ember-1.1-free", 41, True, 1_048_576, 10),
        _catalog_model("meta/muse-ember-1.1:free", 41, None, 1_048_576, 100),
    ]
    assert game_llm_gate.select_best_model(catalog) == "opencode/muse-ember-1.1-free"


def test_select_best_model_relaxes_structured_when_none_available():
    catalog = [
        _catalog_model("model/low", 10, None, 32_768, 5),
        _catalog_model("model/high", 30, None, 32_768, 1),
        _catalog_model("model/speech", 99, True, 32_768, 9, isSpeechGenerationModel=True),
    ]
    assert game_llm_gate.select_best_model(catalog) == "model/high"
    assert game_llm_gate.select_best_model([]) is None


async def test_select_audit_model_fetches_once_per_day(monkeypatch):
    monkeypatch.delenv("TIMING_LLM_MODEL", raising=False)
    monkeypatch.setattr(settings, "TIMING_LLM_MODEL", "")
    calls = {"n": 0}

    async def fake_fetch():
        calls["n"] += 1
        return [
            _catalog_model("gemini-4-hydrogen", 54, None, 1_048_576, 100, "Free tier quota: 20 RPD."),
            _catalog_model("opencode/muse-ember-1.1-free", 41, True, 1_048_576, 10),
        ]

    monkeypatch.setattr(game_llm_gate, "_fetch_gateway_models", fake_fetch)
    assert await game_llm_gate.select_audit_model() == "opencode/muse-ember-1.1-free"
    assert await game_llm_gate.select_audit_model() == "opencode/muse-ember-1.1-free"
    assert calls["n"] == 1


async def test_select_audit_model_falls_back_when_fetch_fails(monkeypatch):
    monkeypatch.delenv("TIMING_LLM_MODEL", raising=False)
    monkeypatch.setattr(settings, "TIMING_LLM_MODEL", "")

    async def boom():
        raise RuntimeError("gateway down")

    monkeypatch.setattr(game_llm_gate, "_fetch_gateway_models", boom)
    assert await game_llm_gate.select_audit_model() == game_llm_gate.FALLBACK_AUDIT_MODEL


def test_process_env_takes_precedence_over_settings(monkeypatch):
    monkeypatch.setattr(settings, "TIMING_LLM_GATE", "1")
    monkeypatch.setenv("TIMING_LLM_GATE", "0")
    assert game_llm_gate.enabled() is False


def test_hard_sell_bypasses_gate():
    assert game_llm_gate.apply_verdict("SELL", "HOLD", hard_sell=True) == "SELL"
    assert game_llm_gate.is_hard_sell(-8.0, 10)  # 손절 경계
    assert game_llm_gate.is_hard_sell(25.0, 10)  # 익절 경계
    assert game_llm_gate.is_hard_sell(0.0, ai_player.MAX_HOLD_BARS)
    assert game_llm_gate.is_hard_sell(5.0, 7, profit_protect=True)  # 흐름 꺾임 이익 보호
    assert not game_llm_gate.is_hard_sell(5.0, 7)
    assert not game_llm_gate.is_hard_sell(-7.9, 10)
    assert not game_llm_gate.is_hard_sell(None, 10)


_CARD = {
    "direction": "buy",
    "confidence": 0.8,
    "bull_pct": 0.6,
    "base_pct": 0.3,
    "bear_pct": 0.1,
    "min_expected_net": 0.05,
    "fact_score": 0.6,
    "belief_score": 0.5,
    "risks": [],
}


def _fake_client_class(captured: dict, card: dict | None = None, delay: float = 0.0):
    class FakeClient:
        def __init__(self, timeout=None, model=None):
            captured["timeout"] = timeout
            captured["model"] = model

        async def chat_json(self, messages, temperature=0.2):
            captured["messages"] = messages
            captured["calls"] = captured.get("calls", 0) + 1
            if delay:
                await asyncio.sleep(delay)
            return dict(card or _CARD)

    return FakeClient


async def test_audit_prompt_is_anonymized_and_entry_allowed(monkeypatch):
    captured: dict = {}
    monkeypatch.setattr(game_llm_gate, "GatewayAuditClient", _fake_client_class(captured))
    monkeypatch.setenv("TIMING_LLM_TIMEOUT_SECONDS", "2")
    monkeypatch.delenv("TIMING_LLM_K", raising=False)
    quant = {
        "prob": 0.9,
        "exp_ret": 0.05,
        "seg_days": 6.0,
        "ret_20d": 0.1,
        "rs_20d": 0.05,
        "rs_20d_pct": 5.0,
    }
    result = await game_llm_gate.audit_decision(
        quant=quant, held=False, pnl_pct=None, buy_threshold=0.52, cache_key="anon-1"
    )
    assert result["verdict"] == "BUY_OK"
    assert captured["timeout"] == 2.0
    assert captured["model"] == "opencode/muse-ember-1.1-free"
    assert captured["calls"] == 3  # 기본 K=3 샘플링
    prompt = "\n".join(str(m.get("content", "")) for m in captured["messages"])
    assert "비공개 종목" in prompt
    assert "TEST" not in prompt  # 실제 심볼·날짜가 새지 않는다


async def test_audit_decision_k3_uses_worst_expected_net(monkeypatch):
    cards = iter(
        [
            {**_CARD, "min_expected_net": 0.05},
            {**_CARD, "min_expected_net": -0.02},
            {**_CARD, "min_expected_net": 0.06},
        ]
    )
    calls = {"n": 0}

    class MultiClient:
        def __init__(self, timeout=None, model=None):
            pass

        async def chat_json(self, messages, temperature=0.2):
            calls["n"] += 1
            return dict(next(cards))

    monkeypatch.setattr(game_llm_gate, "GatewayAuditClient", MultiClient)
    monkeypatch.setenv("TIMING_LLM_K", "3")
    quant = {"prob": 0.9, "exp_ret": 0.05, "rs_20d_pct": 5.0}
    result = await game_llm_gate.audit_decision(
        quant=quant, held=False, pnl_pct=None, buy_threshold=0.52, cache_key="k3-1"
    )
    assert calls["n"] == 3
    # 최악 샘플 -0.02는 -왕복비용(-0.0105) 이하라 거부권(veto)에서 차단된다
    assert result["verdict"] == "BUY_BLOCKED"
    assert any("기대순익" in line and "veto" in line for line in result["trace"])


async def test_audit_candidate_deadline_skips_extra_samples(monkeypatch):
    from app.domains.livepaper import llm_gate as livepaper_llm_gate

    calls = {"n": 0}

    class SlowishClient:
        async def chat_json(self, messages, temperature=0.2):
            calls["n"] += 1
            return dict(_CARD)

    audit = await livepaper_llm_gate.audit_candidate(
        SlowishClient(),
        "비공개 종목",
        {"prob": 0.9, "exp_ret": 0.05, "rs_20d_pct": 5.0},
        held=False,
        k=3,
        deadline=time.monotonic() - 1.0,
    )
    assert calls["n"] == 1  # 첫 샘플 후 예산 소진 → 추가 샘플 생략
    assert not audit["abstain"]


async def test_audit_timeout_falls_back_to_abstain(monkeypatch):
    captured: dict = {}
    monkeypatch.setattr(
        game_llm_gate, "GatewayAuditClient", _fake_client_class(captured, delay=5.0)
    )
    monkeypatch.setenv("TIMING_LLM_TIMEOUT_SECONDS", "0.5")
    started = time.monotonic()
    result = await game_llm_gate.audit_decision(
        quant={"prob": 0.9, "exp_ret": 0.05},
        held=False,
        pnl_pct=None,
        buy_threshold=0.52,
        cache_key="timeout-1",
    )
    assert result["verdict"] == "ABSTAIN"
    assert time.monotonic() - started < 2.0


async def test_concurrent_audits_same_round_are_serialized(monkeypatch):
    calls = {"n": 0}

    class SlowClient:
        def __init__(self, timeout=None, model=None):
            pass

        async def chat_json(self, messages, temperature=0.2):
            calls["n"] += 1
            await asyncio.sleep(0.3)
            return dict(_CARD)

    monkeypatch.setattr(game_llm_gate, "GatewayAuditClient", SlowClient)
    monkeypatch.delenv("TIMING_LLM_K", raising=False)
    quant = {"prob": 0.9, "exp_ret": 0.05, "rs_20d_pct": 5.0}
    first, second = await asyncio.gather(
        game_llm_gate.audit_decision(
            quant=quant, held=False, pnl_pct=None, buy_threshold=0.52, cache_key="round-1:10:None"
        ),
        game_llm_gate.audit_decision(
            quant=quant, held=False, pnl_pct=None, buy_threshold=0.52, cache_key="round-1:11:None"
        ),
    )
    assert calls["n"] == game_llm_gate.audit_samples()  # 한 감사(K=3)만 게이트웨이를 호출한다
    assert {first["verdict"], second["verdict"]} == {"BUY_OK", "ABSTAIN"}


async def test_failed_audit_is_not_cached_and_retries_next_poll(monkeypatch):
    monkeypatch.setenv("TIMING_LLM_K", "1")
    calls = {"n": 0}

    class FlakyClient:
        def __init__(self, timeout=None, model=None):
            pass

        async def chat_json(self, messages, temperature=0.2):
            calls["n"] += 1
            if calls["n"] == 1:
                raise RuntimeError("gateway 429")
            return dict(_CARD)

    monkeypatch.setattr(game_llm_gate, "GatewayAuditClient", FlakyClient)
    quant = {"prob": 0.9, "exp_ret": 0.05, "rs_20d_pct": 5.0}
    kwargs = dict(quant=quant, held=False, pnl_pct=None, buy_threshold=0.52, cache_key="round-2:10:None")
    assert (await game_llm_gate.audit_decision(**kwargs))["verdict"] == "ABSTAIN"
    assert (await game_llm_gate.audit_decision(**kwargs))["verdict"] == "BUY_OK"
    assert calls["n"] == 2


def _bars(n=320):
    bars = []
    price = 100.0
    for i in range(n):
        price *= 1.001
        bars.append(
            TimingBar(
                time=1_700_000_000 + i * 86400,
                label=f"2024-{(i % 12) + 1:02d}-{(i % 28) + 1:02d}",
                open=price,
                high=price * 1.01,
                low=price * 0.99,
                close=price,
                volume=100_000,
            )
        )
    return bars


def _state(service: TimingService, round_id: str = "llm-gate-round") -> RoundState:
    bars = _bars()
    state = RoundState(
        round_id=round_id,
        symbol="TEST",
        name="테스트",
        market="US",
        interval="1d",
        bars=bars,
        daily_bars=bars,
        context_start=0,
        decision_idx=240,
        cursor=240,
        end_idx=len(bars) - 1,
        created_at=time.monotonic(),
        mode="manual",
        speed_ms=0,
        is_manual=True,
    )
    service._rounds[state.round_id] = state
    return state


def _patch_quant(monkeypatch, detail: dict, audit_result: dict | None, calls: dict):
    bundle = ai_player.AiModelBundle(
        classifier=None, regressor=None, feature_columns=[], buy_prob_threshold=0.52
    )
    monkeypatch.setattr(ai_player, "ensure_available", lambda: bundle)
    monkeypatch.setattr(
        ai_player, "scores_detail_for_bars", lambda bundle, bars, key: dict(detail)
    )
    monkeypatch.setenv("TIMING_LLM_GATE", "1")

    async def fake_audit(*, quant, held, pnl_pct, buy_threshold, cache_key):
        calls["n"] = calls.get("n", 0) + 1
        calls["quant"] = quant
        return dict(audit_result or {"verdict": "ABSTAIN", "trace": [], "direction": "abstain", "abstain": True})

    monkeypatch.setattr(game_llm_gate, "audit_decision", fake_audit)


def test_ai_step_llm_gate_blocks_buy(monkeypatch):
    service = TimingService()
    _state(service)
    calls: dict = {}
    _patch_quant(
        monkeypatch,
        {"prob": 0.9, "exp_ret": 0.05, "seg_days": 99.0, "weak_streak": 0},
        {"verdict": "BUY_BLOCKED", "trace": ["sign_agree 불일치"], "direction": "sell", "abstain": False},
        calls,
    )
    resp = asyncio.run(service.ai_step("llm-gate-round"))
    assert calls["n"] == 1
    assert resp.ai_action == "WAIT"
    assert resp.status == "playing"
    assert resp.ai_llm_verdict == "BUY_BLOCKED"
    assert resp.ai_llm_trace == ["sign_agree 불일치"]


def test_ai_step_llm_gate_allows_buy(monkeypatch):
    service = TimingService()
    _state(service)
    calls: dict = {}
    _patch_quant(
        monkeypatch,
        {"prob": 0.9, "exp_ret": 0.05, "seg_days": 99.0, "weak_streak": 0},
        {"verdict": "BUY_OK", "trace": ["전 게이트 통과"], "direction": "buy", "abstain": False},
        calls,
    )
    resp = asyncio.run(service.ai_step("llm-gate-round"))
    assert resp.ai_action == "BUY"
    assert resp.status == "long"
    assert resp.ai_llm_verdict == "BUY_OK"


def test_ai_step_llm_gate_blocks_panic_sell(monkeypatch):
    service = TimingService()
    state = _state(service)
    # 수동 모드 ai_step은 커서를 241로 전진시킨다. 진입가 ≈ 현재가×0.99 (손익 +1%, 하드 매도 아님)
    state.status = "long"
    state.entry_idx = 230
    state.entry_price = state.bars[241].close * 0.99
    calls: dict = {}
    _patch_quant(
        monkeypatch,
        {"prob": 0.3, "exp_ret": -0.05, "seg_days": 5.0, "weak_streak": 3},
        {"verdict": "HOLD", "trace": ["패닉 매도 차단"], "direction": "sell", "abstain": False},
        calls,
    )
    resp = asyncio.run(service.ai_step("llm-gate-round"))
    assert calls["n"] == 1
    assert resp.ai_action == "WAIT"
    assert resp.status == "long"
    assert resp.ai_llm_verdict == "HOLD"


def test_ai_step_llm_gate_skips_hard_sell(monkeypatch):
    service = TimingService()
    state = _state(service)
    state.status = "long"
    state.entry_idx = 200
    state.entry_price = state.bars[200].close * 0.7  # 현재가 기준 +40%대 → 익절 하드 매도
    calls: dict = {}
    _patch_quant(
        monkeypatch,
        {"prob": 0.3, "exp_ret": -0.05, "seg_days": 5.0, "weak_streak": 3},
        {"verdict": "HOLD", "trace": ["패닉 매도 차단"], "direction": "sell", "abstain": False},
        calls,
    )
    resp = asyncio.run(service.ai_step("llm-gate-round"))
    assert calls.get("n", 0) == 0  # 하드 매도는 감사 자체를 하지 않는다
    assert resp.ai_action == "SELL"
    assert resp.ai_llm_verdict is None


def test_ai_step_llm_gate_skips_profit_protect_sell(monkeypatch):
    service = TimingService()
    state = _state(service)
    state.status = "long"
    state.entry_idx = 234  # 커서 241 기준 보유 7봉
    state.entry_price = state.bars[241].close / 1.05  # 손익 +5%, 약신호 1봉
    calls: dict = {}
    _patch_quant(
        monkeypatch,
        {"prob": 0.30, "exp_ret": 0.03, "seg_days": 5.0, "weak_streak": 1},
        {"verdict": "HOLD", "trace": ["패닉 매도 차단"], "direction": "sell", "abstain": False},
        calls,
    )
    resp = asyncio.run(service.ai_step("llm-gate-round"))
    assert calls.get("n", 0) == 0  # 흐름 꺾임 이익 보호는 하드 매도처럼 감사를 생략한다
    assert resp.ai_action == "SELL"
    assert resp.ai_llm_verdict is None


def test_ai_step_proactive_audit_sells_on_sell_ok(monkeypatch):
    service = TimingService()
    state = _state(service)
    state.status = "long"
    state.entry_idx = 234  # 커서 241 기준 보유 7봉 (최소 보유 5봉 이상)
    state.entry_price = state.bars[241].close / 1.01  # 손익 +1% (하드 매도·이익 보호 아님)
    calls: dict = {}
    _patch_quant(
        monkeypatch,
        {"prob": 0.30, "exp_ret": -0.05, "seg_days": 5.0, "weak_streak": 2},
        {"verdict": "SELL_OK", "trace": ["보유 종목 펀더멘털 훼손"], "direction": "sell", "abstain": False},
        calls,
    )
    resp = asyncio.run(service.ai_step("llm-gate-round"))
    assert calls["n"] == 1
    assert calls["quant"]["weak_streak"] == 2
    assert calls["quant"]["held_bars"] == 7
    assert calls["quant"]["segments"]  # 구간 시퀀스가 게이트로 전달된다
    assert resp.ai_action == "SELL"
    assert resp.ai_llm_verdict == "SELL_OK"


def test_ai_step_proactive_audit_keeps_wait_on_hold(monkeypatch):
    service = TimingService()
    state = _state(service)
    state.status = "long"
    state.entry_idx = 234
    state.entry_price = state.bars[241].close / 1.01  # 손익 +1% (하드 매도·이익 보호 아님)
    calls: dict = {}
    _patch_quant(
        monkeypatch,
        {"prob": 0.30, "exp_ret": -0.05, "seg_days": 5.0, "weak_streak": 2},
        {"verdict": "HOLD", "trace": ["패닉 매도 차단"], "direction": "sell", "abstain": False},
        calls,
    )
    resp = asyncio.run(service.ai_step("llm-gate-round"))
    assert calls["n"] == 1
    assert resp.ai_action == "WAIT"
    assert resp.status == "long"
    assert resp.ai_llm_verdict == "HOLD"


def test_ai_step_proactive_audit_respects_min_hold(monkeypatch):
    service = TimingService()
    state = _state(service)
    state.status = "long"
    state.entry_idx = 238  # 커서 241 기준 보유 3봉 (< 최소 보유 5봉)
    state.entry_price = state.bars[241].close
    calls: dict = {}
    _patch_quant(
        monkeypatch,
        {"prob": 0.30, "exp_ret": -0.05, "seg_days": 5.0, "weak_streak": 2},
        {"verdict": "SELL_OK", "trace": ["보유 종목 훼손"], "direction": "sell", "abstain": False},
        calls,
    )
    resp = asyncio.run(service.ai_step("llm-gate-round"))
    assert calls.get("n", 0) == 0
    assert resp.ai_action == "WAIT"
    assert resp.status == "long"
