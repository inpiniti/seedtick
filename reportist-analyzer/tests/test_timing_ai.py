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
    # 판단 창(5봉) 안에 신호가 없으면 패스한다. 5봉째에도 확률이 임계값(0.45) 이상이면 더 기다리고,
    # 0.45 이상 확률은 10봉째에 강제 패스한다. 임계값 이상 확률이면 매수가 우선.
    assert ai_player.policy_action(0.4, 0.03, holding=False, elapsed_bars=4) == "WAIT"
    assert ai_player.policy_action(0.4, 0.03, holding=False, elapsed_bars=5) == "PASS"
    assert ai_player.policy_action(0.47, 0.03, holding=False, elapsed_bars=5) == "WAIT"
    assert ai_player.policy_action(0.47, 0.03, holding=False, elapsed_bars=9) == "WAIT"
    assert ai_player.policy_action(0.47, 0.03, holding=False, elapsed_bars=10) == "PASS"
    assert ai_player.policy_action(0.5, 0.03, holding=False, elapsed_bars=5) == "BUY"
    assert ai_player.policy_action(0.6, 0.03, holding=True, pnl_pct=2.0, held_bars=10) == "WAIT"
    assert ai_player.policy_action(0.3, 0.03, holding=True, pnl_pct=2.0) == "SELL"
    assert ai_player.policy_action(0.6, 0.03, holding=True, pnl_pct=-9.0) == "SELL"
    assert ai_player.policy_action(0.6, 0.03, holding=True, pnl_pct=26.0) == "SELL"
    assert ai_player.policy_action(0.6, 0.03, holding=True, pnl_pct=2.0, held_bars=60) == "SELL"


def test_policy_champion_gates():
    # 챌린지 검증 우세 정책: 기대수익 게이트 + 구간 나이 게이트로 매수 차단
    assert ai_player.policy_action(0.6, -0.01, holding=False, buy_exp_gate=True) == "WAIT"
    # 라이브페이퍼 기본값(R2G)은 구간 나이 3일 미만을 막는다.
    assert ai_player.BUY_MIN_SEG_DAYS == 3
    assert ai_player.policy_action(0.6, 0.03, holding=False, seg_days=2, buy_min_seg_days=3) == "WAIT"
    assert ai_player.policy_action(0.6, 0.03, holding=False, seg_days=3, buy_min_seg_days=3) == "BUY"
    assert ai_player.policy_action(0.6, 0.03, holding=False, seg_days=None, buy_min_seg_days=3) == "BUY"
    # 타이밍 게임 게이트는 1일 이상: 신선한 상승 전환(seg_days 1~2)에서도 매수한다.
    assert ai_player.TIMING_BUY_MIN_SEG_DAYS == 1
    assert ai_player.policy_action(
        0.50, 0.005, holding=False, buy_exp_gate=True, seg_days=1, buy_min_seg_days=ai_player.TIMING_BUY_MIN_SEG_DAYS
    ) == "BUY"
    assert ai_player.policy_action(
        0.50, 0.005, holding=False, buy_exp_gate=True, seg_days=2, buy_min_seg_days=ai_player.TIMING_BUY_MIN_SEG_DAYS
    ) == "BUY"
    assert ai_player.policy_action(
        0.50, 0.005, holding=False, buy_exp_gate=True, seg_days=0, buy_min_seg_days=ai_player.TIMING_BUY_MIN_SEG_DAYS
    ) == "WAIT"
    # 판단 창 패스 규칙은 그대로: 5봉째 약확률(<0.45)이면 패스, 10봉째는 강제 패스.
    assert ai_player.policy_action(0.44, 0.005, holding=False, elapsed_bars=5) == "PASS"
    assert ai_player.policy_action(0.47, 0.005, holding=False, elapsed_bars=9) == "WAIT"
    assert ai_player.policy_action(0.47, 0.005, holding=False, elapsed_bars=10) == "PASS"
    # 약신호 매도는 최소 보유 이후 3봉 연속일 때만, 손절은 즉시
    assert ai_player.policy_action(0.3, 0.03, holding=True, pnl_pct=2.0, held_bars=10, weak_streak=3, min_hold_bars=5, sell_streak_need=3) == "SELL"
    assert ai_player.policy_action(0.3, 0.03, holding=True, pnl_pct=2.0, held_bars=10, weak_streak=2, min_hold_bars=5, sell_streak_need=3) == "WAIT"
    assert ai_player.policy_action(0.3, 0.03, holding=True, pnl_pct=2.0, held_bars=3, weak_streak=3, min_hold_bars=5, sell_streak_need=3) == "WAIT"
    assert ai_player.policy_action(0.9, 0.03, holding=True, pnl_pct=-9.0, held_bars=1, weak_streak=0, min_hold_bars=5, sell_streak_need=3) == "SELL"


