from __future__ import annotations

import math

import pytest

from persistent_lab.projects.sequence_model import (
    SequenceOutcomeModel,
    decode_return_token,
    encode_return_token,
)


def test_return_tokens_round_to_tenth_percent_and_bound_extremes() -> None:
    assert encode_return_token(0.0504) == "R|50"
    assert decode_return_token("R|50") == pytest.approx(0.05)
    assert encode_return_token(1.5) == "R|1001"
    assert encode_return_token(-1.5) == "R|-1001"
    with pytest.raises(ValueError, match="tail"):
        decode_return_token("R|1001")


def test_next_pair_distribution_uses_history_and_live_prefix() -> None:
    model = SequenceOutcomeModel(order=3, smoothing=0.1)
    history = [(2, 0.02), (5, -0.01)]
    for _ in range(8):
        model.add_observation(
            history,
            elapsed_days=2,
            unrealized_return=0.01,
            final_days=4,
            final_return=0.06,
        )
    model.add_observation(
        history,
        elapsed_days=2,
        unrealized_return=0.01,
        final_days=3,
        final_return=-0.02,
    )

    prediction = model.predict(
        history,
        elapsed_days=2,
        unrealized_return=0.01,
    )

    assert prediction["best"]["holding_days"] == 4
    assert prediction["best"]["expected_net_return_pct"] > 0
    assert sum(pair["probability"] for pair in prediction["distribution"]) == pytest.approx(1.0)
    assert all(pair["holding_days"] >= 2 for pair in prediction["distribution"])
    assert prediction["best"]["expected_log_growth_per_day"] == pytest.approx(
        math.log1p(0.06) / 4
    )


def test_zero_elapsed_days_is_a_valid_live_prefix() -> None:
    model = SequenceOutcomeModel()
    model.add_observation(
        [],
        elapsed_days=0,
        unrealized_return=0.0,
        final_days=1,
        final_return=0.01,
    )

    prediction = model.predict([], elapsed_days=0, unrealized_return=0.0)

    assert prediction["best"]["holding_days"] == 1


def test_recommends_highest_conditional_log_growth_per_day_not_weighted_by_probability() -> None:
    model = SequenceOutcomeModel(order=1, smoothing=0.1)
    for _ in range(9):
        model.add_observation(
            [],
            elapsed_days=0,
            unrealized_return=0.0,
            final_days=1,
            final_return=0.11,
        )
    model.add_observation(
        [],
        elapsed_days=0,
        unrealized_return=0.0,
        final_days=2,
        final_return=1.0,
    )

    prediction = model.predict([], elapsed_days=0, unrealized_return=0.0)

    assert prediction["best"]["holding_days"] == 2
    utility_by_duration = {}
    for days in (1, 2):
        matching = [pair for pair in prediction["distribution"] if pair["holding_days"] == days]
        probability = sum(pair["probability"] for pair in matching)
        utility_by_duration[days] = sum(
            pair["probability"] * math.log1p(pair["net_return_pct"] / 100)
            for pair in matching
        ) / probability / days
    assert utility_by_duration[2] > utility_by_duration[1]
    assert prediction["best"]["expected_log_growth_per_day"] == pytest.approx(utility_by_duration[2])


@pytest.mark.parametrize(
    ("net_return", "token", "range_key", "bound"),
    [
        (-1.5, "R|-1001", "lt", -100.0),
        (1.5, "R|1001", "gt", 100.0),
    ],
)
def test_tail_returns_remain_ranges_instead_of_fabricated_point_values(
    net_return: float,
    token: str,
    range_key: str,
    bound: float,
) -> None:
    model = SequenceOutcomeModel()
    model.add_observation(
        [],
        elapsed_days=0,
        unrealized_return=0.0,
        final_days=1,
        final_return=net_return,
    )

    prediction = model.predict([], elapsed_days=0, unrealized_return=0.0)
    pair = prediction["distribution"][0]

    assert pair["return_token"] == token
    assert pair["net_return_pct"] is None
    assert pair["return_range_pct"] == {range_key: bound}
    assert prediction["best"]["expected_net_return_pct"] is None


def test_model_accepts_long_variable_history_and_roundtrips_counts() -> None:
    model = SequenceOutcomeModel(order=4)
    long_history = [(1 + index % 60, (index % 7 - 3) / 100) for index in range(99_999)]
    model.add_observation(
        long_history,
        elapsed_days=1,
        unrealized_return=0.0,
        final_days=1,
        final_return=0.01,
    )
    restored = SequenceOutcomeModel.from_dict(model.to_dict())

    prediction = restored.predict(
        long_history,
        elapsed_days=1,
        unrealized_return=0.0,
    )

    assert prediction["best"]["holding_days"] == 1
    assert prediction["best"]["expected_net_return_pct"] == pytest.approx(1.0)


def test_older_history_contributes_through_streamed_summary_context() -> None:
    model = SequenceOutcomeModel(order=4, smoothing=0.1)
    positive_history = [(4, 0.08)] * 12 + [(3, 0.0)]
    negative_history = [(4, -0.08)] * 12 + [(3, 0.0)]
    for _ in range(8):
        model.add_observation(
            positive_history,
            elapsed_days=1,
            unrealized_return=0.01,
            final_days=6,
            final_return=0.12,
        )
        model.add_observation(
            negative_history,
            elapsed_days=1,
            unrealized_return=0.01,
            final_days=2,
            final_return=-0.04,
        )

    positive = model.predict(positive_history, elapsed_days=1, unrealized_return=0.01)
    negative = model.predict(negative_history, elapsed_days=1, unrealized_return=0.01)

    positive_pair_probabilities = {
        (pair["holding_days"], pair["return_token"]): pair["probability"]
        for pair in positive["distribution"]
    }
    negative_pair_probabilities = {
        (pair["holding_days"], pair["return_token"]): pair["probability"]
        for pair in negative["distribution"]
    }
    assert positive_pair_probabilities[(6, "R|120")] > negative_pair_probabilities[(6, "R|120")]
    assert negative_pair_probabilities[(2, "R|-40")] > positive_pair_probabilities[(2, "R|-40")]


def test_prediction_rejects_invalid_live_prefix() -> None:
    model = SequenceOutcomeModel()
    model.add_observation([], elapsed_days=1, unrealized_return=0.0, final_days=2, final_return=0.01)

    with pytest.raises(ValueError, match="elapsed_days"):
        model.predict([], elapsed_days=-1, unrealized_return=0.0)


def test_total_loss_return_bin_has_finite_expected_log_utility() -> None:
    model = SequenceOutcomeModel()
    model.add_observation(
        [],
        elapsed_days=1,
        unrealized_return=-0.99,
        final_days=2,
        final_return=-1.0,
    )

    prediction = model.predict([], elapsed_days=1, unrealized_return=-0.99)

    assert prediction["best"]["expected_net_return_pct"] == -100.0
    assert math.isfinite(prediction["best"]["expected_log_growth_per_day"])
