"""Sparse autoregressive model for completed and live trade-outcome tokens."""

from __future__ import annotations

import math
from collections import Counter, deque
from collections.abc import Iterable, Mapping, Sequence
from typing import Any

MIN_RETURN_TICK = -1000
MAX_RETURN_TICK = 1000
LOWER_TAIL_TOKEN = "R|-1001"
UPPER_TAIL_TOKEN = "R|1001"
MIN_DURATION = 1
MAX_DURATION = 60
MAX_ORDER = 16


def encode_return_token(net_return: float) -> str:
    if not math.isfinite(net_return):
        raise ValueError("net_return는 유한한 값이어야 합니다")
    scaled = net_return * 1000.0
    tick = math.floor(scaled + 0.5) if scaled >= 0 else math.ceil(scaled - 0.5)
    if tick < MIN_RETURN_TICK:
        return LOWER_TAIL_TOKEN
    if tick > MAX_RETURN_TICK:
        return UPPER_TAIL_TOKEN
    return f"R|{tick}"


def decode_return_token(token: str) -> float:
    if token == LOWER_TAIL_TOKEN:
        raise ValueError("tail 수익률 토큰은 정확한 단일 수익률을 나타내지 않습니다")
    if token == UPPER_TAIL_TOKEN:
        raise ValueError("tail 수익률 토큰은 정확한 단일 수익률을 나타내지 않습니다")
    prefix, separator, raw_tick = token.partition("|")
    if prefix != "R" or not separator:
        raise ValueError(f"잘못된 수익률 토큰입니다: {token!r}")
    try:
        tick = int(raw_tick)
    except ValueError as exc:
        raise ValueError(f"잘못된 수익률 토큰입니다: {token!r}") from exc
    if not MIN_RETURN_TICK <= tick <= MAX_RETURN_TICK:
        raise ValueError(f"수익률 토큰 범위 초과: {token!r}")
    return tick / 1000.0


def _validate_duration(value: int, name: str) -> int:
    if isinstance(value, bool) or not isinstance(value, int):
        raise ValueError(f"{name}는 정수여야 합니다")
    if not MIN_DURATION <= value <= MAX_DURATION:
        raise ValueError(f"{name}는 {MIN_DURATION}..{MAX_DURATION} 범위여야 합니다")
    return value


def _validate_elapsed_days(value: int) -> int:
    if isinstance(value, bool) or not isinstance(value, int):
        raise ValueError("elapsed_days는 정수여야 합니다")
    if not 0 <= value <= MAX_DURATION:
        raise ValueError(f"elapsed_days는 0..{MAX_DURATION} 범위여야 합니다")
    return value


def _return_range_pct(token: str) -> dict[str, float] | None:
    if token == LOWER_TAIL_TOKEN:
        return {"lt": -100.0}
    if token == UPPER_TAIL_TOKEN:
        return {"gt": 100.0}
    return None


def _return_for_utility(token: str) -> float:
    if token == LOWER_TAIL_TOKEN:
        return -0.999999
    if token == UPPER_TAIL_TOKEN:
        return 1.0
    return decode_return_token(token)


def _live_token(elapsed_days: int, unrealized_return: float) -> str:
    return f"L|{elapsed_days}|{encode_return_token(unrealized_return)}"


def _history_context(history: Iterable[tuple[int, float]], order: int) -> list[str]:
    tokens: deque[str] = deque(maxlen=max(0, order - 2))
    count = 0
    duration_sum = 0
    return_sum = 0.0
    wins = 0
    for days, net_return in history:
        duration = _validate_duration(days, "history holding_days")
        outcome = float(net_return)
        if not math.isfinite(outcome):
            raise ValueError("history net_return는 유한한 값이어야 합니다")
        tokens.append(f"P|{duration}|{encode_return_token(outcome)}")
        count += 1
        duration_sum += duration
        return_sum += outcome
        wins += int(outcome > 0)
    if count:
        mean_duration = min(MAX_DURATION, max(MIN_DURATION, round(duration_sum / count / 2) * 2))
        mean_return = encode_return_token(return_sum / count)
        win_decile = min(10, round(wins / count * 10))
        count_bucket = min(16, int(math.log2(count)))
        summary = f"S|{count_bucket}|{mean_duration}|{mean_return}|{win_decile}"
    else:
        summary = "S|0|0|R|0|0"
    return [summary, *tokens]


def _normalize(counts: Mapping[str, int]) -> dict[str, float]:
    total = sum(counts.values())
    if total <= 0:
        return {}
    return {token: count / total for token, count in counts.items()}