def test_policy_profit_protect_exit():
    # 흐름 꺾임 이익 보호: 이익 구간에서 약신호면 3봉 연속/최소 5봉을 기다리지 않고 즉시 매도
    assert ai_player.profit_protect_due(0.30, 0.03, pnl_pct=5.0, held_bars=2)
    assert ai_player.profit_protect_due(0.60, -0.03, pnl_pct=5.0, held_bars=7)
    assert not ai_player.profit_protect_due(0.60, 0.03, pnl_pct=5.0, held_bars=7)
    assert not ai_player.profit_protect_due(0.30, -0.03, pnl_pct=2.0, held_bars=7)  # 2% 초과만
    assert not ai_player.profit_protect_due(0.30, -0.03, pnl_pct=5.0, held_bars=1)  # 최소 2봉 보유
    assert not ai_player.profit_protect_due(0.30, -0.03, pnl_pct=None, held_bars=7)
    sell = ai_player.policy_action(
        0.30,
        -0.03,
        holding=True,
        pnl_pct=5.0,
        held_bars=2,
        weak_streak=1,
        min_hold_bars=5,
        sell_streak_need=3,
        profit_protect=True,
    )
    assert sell == "SELL"
    wait = ai_player.policy_action(
        0.30,
        -0.03,
        holding=True,
        pnl_pct=5.0,
        held_bars=2,
        weak_streak=1,
        min_hold_bars=5,
        sell_streak_need=3,
    )
    assert wait == "WAIT"  # 기본값은 기존 동작 유지(라이브페이퍼 등)
    small_profit = ai_player.policy_action(
        0.30,
        -0.03,
        holding=True,
        pnl_pct=1.0,
        held_bars=2,
        weak_streak=1,
        min_hold_bars=5,
        sell_streak_need=3,
        profit_protect=True,
    )
    assert small_profit == "WAIT"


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


def test_calibration_applied_in_predict_scores():
    import pandas as pd

    class FakeBooster:
        def __init__(self, value):
            self.value = value

        def predict(self, x):
            return x[:, 0] * 0 + self.value

    bundle = ai_player.AiModelBundle(
        classifier=None,
        regressor=None,
        feature_columns=["a", "b"],
        buy_prob_threshold=0.52,
        booster_clf=FakeBooster(0.5),
        booster_reg=FakeBooster(0.01),
        calibration={"x_thresholds": [0.0, 0.5, 1.0], "y_thresholds": [0.0, 0.4, 1.0]},
    )
    prob, exp = ai_player._predict_scores(bundle, pd.DataFrame({"a": [1.0], "b": [2.0]}))
    assert prob == 0.4  # 원본 0.5가 보정 breakpoints로 0.4가 된다
    assert exp == 0.01
    # 보정기가 없으면 항등이다.
    bundle.calibration = None
    prob2, _ = ai_player._predict_scores(bundle, pd.DataFrame({"a": [1.0], "b": [2.0]}))
    assert prob2 == 0.5


