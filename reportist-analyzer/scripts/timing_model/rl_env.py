"""강화학습 환경: 게임과 동일한 규칙의 빠른 가상 시뮬레이터.

- 에피소드 = 게임 라운드 1개(판단 구간 120봉). 매수 +0.5% / 매도 -0.5% 슬리피지 동일 적용.
- 보상: 단계마다 Δlog(자본) - 시간 벌점(λ). 종료 시 SPY 대비 알파 보너스(β * (log자본 - logSPY)).
  패스만 반복하면 0% 수익이지만 10년 챌린지 기준선(+209%) 대비 마이너스 알파라 최적 정책이 아니다.
- 데이터 이상치: 일간 수익률 절대값 100% 초과 봉은 불량으로 표시하고,
  그런 봉을 포함하는 에피소드는 만들지 않는다 (+9,800% 같은 Yahoo 오류 봉 오염 방지).
- 행동: 0=BUY, 1=WAIT/HOLD, 2=SELL, 3=PASS. 무포지션 {0,1,3}, 보유 중 {1,2} 마스킹.
"""
from __future__ import annotations

import sys
from dataclasses import dataclass
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))

from features import FEATURE_COLUMNS, build_features  # noqa: E402

EPISODE_BARS = 120
CONTEXT_BARS = 240
SLIPPAGE = 0.005
TIME_PENALTY = 0.0002
ALPHA_BONUS_COEF = 2.0
BAD_RET_THRESHOLD = 1.0  # |일간 수익률| > 100%면 데이터 오류로 본다

ACTION_BUY = 0
ACTION_WAIT = 1
ACTION_SELL = 2
ACTION_PASS = 3
N_ACTIONS = 4

EXTRA_DIM = 4  # 보유여부, 진입대비 로그수익률, 보유봉/60, 경과봉/120
OBS_DIM = len(FEATURE_COLUMNS) + EXTRA_DIM


@dataclass
class Series:
    symbol: str
    dates: np.ndarray  # datetime64[D]
    closes: np.ndarray  # adj close
    features: np.ndarray  # (n, len(FEATURE_COLUMNS)) float32, 표준화 전 원본
    prob: np.ndarray  # 지도학습 확률(20일 플러스)
    exp_ret: np.ndarray  # 지도학습 기대 순수익률
    bad: np.ndarray  # 데이터 이상 봉 마스크


def teacher_action(prob: float, exp_ret: float, holding: bool, pnl_pct: float | None, held_bars: int, elapsed: int, buy_threshold: float) -> int:
    """현재 규칙 정책을 행동 인덱스로 변환 (BC 라벨/평가 베이스라인 공용)."""
    if holding:
        from app.domains.timing.ai_player import policy_action

        verdict = policy_action(prob, exp_ret, holding=True, pnl_pct=pnl_pct, held_bars=held_bars, buy_prob_threshold=buy_threshold)
        return ACTION_SELL if verdict == "SELL" else ACTION_WAIT
    if prob >= buy_threshold:
        return ACTION_BUY
    if elapsed >= 5:
        return ACTION_PASS
    return ACTION_WAIT


def build_obs(raw_features_row, mean, std, holding: bool, entry_price: float, current_price: float, held: int, elapsed: int) -> np.ndarray:
    """피처 행 + 포지션 상태 → 정책망 입력 벡터 (학습/서버 추론 공용 규격)."""
    raw = np.asarray(raw_features_row, dtype=np.float64)
    raw = np.where(np.isnan(raw), 0.0, raw)
    norm = np.clip((raw - mean) / std, -8.0, 8.0)
    unreal = float(np.log(current_price / entry_price)) if holding and entry_price > 0 else 0.0
    extra = np.array([1.0 if holding else 0.0, unreal, held / 60.0, elapsed / EPISODE_BARS], dtype=np.float64)
    return np.concatenate([norm, extra]).astype(np.float32)