class SequenceOutcomeModel:
    """Interpolated n-gram model with streaming updates and sparse pair outputs."""

    def __init__(self, order: int = 4, smoothing: float = 0.5) -> None:
        if isinstance(order, bool) or not isinstance(order, int) or not 1 <= order <= MAX_ORDER:
            raise ValueError(f"order는 1..{MAX_ORDER} 범위의 정수여야 합니다")
        if isinstance(smoothing, bool) or not isinstance(smoothing, (int, float)):
            raise ValueError("smoothing는 양수여야 합니다")
        if not math.isfinite(float(smoothing)) or smoothing <= 0:
            raise ValueError("smoothing는 양수여야 합니다")
        self.order = order
        self.smoothing = float(smoothing)
        self._duration_counts: dict[tuple[str, ...], Counter[str]] = {}
        self._return_counts: dict[tuple[str, ...], Counter[str]] = {}

    def add_observation(
        self,
        history: Iterable[tuple[int, float]],
        *,
        elapsed_days: int,
        unrealized_return: float,
        final_days: int,
        final_return: float,
    ) -> None:
        elapsed = _validate_elapsed_days(elapsed_days)
        duration = _validate_duration(final_days, "final_days")
        if elapsed > duration:
            raise ValueError("elapsed_days는 final_days보다 클 수 없습니다")
        if not math.isfinite(unrealized_return) or not math.isfinite(final_return):
            raise ValueError("수익률은 유한한 값이어야 합니다")

        context = [*_history_context(history, self.order), _live_token(elapsed, unrealized_return)]
        duration_token = f"D|{duration}"
        return_token = encode_return_token(final_return)
        self._return_counts.setdefault((), Counter())[return_token] += 1
        for size in range(min(self.order, len(context)) + 1):
            suffix = tuple(context[-size:]) if size else ()
            self._duration_counts.setdefault(suffix, Counter())[duration_token] += 1
            self._return_counts.setdefault((*suffix, duration_token), Counter())[return_token] += 1

    def _distribution(
        self,
        counts_by_context: Mapping[tuple[str, ...], Counter[str]],
        context: Sequence[str],
        *,
        max_context_size: int | None = None,
    ) -> dict[str, float]:
        prior = _normalize(counts_by_context.get((), {}))
        if not prior:
            return {}
        context_limit = self.order if max_context_size is None else max_context_size
        for size in range(1, min(context_limit, len(context)) + 1):
            counts = counts_by_context.get(tuple(context[-size:]))
            if not counts:
                continue
            total = sum(counts.values())
            tokens = set(prior) | set(counts)
            prior = {
                token: (
                    counts.get(token, 0) + self.smoothing * prior.get(token, 0.0)
                )
                / (total + self.smoothing)
                for token in tokens
            }
        return prior

    def predict(
        self,
        history: Iterable[tuple[int, float]],
        *,
        elapsed_days: int,
        unrealized_return: float,
        max_holding_days: int = MAX_DURATION,
    ) -> dict[str, Any]:
        elapsed = _validate_elapsed_days(elapsed_days)
        max_days = _validate_duration(max_holding_days, "max_holding_days")
        if not math.isfinite(unrealized_return):
            raise ValueError("unrealized_return는 유한한 값이어야 합니다")
        context = [*_history_context(history, self.order), _live_token(elapsed, unrealized_return)]
        raw_durations = self._distribution(self._duration_counts, context)
        durations = {
            int(token.partition("|")[2]): probability
            for token, probability in raw_durations.items()
            if token.startswith("D|")
            and elapsed <= int(token.partition("|")[2]) <= max_days
        }
        duration_total = sum(durations.values())
        if duration_total <= 0:
            raise ValueError("예측할 수 있는 보유 기간 분포가 없습니다")
        durations = {days: probability / duration_total for days, probability in durations.items()}

        distribution: list[dict[str, Any]] = []
        duration_utilities: dict[int, float] = {}
        conditional_duration_utilities: dict[int, float] = {}
        for days, duration_probability in sorted(durations.items()):
            conditional = self._distribution(
                self._return_counts,
                [*context, f"D|{days}"],
                max_context_size=self.order + 1,
            )
            total = sum(conditional.values())
            if total <= 0:
                continue
            conditional = {token: probability / total for token, probability in conditional.items()}
            expected_log_growth = 0.0
            for token, return_probability in conditional.items():
                return_range = _return_range_pct(token)
                net_return = None if return_range is not None else decode_return_token(token)
                probability = duration_probability * return_probability
                distribution.append({
                    "holding_days": days,
                    "return_token": token,
                    "net_return_pct": (
                        round(net_return * 100.0, 1) if net_return is not None else None
                    ),
                    "return_range_pct": return_range,
                    "probability": probability,
                })
                expected_log_growth += return_probability * math.log1p(
                    max(_return_for_utility(token), -0.999999)
                )
            conditional_utility = expected_log_growth / days
            conditional_duration_utilities[days] = conditional_utility
            duration_utilities[days] = conditional_utility

        probability_total = sum(pair["probability"] for pair in distribution)
        if probability_total <= 0:
            raise ValueError("예측 분포가 비어 있습니다")
        for pair in distribution:
            pair["probability"] /= probability_total
        best_days = max(duration_utilities, key=duration_utilities.get)
        best_returns = [
            pair
            for pair in distribution
            if pair["holding_days"] == best_days
        ]
        best_probability = sum(pair["probability"] for pair in best_returns)
        has_tail_return = any(pair["return_range_pct"] is not None for pair in best_returns)
        best_expected_return = (
            None
            if has_tail_return
            else sum(
                pair["probability"] * pair["net_return_pct"] for pair in best_returns
            ) / best_probability
        )
        return {
            "best": {
                "holding_days": best_days,
                "expected_net_return_pct": (
                    round(best_expected_return, 1) if best_expected_return is not None else None
                ),
                "expected_log_growth_per_day": conditional_duration_utilities[best_days],
                "selection_utility": duration_utilities[best_days],
                "has_tail_return": has_tail_return,
            },
            "distribution": distribution,
        }

    def log_probability(
        self,
        history: Iterable[tuple[int, float]],
        *,
        elapsed_days: int,
        unrealized_return: float,
        final_days: int,
        final_return: float,
    ) -> float:
        prediction = self.predict(
            history,
            elapsed_days=elapsed_days,
            unrealized_return=unrealized_return,
        )
        duration = _validate_duration(final_days, "final_days")
        duration_probability = sum(
            pair["probability"]
            for pair in prediction["distribution"]
            if pair["holding_days"] == duration
        )
        pair_probability = sum(
            pair["probability"]
            for pair in prediction["distribution"]
            if pair["holding_days"] == duration
            and pair["return_token"] == encode_return_token(final_return)
        )
        if pair_probability <= 0 or duration_probability <= 0:
            return math.log(1e-12)
        return math.log(pair_probability)

    def to_dict(self) -> dict[str, Any]:
        def encode_counts(
            counts_by_context: Mapping[tuple[str, ...], Counter[str]],
        ) -> list[dict[str, Any]]:
            return [
                {"context": list(context), "counts": dict(counts)}
                for context, counts in sorted(counts_by_context.items())
            ]

        return {
            "format_version": 1,
            "order": self.order,
            "smoothing": self.smoothing,
            "duration_counts": encode_counts(self._duration_counts),
            "return_counts": encode_counts(self._return_counts),
        }

    @classmethod
    def from_dict(cls, raw: Mapping[str, Any]) -> SequenceOutcomeModel:
        if raw.get("format_version") != 1:
            raise ValueError("지원하지 않는 시퀀스 모델 형식입니다")
        model = cls(order=raw.get("order"), smoothing=raw.get("smoothing"))
        for field, destination in (
            ("duration_counts", model._duration_counts),
            ("return_counts", model._return_counts),
        ):
            rows = raw.get(field)
            if not isinstance(rows, list):
                raise ValueError(f"{field} 형식이 올바르지 않습니다")
            for row in rows:
                if not isinstance(row, Mapping):
                    raise ValueError(f"{field} 항목 형식이 올바르지 않습니다")
                context = row.get("context")
                counts = row.get("counts")
                if not isinstance(context, list) or not all(isinstance(item, str) for item in context):
                    raise ValueError(f"{field} context 형식이 올바르지 않습니다")
                if not isinstance(counts, Mapping):
                    raise ValueError(f"{field} counts 형식이 올바르지 않습니다")
                parsed_counts: Counter[str] = Counter()
                for token, count in counts.items():
                    if not isinstance(token, str) or isinstance(count, bool) or not isinstance(count, int) or count < 1:
                        raise ValueError(f"{field} count 형식이 올바르지 않습니다")
                    parsed_counts[token] = count
                destination[tuple(context)] = parsed_counts
        return model