def test_detail_for_frame_returns_seg_days_and_streak(monkeypatch):
    import numpy as np
    import pandas as pd

    monkeypatch.setattr(ai_player, "_load_benchmark", lambda: None)

    class FakeBooster:
        def __init__(self, value):
            self.value = value

        def predict(self, x):
            return np.full(len(x), self.value)

    rng = np.random.default_rng(0)
    n = 320
    closes = 100 * np.exp(np.cumsum(rng.normal(0.001, 0.01, n)))
    frame = pd.DataFrame(
        {
            "symbol": "TEST",
            "market": "US",
            "date": pd.bdate_range("2023-01-01", periods=n).astype(str),
            "open": closes,
            "high": closes * 1.01,
            "low": closes * 0.99,
            "close": closes,
            "adj_close": closes,
            "volume": rng.integers(1_000_000, 5_000_000, n),
        }
    )
    bundle = ai_player.AiModelBundle(
        classifier=None,
        regressor=None,
        feature_columns=["ret_1d", "seg_days"],
        buy_prob_threshold=0.52,
        booster_clf=FakeBooster(0.9),
        booster_reg=FakeBooster(0.05),
    )
    detail = ai_player.detail_for_frame(bundle, frame)
    assert detail["prob"] == 0.9 and detail["exp_ret"] == 0.05
    assert detail["weak_streak"] == 0
    assert detail["seg_days"] is not None and detail["seg_days"] >= 1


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
    monkeypatch.setattr(
        ai_player,
        "scores_detail_for_bars",
        lambda bundle, bars, key: {"prob": 0.9, "exp_ret": 0.05, "seg_days": 99.0, "weak_streak": 0},
    )

    async def run():
        return await service.ai_step("ai-test-round")

    resp = asyncio.run(run())
    assert resp.ai_action == "BUY"
    assert resp.status == "long"
    assert resp.ai_prob_profit_20d == 0.9


def test_ai_step_buys_on_fresh_segment_signal(monkeypatch):
    """구간 나이 1~2일의 신선한 신호에서도 매수한다 (기존 3일 게이트의 1년 0거래 회귀 방지)."""
    service = TimingService()
    _state(service)
    bundle = ai_player.AiModelBundle(classifier=None, regressor=None, feature_columns=[], buy_prob_threshold=0.4755)
    monkeypatch.setattr(ai_player, "ensure_available", lambda: bundle)
    monkeypatch.setattr(
        ai_player,
        "scores_detail_for_bars",
        lambda bundle, bars, key: {"prob": 0.50, "exp_ret": 0.005, "seg_days": 2.0, "weak_streak": 0},
    )

    resp = asyncio.run(service.ai_step("ai-test-round"))
    assert resp.ai_action == "BUY"
    assert resp.status == "long"


def test_ai_step_skips_flat_segment(monkeypatch):
    """구간 나이 0(방향 없는 구간)은 매수하지 않고 대기한다."""
    service = TimingService()
    _state(service)
    bundle = ai_player.AiModelBundle(classifier=None, regressor=None, feature_columns=[], buy_prob_threshold=0.4755)
    monkeypatch.setattr(ai_player, "ensure_available", lambda: bundle)
    monkeypatch.setattr(
        ai_player,
        "scores_detail_for_bars",
        lambda bundle, bars, key: {"prob": 0.50, "exp_ret": 0.005, "seg_days": 0.0, "weak_streak": 0},
    )

    resp = asyncio.run(service.ai_step("ai-test-round"))
    assert resp.ai_action == "WAIT"
    assert resp.status == "playing"


def test_ai_step_waits_when_model_weak(monkeypatch):
    service = TimingService()
    _state(service)
    bundle = ai_player.AiModelBundle(classifier=None, regressor=None, feature_columns=[], buy_prob_threshold=0.52)
    monkeypatch.setattr(ai_player, "ensure_available", lambda: bundle)
    monkeypatch.setattr(
        ai_player,
        "scores_detail_for_bars",
        lambda bundle, bars, key: {"prob": 0.3, "exp_ret": -0.02, "seg_days": 99.0, "weak_streak": 3},
    )

    async def run():
        return await service.ai_step("ai-test-round")

    resp = asyncio.run(run())
    assert resp.ai_action == "WAIT"
    assert resp.status == "playing"
    assert len(resp.new_bars) == 1  # 수동 모드: 봉 한 개 전진


def test_ai_step_sells_on_profit_protect(monkeypatch):
    """보유 중 이익 구간에서 약신호가 나오면 연속 조건 없이 즉시 익절한다."""
    service = TimingService()
    state = _state(service)
    state.status = "long"
    state.entry_idx = 234  # 커서 241 기준 보유 7봉
    state.entry_price = state.bars[241].close / 1.05  # 손익 +5%
    bundle = ai_player.AiModelBundle(classifier=None, regressor=None, feature_columns=[], buy_prob_threshold=0.52)
    monkeypatch.setattr(ai_player, "ensure_available", lambda: bundle)
    monkeypatch.setattr(
        ai_player,
        "scores_detail_for_bars",
        lambda bundle, bars, key: {"prob": 0.30, "exp_ret": 0.03, "seg_days": 5.0, "weak_streak": 0},
    )

    resp = asyncio.run(service.ai_step("ai-test-round"))
    assert resp.ai_action == "SELL"
    assert resp.status == "revealed"