class RoundEnv:
    """단일 에피소드 환경. 벡터화 없이 스텝 단위로 굴리는 학습/평가 공용 구현."""

    def __init__(self, series_list: list[Series], spy_close_by_date: dict, rng: np.random.Generator, train_end: str | None = None, eval_start: str | None = None):
        self.series_list = series_list
        self.spy = spy_close_by_date
        self.rng = rng
        self.train_end = np.datetime64(train_end) if train_end else None
        self.eval_start = np.datetime64(eval_start) if eval_start else None
        # 기본 표준화 차원은 시리즈 실제 피처 차원을 따른다. reset()이 _obs()를
        # 호출하므로, FEATURE_COLUMNS(43)와 다른 시리즈(예: OLD31 31개)로도
        # 먼저 만들 수 있어야 한다(teacher 평가는 정책망 없이 관측만 쓴다).
        raw_dim = len(FEATURE_COLUMNS)
        if series_list and getattr(series_list[0], "features", None) is not None and series_list[0].features.ndim == 2:
            raw_dim = int(series_list[0].features.shape[1])
        self.mean = np.zeros(raw_dim, dtype=np.float64)
        self.std = np.ones(raw_dim, dtype=np.float64)
        self.reset()

    def set_standardizer(self, mean: np.ndarray, std: np.ndarray) -> None:
        mean = np.asarray(mean, dtype=np.float64)
        std = np.asarray(std, dtype=np.float64)
        if mean.shape != self.mean.shape or std.shape != self.std.shape:
            raise ValueError(
                f"standardizer shape mismatch: mean={mean.shape} std={std.shape} expected={self.mean.shape} "
                "(시리즈 피처 차원과 표준화 차원을 맞춘다)"
            )
        self.mean = mean
        self.std = np.where(std == 0, 1.0, std)

    def _valid_range(self, s: Series) -> tuple[int, int]:
        lo = CONTEXT_BARS
        hi = len(s.closes) - EPISODE_BARS - 1
        if self.train_end is not None:
            idx = int(np.searchsorted(s.dates, self.train_end, side="right")) - EPISODE_BARS - 1
            hi = min(hi, idx)
        if self.eval_start is not None:
            lo = max(lo, int(np.searchsorted(s.dates, self.eval_start)))
        return lo, hi

    def _pick_episode(self) -> tuple[Series, int]:
        for _ in range(200):
            s = self.series_list[int(self.rng.integers(0, len(self.series_list)))]
            lo, hi = self._valid_range(s)
            if hi <= lo:
                continue
            start = int(self.rng.integers(lo, hi))
            if s.bad[start : start + EPISODE_BARS].any():
                continue
            return s, start
        raise RuntimeError("유효한 에피소드를 찾지 못했습니다")

    def _obs(self) -> np.ndarray:
        return build_obs(
            self.series.features[self.t],
            self.mean,
            self.std,
            self.holding,
            self.entry_price,
            float(self.close[self.t]),
            self.held,
            self.elapsed,
        )

    def action_mask(self, obs_holding: bool | None = None) -> np.ndarray:
        holding = self.holding if obs_holding is None else obs_holding
        mask = np.zeros(N_ACTIONS, dtype=bool)
        if holding:
            mask[[ACTION_WAIT, ACTION_SELL]] = True
        else:
            mask[[ACTION_BUY, ACTION_WAIT, ACTION_PASS]] = True
        return mask

    def reset(self) -> tuple[np.ndarray, dict]:
        self.series, self.start = self._pick_episode()
        self.close = self.series.closes
        self.t = self.start
        self.elapsed = 0
        self.holding = False
        self.entry_price = 0.0
        self.units = 0.0
        self.cash = 1.0
        self.equity = 1.0
        self.held = 0
        self.done = False
        return self._obs(), {"symbol": self.series.symbol, "start": int(self.start)}

    def _liquidation_equity(self, price: float) -> float:
        if not self.holding:
            return self.cash
        return self.units * price * (1.0 - SLIPPAGE)

    def _spy_growth(self, start_idx: int, end_idx: int) -> float:
        d0 = str(self.series.dates[start_idx])[:10]
        d1 = str(self.series.dates[end_idx])[:10]
        p0, p1 = self.spy.get(d0), self.spy.get(d1)
        if not p0 or not p1 or p0 <= 0:
            return 1.0
        return float(p1 / p0)

    def step(self, action: int) -> tuple[np.ndarray, float, bool, dict]:
        s = self.series
        t = self.t
        price = float(s.closes[t])
        prev_equity = self.equity
        info: dict = {}

        if action == ACTION_BUY and not self.holding:
            self.entry_price = price * (1.0 + SLIPPAGE)
            self.units = self.cash / self.entry_price
            self.cash = 0.0
            self.holding = True
            self.held = 0
            info["bought"] = True
        elif action == ACTION_SELL and self.holding:
            self.cash = self.units * price * (1.0 - SLIPPAGE)
            self.units = 0.0
            self.holding = False
            info["sold"] = True
        elif action == ACTION_PASS and not self.holding:
            info["passed"] = True

        # 행동 직후 청산가치 기준 자본으로 보상 계산 (슬리피지 비용이 여기서 반영됨)
        self.equity = self._liquidation_equity(price)
        reward = float(np.log(max(self.equity, 1e-12) / max(prev_equity, 1e-12))) - TIME_PENALTY

        is_pass = bool(info.get("passed"))
        is_sell = bool(info.get("sold"))
        self.elapsed += 1
        if self.holding:
            self.held += 1
        window_done = self.elapsed >= EPISODE_BARS

        done = is_pass or is_sell or window_done
        if window_done and self.holding and not is_sell:
            self.cash = self.units * price * (1.0 - SLIPPAGE)
            self.units = 0.0
            self.holding = False
            self.equity = self.cash
            reward = float(np.log(max(self.equity, 1e-12) / max(prev_equity, 1e-12))) - TIME_PENALTY
            info["force_sold"] = True

        if done:
            spy_growth = self._spy_growth(self.start, min(t, len(s.dates) - 1))
            alpha = float(np.log(max(self.equity, 1e-12)) - np.log(max(spy_growth, 1e-12)))
            reward += ALPHA_BONUS_COEF * alpha
            info["episode_return"] = float(self.equity - 1.0)
            info["alpha_log"] = alpha
            info["steps"] = self.elapsed
            self.done = True

        if not done:
            self.t += 1

        return self._obs(), float(reward), bool(done), info


def prepare_series(raw_frames: dict, booster_clf, booster_reg, feature_columns: list[str]) -> list[Series]:
    """종목별 일봉에서 피처+지도학습 확률 배열을 만든다. 이상 봉은 bad로 표시."""
    out: list[Series] = []
    for symbol, frame in raw_frames.items():
        feat = build_features(frame)
        if feat.empty or len(feat) < CONTEXT_BARS + EPISODE_BARS:
            continue
        closes = feat["close"].to_numpy(dtype=float)
        daily = np.zeros(len(closes))
        daily[1:] = closes[1:] / closes[:-1] - 1.0
        bad = np.abs(daily) > BAD_RET_THRESHOLD
        x = feat[feature_columns].to_numpy(dtype=float)
        prob = booster_clf.predict(x)
        exp_ret = booster_reg.predict(x)
        out.append(
            Series(
                symbol=str(symbol),
                dates=feat["date"].to_numpy(dtype="datetime64[D]"),
                closes=closes,
                features=x.astype(np.float32),
                prob=np.asarray(prob, dtype=np.float64),
                exp_ret=np.asarray(exp_ret, dtype=np.float64),
                bad=bad,
            )
        )
    return out
