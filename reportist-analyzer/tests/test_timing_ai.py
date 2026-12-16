"""AI 플레이어 정책/서비스 통합 테스트 (실제 모델 pickle 없이 스텁으로 검증)."""
import asyncio
import time

import pytest

from app.domains.timing import ai_player
from app.domains.timing.errors import AiModelUnavailableError
from app.domains.timing.models import TimingBar
from app.domains.timing.service import RoundState, TimingService


def test_policy_buy_wait_sell():
    assert ai_player.policy_action(0.6, 0.03, holding=False) == "BUY"
    # 검증 규칙(확률 상위 20%)과 동일하게 확률만으로 매수한다. 기대값 음수여도 확률이 높으면 매수.
    assert ai_player.policy_action(0.6, -0.01, holding=False) == "BUY"
    assert ai_player.policy_action(0.4, 0.03, holding=False) == "WAIT"
    # 판단 창(5봉) 안에 신호가 없으면 패스한다. 5봉째에도 확률이 임계값 이상이면 매수가 우선.
    assert ai_player.policy_action(0.4, 0.03, holding=False, elapsed_bars=4) == "WAIT"
    assert ai_player.policy_action(0.4, 0.03, holding=False, elapsed_bars=5) == "PASS"
    assert ai_player.policy_action(0.47, 0.03, holding=False, elapsed_bars=5) == "PASS"
    assert ai_player.policy_action(0.5, 0.03, holding=False, elapsed_bars=5) == "BUY"
    assert ai_player.policy_action(0.6, 0.03, holding=True, pnl_pct=2.0, held_bars=10) == "WAIT"
    assert ai_player.policy_action(0.3, 0.03, holding=True, pnl_pct=2.0) == "SELL"
    assert ai_player.policy_action(0.6, 0.03, holding=True, pnl_pct=-9.0) == "SELL"
    assert ai_player.policy_action(0.6, 0.03, holding=True, pnl_pct=26.0) == "SELL"
    assert ai_player.policy_action(0.6, 0.03, holding=True, pnl_pct=2.0, held_bars=60) == "SELL"


def test_predict_scores_uses_native_boosters():
    import pandas as pd

    class FakeBooster:
        def __init__(self, value):
            self.value = value
            self.seen_shape = None

        def predict(self, x):
            self.seen_shape = x.shape
            return x[:, 0] * 0 + self.value

    bundle = ai_player.AiModelBundle(
        classifier=None,
        regressor=None,
        feature_columns=["a", "b"],
        buy_prob_threshold=0.52,
        booster_clf=FakeBooster(0.7),
        booster_reg=FakeBooster(-0.01),
    )
    prob, exp = ai_player._predict_scores(bundle, pd.DataFrame({"a": [1.0], "b": [2.0]}))
    assert prob == 0.7
    assert exp == -0.01


def test_model_unavailable_without_pickle(monkeypatch):
    ai_player.reset_cache_for_tests()
    monkeypatch.setenv("TIMING_MODEL_PATH", "Z:/nonexistent/timing_lgbm.pkl")
    with pytest.raises(AiModelUnavailableError):
        ai_player.ensure_available()
    ai_player.reset_cache_for_tests()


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


def _state(service: TimingService) -> RoundState:
    bars = _bars()
    state = RoundState(
        round_id="ai-test-round",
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


def test_ai_step_buys_when_model_confident(monkeypatch):
    service = TimingService()
    _state(service)
    bundle = ai_player.AiModelBundle(classifier=None, regressor=None, feature_columns=[], buy_prob_threshold=0.52)
    monkeypatch.setattr(ai_player, "ensure_available", lambda: bundle)
    monkeypatch.setattr(ai_player, "scores_for_bars", lambda bars, key: (0.9, 0.05))

    async def run():
        return await service.ai_step("ai-test-round")

    resp = asyncio.run(run())
    assert resp.ai_action == "BUY"
    assert resp.status == "long"
    assert resp.ai_prob_profit_20d == 0.9


def test_ai_step_waits_when_model_weak(monkeypatch):
    service = TimingService()
    _state(service)
    bundle = ai_player.AiModelBundle(classifier=None, regressor=None, feature_columns=[], buy_prob_threshold=0.52)
    monkeypatch.setattr(ai_player, "ensure_available", lambda: bundle)
    monkeypatch.setattr(ai_player, "scores_for_bars", lambda bars, key: (0.3, -0.02))

    async def run():
        return await service.ai_step("ai-test-round")

    resp = asyncio.run(run())
    assert resp.ai_action == "WAIT"
    assert resp.status == "playing"
    assert len(resp.new_bars) == 1  # 수동 모드: 봉 한 개 전진