def _patch_weak_quant(monkeypatch, prob: float = 0.4):
    bundle = ai_player.AiModelBundle(
        classifier=None, regressor=None, feature_columns=[], buy_prob_threshold=0.52
    )
    monkeypatch.setattr(ai_player, "ensure_available", lambda: bundle)
    monkeypatch.setattr(
        ai_player,
        "scores_detail_for_bars",
        lambda bundle, bars, key: {
            "prob": prob,
            "exp_ret": 0.03,
            "seg_days": 99.0,
            "weak_streak": 0,
        },
    )


def test_ai_step_manual_mid_round_toggle_starts_elapsed_at_ai_start(monkeypatch):
    """AI를 중간에 켜면 판단 경과 봉은 decision_idx가 아니라 AI 시작 시점부터 센다."""
    service = TimingService()
    state = _state(service)
    state.cursor = 251  # 사람이 이미 11봉 진행한 뒤 AI 토글
    _patch_weak_quant(monkeypatch)
    resp = asyncio.run(service.ai_step("ai-test-round"))
    assert state.ai_start_idx == 251
    assert state.cursor == 252
    # 기존처럼 decision_idx 기준이면 elapsed=12라 즉시 PASS되던 상황
    assert resp.ai_action == "WAIT"
    assert resp.status == "playing"
    assert len(resp.new_bars) == 1


def test_ai_step_auto_first_call_ignores_clock_drift_before_toggle(monkeypatch):
    """자동 모드에서 AI 토글 전 흘러간 시계는 판단 창을 소진하지 않는다."""
    service = TimingService()
    state = _state(service)
    now = time.monotonic()
    state.mode = "auto"
    state.is_manual = False
    state.speed_ms = 1000
    state.created_at = now - 50.0  # decision_idx=240에서 50봉 흘러 allowed=290
    state.cursor = 240
    _patch_weak_quant(monkeypatch)
    resp = asyncio.run(service.ai_step("ai-test-round", now=now))
    assert state.cursor == 290
    assert state.ai_start_idx == 289
    assert resp.ai_action == "WAIT"
    assert resp.status == "playing"


def test_selected_ai_model_defaults_to_compound_and_can_override(monkeypatch):
    monkeypatch.delenv("TIMING_AI_MODEL", raising=False)
    assert ai_player.selected_ai_model() == "compound"
    for raw in ("legacy", "timing_lgbm", "lgbm", "LEGACY"):
        monkeypatch.setenv("TIMING_AI_MODEL", raw)
        assert ai_player.selected_ai_model() == "legacy"
    for raw in ("ratio5", "Ratio5", "ratio", "ratio5_lgbm"):
        monkeypatch.setenv("TIMING_AI_MODEL", raw)
        assert ai_player.selected_ai_model() == "ratio5"
    for raw in ("compound", "Compound", "", "unknown"):
        monkeypatch.setenv("TIMING_AI_MODEL", raw)
        assert ai_player.selected_ai_model() == "compound"


def test_ratio_policy_action_thresholds_and_holds():
    # 미보유: 5일 기대수익률 +0.20% 이상 AND 상승 확률 55% 이상만 매수, 그 외 즉시 패스
    assert ai_player.ratio_policy_action(0.20, 0.55, holding=False) == "BUY"
    assert ai_player.ratio_policy_action(0.50, 0.72, holding=False) == "BUY"
    assert ai_player.ratio_policy_action(0.19, 0.72, holding=False) == "PASS"
    assert ai_player.ratio_policy_action(0.50, 0.54, holding=False) == "PASS"
    assert ai_player.ratio_policy_action(0.10, 0.50, holding=False) == "PASS"
    assert ai_player.ratio_policy_action(-0.30, 0.40, holding=False) == "PASS"
    # 보유: 기대수익률 +0.10% 이하 OR 상승 확률 50% 이하이면 즉시 매도, 둘 다 초과해야 유지
    assert ai_player.ratio_policy_action(0.10, 0.70, holding=True) == "SELL"
    assert ai_player.ratio_policy_action(0.40, 0.50, holding=True) == "SELL"
    assert ai_player.ratio_policy_action(-0.30, 0.40, holding=True) == "SELL"
    assert ai_player.ratio_policy_action(0.11, 0.51, holding=True) == "WAIT"
    assert ai_player.ratio_policy_action(0.50, 0.65, holding=True) == "WAIT"


