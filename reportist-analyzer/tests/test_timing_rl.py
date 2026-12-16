"""강화학습 환경/RL 추론 테스트 (torch 없이 numpy/합성 데이터로 검증)."""
import sys
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts" / "timing_model"))

from features import FEATURE_COLUMNS  # noqa: E402
from rl_env import (  # noqa: E402
    ACTION_BUY,
    ACTION_PASS,
    ACTION_SELL,
    RoundEnv,
    Series,
)


def _series(n=600, bad_at=None):
    closes = np.linspace(100.0, 200.0, n)
    if bad_at is not None:
        closes[bad_at] = closes[bad_at - 1] * 50  # +4,900% 이상치
    return Series(
        symbol="TEST",
        dates=(np.datetime64("2020-01-01") + np.arange(n)).astype("datetime64[D]"),
        closes=closes,
        features=np.zeros((n, len(FEATURE_COLUMNS)), dtype=np.float32),
        prob=np.full(n, 0.6),
        exp_ret=np.full(n, 0.03),
        bad=np.zeros(n, dtype=bool) if bad_at is None else (np.arange(n) == bad_at),
    )


def _series_dim(dim, n=600):
    closes = np.linspace(100.0, 200.0, n)
    return Series(
        symbol="TEST31",
        dates=(np.datetime64("2020-01-01") + np.arange(n)).astype("datetime64[D]"),
        closes=closes,
        features=np.zeros((n, dim), dtype=np.float32),
        prob=np.full(n, 0.6),
        exp_ret=np.full(n, 0.03),
        bad=np.zeros(n, dtype=bool),
    )


def test_env_accepts_old31_feature_dim():
    # 회귀 방지: FEATURE_COLUMNS가 43개로 늘어난 뒤에도 31개 시리즈로
    # RoundEnv 를 만들고 teacher 평가(표준화 31개)를 할 수 있어야 한다.
    env = RoundEnv([_series_dim(31)], {}, np.random.default_rng(0))
    obs, _ = env.reset()
    assert obs.shape[0] == 31 + 4
    env.set_standardizer(np.zeros(31), np.ones(31))


def test_env_buy_sell_roundtrip_with_slippage():
    env = RoundEnv([_series()], {}, np.random.default_rng(0))
    obs, _ = env.reset()
    assert obs.shape[0] == len(FEATURE_COLUMNS) + 4
    env.t = 300  # 결정 구간 강제 이동(테스트 편의)
    _, reward, done, info = env.step(ACTION_BUY)
    assert env.holding
    assert reward < 0  # 진입 슬리피지 + 시간 벌점
    env.t = 310
    _, reward2, done2, info2 = env.step(ACTION_SELL)
    assert done2 and info2.get("sold")
    assert info2["episode_return"] > 0  # 우상향 시리즈라 매도 시 플러스


def test_env_pass_ends_episode_with_alpha_penalty():
    env = RoundEnv([_series()], {}, np.random.default_rng(0))
    env.reset()
    _, reward, done, info = env.step(ACTION_PASS)
    assert done and info.get("passed")
    assert info["episode_return"] == 0.0
    # SPY 데이터가 없으면 성장률 1.0으로 보아 알파 보너스 0, 시간 벌점만 남는다
    assert reward < 0


def test_anomaly_bars_excluded_from_episodes():
    env = RoundEnv([_series(bad_at=400)], {}, np.random.default_rng(3))
    for _ in range(30):
        env.reset()
        assert not env.series.bad[env.start : env.start + 120].any()


def test_action_masks():
    env = RoundEnv([_series()], {}, np.random.default_rng(0))
    env.reset()
    assert env.action_mask().tolist() == [True, True, False, True]
    env.holding = True
    assert env.action_mask().tolist() == [False, True, True, False]


def test_rl_forward_mask_prefers_pass_bias(monkeypatch):
    sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
    from app.domains.timing import ai_player
    from app.domains.timing.models import TimingBar

    weights = {
        "fc1_w": np.zeros((4, len(FEATURE_COLUMNS) + 4), dtype=np.float32),
        "fc1_b": np.zeros(4, dtype=np.float32),
        "fc2_w": np.zeros((4, 4), dtype=np.float32),
        "fc2_b": np.zeros(4, dtype=np.float32),
        "pi_w": np.zeros((4, 4), dtype=np.float32),
        "pi_b": np.array([0.0, 0.0, 5.0, 1.0], dtype=np.float32),  # SELL 편향이나 무포지션에선 마스킹
        "v_w": np.zeros((1, 4), dtype=np.float32),
        "v_b": np.zeros(1, dtype=np.float32),
        "obs_mean": np.zeros(len(FEATURE_COLUMNS), dtype=np.float64),
        "obs_std": np.ones(len(FEATURE_COLUMNS), dtype=np.float64),
    }
    bundle = ai_player.AiModelBundle(
        classifier=None, regressor=None, feature_columns=FEATURE_COLUMNS,
        buy_prob_threshold=0.4755, kind="rl", rl_weights=weights,
    )
    bars = [
        TimingBar(time=1700000000 + i * 86400, label="2024-01-01", open=100.0, high=100.0, low=100.0, close=100.0, volume=1000)
        for i in range(300)
    ]
    ai_player.reset_cache_for_tests()
    action, buy_prob = ai_player.rl_action_for_bars(
        bundle, bars, holding=False, entry_price=0.0, held_bars=0, elapsed_bars=0, cache_key="t"
    )
    assert action == "PASS"
    assert buy_prob < 0.5