def test_ratio_detail_for_bars_returns_latest_prediction(monkeypatch):
    import numpy as np

    def fake_latest(values):
        return np.array([-1.0 if float(values[-1]) < 50.0 else 1.0])

    class FakeRegBooster:
        def predict(self, x):
            return x[:, 0]

    class FakeClfBooster:
        def predict(self, x):
            return np.where(x[:, 0] < 0, 0.42, 0.64)

    monkeypatch.setattr(ai_player, "_import_latest_ratio_features", lambda: fake_latest)
    bundle = ai_player.AiModelBundle(
        classifier=None,
        regressor=None,
        feature_columns=[],
        buy_prob_threshold=ai_player.RATIO_BUY_PROB_THRESHOLD,
        booster_clf=FakeClfBooster(),
        booster_reg=FakeRegBooster(),
        kind="ratio5",
        model_id="ratio5_lgbm",
    )
    bars = _bars(130)
    bars[129].close = 40.0
    detail = ai_player.ratio_detail_for_bars(bundle, bars, "ratio-detail-latest-weak")
    assert detail == {"pred_5d_pct": -1.0, "prob_up_5d": 0.42}
    bars[129].close = 100.0
    detail2 = ai_player.ratio_detail_for_bars(bundle, bars, "ratio-detail-latest-strong")
    assert detail2 == {"pred_5d_pct": 1.0, "prob_up_5d": 0.64}
    # 120봉 미만은 판단할 수 없어 503으로 실패해요
    with pytest.raises(AiModelUnavailableError):
        ai_player.ratio_detail_for_bars(bundle, bars[:119], "ratio-detail-short")


def test_ratio_detail_for_bars_uses_bundled_model():
    """배포에 포함된 ratio5_lgbm 네이티브 부스터(회귀+분류)가 로드되고 유한값을 내는지 확인."""
    ai_player.reset_cache_for_tests()
    try:
        bundle = ai_player.load_ratio_bundle()
        assert bundle.model_id == "ratio5_lgbm"
        assert len(bundle.feature_columns) == 20
        assert bundle.booster_clf is not None and bundle.booster_reg is not None
        bars = _bars(150)
        detail = ai_player.ratio_detail_for_bars(bundle, bars, "ratio-real-model-smoke")
        assert -50.0 <= detail["pred_5d_pct"] <= 100.0
        assert 0.0 <= detail["prob_up_5d"] <= 1.0
        assert set(detail) == {"pred_5d_pct", "prob_up_5d"}
    finally:
        ai_player.reset_cache_for_tests()


def test_load_ratio_bundle_unavailable_without_files(monkeypatch):
    ai_player.reset_cache_for_tests()
    monkeypatch.setenv("TIMING_RATIO_MODEL_DIR", "Z:/nonexistent/model_ratio")
    try:
        with pytest.raises(AiModelUnavailableError):
            ai_player.load_ratio_bundle()
    finally:
        ai_player.reset_cache_for_tests()


def _patch_ratio(monkeypatch, pred_5d_pct: float, prob_up_5d: float = 0.65):
    bundle = ai_player.AiModelBundle(
        classifier=None,
        regressor=None,
        feature_columns=[],
        buy_prob_threshold=ai_player.RATIO_BUY_PROB_THRESHOLD,
        kind="ratio5",
        model_id="ratio5_lgbm",
    )
    monkeypatch.setenv("TIMING_AI_MODEL", "ratio5")
    monkeypatch.setattr(ai_player, "load_ratio_bundle", lambda: bundle)
    monkeypatch.setattr(
        ai_player,
        "ratio_detail_for_bars",
        lambda bundle, bars, key: {"pred_5d_pct": pred_5d_pct, "prob_up_5d": prob_up_5d},
    )
    return bundle


def test_ai_step_ratio5_buys_and_exposes_model_forecast(monkeypatch):
    service = TimingService()
    _state(service)
    _patch_ratio(monkeypatch, 0.42, 0.64)
    monkeypatch.setattr(
        ai_player,
        "ensure_available",
        lambda: (_ for _ in ()).throw(AssertionError("ratio5는 레거시 모델을 로드하면 안 돼요")),
    )
    # ratio5 경로는 기존 LLM 감사/RL 게이트를 거치지 않아요.
    monkeypatch.setenv("TIMING_LLM_GATE", "1")
    monkeypatch.setenv("TIMING_AI_POLICY", "rl")
    monkeypatch.setattr(
        ai_player,
        "load_rl_policy",
        lambda: (_ for _ in ()).throw(AssertionError("ratio5는 RL 정책을 쓰면 안 돼요")),
    )
    resp = asyncio.run(service.ai_step("ai-test-round"))
    assert resp.ai_action == "BUY"
    assert resp.status == "long"
    assert resp.ai_model == "ratio5_lgbm"
    assert resp.ai_expected_ret_5d_pct == 0.42
    assert resp.ai_prob_up_5d == 0.64
    assert resp.ai_prob_profit_20d is None
    assert resp.ai_expected_ret_20d_net is None


def test_ai_step_ratio5_passes_below_buy_threshold(monkeypatch):
    service = TimingService()
    state = _state(service)
    _patch_ratio(monkeypatch, 0.19, 0.70)
    resp = asyncio.run(service.ai_step("ai-test-round"))
    assert resp.ai_action == "PASS"
    assert resp.status == "revealed"
    assert resp.ai_model == "ratio5_lgbm"
    assert resp.ai_expected_ret_5d_pct == 0.19
    assert resp.ai_prob_up_5d == 0.70
    assert state.ai_start_idx == 240
    assert state.result is not None and state.result.action == "PASS"


def test_ai_step_ratio5_passes_below_buy_prob_threshold(monkeypatch):
    service = TimingService()
    state = _state(service)
    _patch_ratio(monkeypatch, 0.45, 0.54)
    resp = asyncio.run(service.ai_step("ai-test-round"))
    assert resp.ai_action == "PASS"
    assert resp.status == "revealed"
    assert resp.ai_expected_ret_5d_pct == 0.45
    assert resp.ai_prob_up_5d == 0.54
    assert state.result is not None and state.result.action == "PASS"


def test_ai_step_ratio5_sells_at_sell_threshold(monkeypatch):
    service = TimingService()
    state = _state(service)
    state.status = "long"
    state.entry_idx = 240
    state.entry_price = state.bars[241].close
    _patch_ratio(monkeypatch, 0.10, 0.65)
    resp = asyncio.run(service.ai_step("ai-test-round"))
    assert resp.ai_action == "SELL"
    assert resp.status == "revealed"
    assert resp.ai_model == "ratio5_lgbm"
    assert resp.ai_expected_ret_5d_pct == 0.10
    assert resp.ai_prob_up_5d == 0.65


def test_ai_step_ratio5_sells_at_sell_prob_threshold(monkeypatch):
    service = TimingService()
    state = _state(service)
    state.status = "long"
    state.entry_idx = 240
    state.entry_price = state.bars[241].close
    _patch_ratio(monkeypatch, 0.45, 0.50)
    resp = asyncio.run(service.ai_step("ai-test-round"))
    assert resp.ai_action == "SELL"
    assert resp.status == "revealed"
    assert resp.ai_expected_ret_5d_pct == 0.45
    assert resp.ai_prob_up_5d == 0.50


def test_compound_policy_action_entry_stop_and_trailing():
    # 미보유: 기대 복리 >= +0.65% AND 트레일링 순승률 >= 44.5% 만 매수, 그 외 즉시 패스
    assert ai_player.compound_policy_action(0.65, 0.445, holding=False) == "BUY"
    assert ai_player.compound_policy_action(1.50, 0.52, holding=False) == "BUY"
    assert ai_player.compound_policy_action(0.64, 0.60, holding=False) == "PASS"
    assert ai_player.compound_policy_action(2.00, 0.444, holding=False) == "PASS"
    # 보유: 익절 상한 없이 손절(-10%) 또는 고점 대비 트레일링(-15%)일 때만 매도
    assert ai_player.compound_policy_action(-5.0, 0.20, holding=True, pnl_pct=40.0, drawdown_from_peak_pct=-5.0) == "WAIT"
    assert ai_player.compound_policy_action(2.0, 0.60, holding=True, pnl_pct=-10.0, drawdown_from_peak_pct=-10.0) == "SELL"
    assert ai_player.compound_policy_action(2.0, 0.60, holding=True, pnl_pct=15.0, drawdown_from_peak_pct=-15.0) == "SELL"
    assert ai_player.compound_policy_action(2.0, 0.60, holding=True, pnl_pct=-9.9, drawdown_from_peak_pct=-14.9) == "WAIT"


def test_compound_detail_for_bars_uses_bundled_model():
    """배포에 포함된 compound_lgbm 48피처 부스터(회귀+분류)가 로드되고 유한값을 내는지 확인."""
    ai_player.reset_cache_for_tests()
    try:
        bundle = ai_player.load_compound_bundle()
        assert bundle.model_id == "compound_lgbm"
        assert len(bundle.feature_columns) == 48
        assert bundle.booster_clf is not None and bundle.booster_reg is not None
        bars = _bars(260)
        detail = ai_player.compound_detail_for_bars(bundle, bars, "compound-real-model-smoke")
        assert -100.0 <= detail["pred_log_ret_pct"] <= 100.0
        assert 0.0 <= detail["prob_win"] <= 1.0
        assert set(detail) == {"pred_log_ret_pct", "prob_win"}
    finally:
        ai_player.reset_cache_for_tests()


def _patch_compound(monkeypatch, pred_log_ret_pct: float, prob_win: float):
    bundle = ai_player.AiModelBundle(
        classifier=None,
        regressor=None,
        feature_columns=[],
        buy_prob_threshold=ai_player.COMPOUND_BUY_PROB_THRESHOLD,
        kind="compound",
        model_id="compound_lgbm",
        buy_log_ret_threshold=ai_player.COMPOUND_BUY_LOG_RET_THRESHOLD,
        stop_loss_pct=ai_player.COMPOUND_STOP_LOSS_PCT,
        trail_stop_pct=ai_player.COMPOUND_TRAIL_STOP_PCT,
    )
    monkeypatch.delenv("TIMING_AI_MODEL", raising=False)
    monkeypatch.setattr(ai_player, "load_compound_bundle", lambda: bundle)
    monkeypatch.setattr(
        ai_player,
        "compound_detail_for_bars",
        lambda bundle, bars, key: {"pred_log_ret_pct": pred_log_ret_pct, "prob_win": prob_win},
    )
    return bundle


def test_ai_step_compound_buys_and_tracks_peak_trailing_stop(monkeypatch):
    service = TimingService()
    state = _state(service)
    _patch_compound(monkeypatch, 1.25, 0.51)

    # 1) 진입: cursor 241에서 매수
    resp = asyncio.run(service.ai_step("ai-test-round"))
    assert resp.ai_action == "BUY"
    assert resp.status == "long"
    assert resp.ai_model == "compound_lgbm"
    assert resp.ai_expected_log_ret_pct == 1.25
    assert resp.ai_prob_win_compound == 0.51
    assert resp.ai_prob_up_5d is None

    # 2) +40% 급등(+25% 초과해도 익절 상한 없이 유지!)
    entry_p = float(state.entry_price)
    state.bars[242].close = round(entry_p * 1.40, 2)
    resp2 = asyncio.run(service.ai_step("ai-test-round"))
    assert resp2.ai_action == "WAIT"
    assert resp2.status == "long"

    # 3) 고점(1.40x) 대비 -16% 하락 → 진입가 대비 여전히 +17.6% 이익이지만 트레일링 스탑 발동으로 매도!
    state.bars[243].close = round(state.bars[242].close * 0.84, 2)
    resp3 = asyncio.run(service.ai_step("ai-test-round"))
    assert resp3.ai_action == "SELL"
    assert resp3.status == "revealed"
    assert resp3.ai_model == "compound_lgbm"


def test_ai_step_compound_passes_when_below_threshold(monkeypatch):
    service = TimingService()
    state = _state(service)
    _patch_compound(monkeypatch, 0.40, 0.48)
    resp = asyncio.run(service.ai_step("ai-test-round"))
    assert resp.ai_action == "PASS"
    assert resp.status == "revealed"
    assert resp.ai_model == "compound_lgbm"
    assert state.result is not None and state.result.action == "PASS"
