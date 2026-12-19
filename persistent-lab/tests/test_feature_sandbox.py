from __future__ import annotations

import numpy as np
import pandas as pd
import pytest

from persistent_lab.feature_sandbox import (
    MAX_EXPRESSION_LENGTH,
    MAX_FEATURE_CODE_ITEMS,
    apply_feature_code,
    compute_feature_code,
    validate_feature_code,
)
from persistent_lab.types import EvaluationError, ProposalError

BASE = ["a", "b", "c"]


def _frame() -> pd.DataFrame:
    return pd.DataFrame(
        {
            "a": [1.0, 2.0, 3.0, 4.0],
            "b": [10.0, 20.0, 30.0, 40.0],
            "c": [0.0, 1.0, 0.0, -1.0],
            "keep": [7, 8, 9, 10],
        }
    )


def test_validate_and_apply_chained_features() -> None:
    code = {
        "sum_ab": "a + b",
        "sum_ab_lag": "sum_ab.shift(1)",
        "sum_ab_roll": "sum_ab_lag.rolling(2).mean()",
    }
    normalized = validate_feature_code(code, base_features=BASE)
    assert normalized == code

    frame = _frame()
    out = apply_feature_code(frame, code, base_features=BASE)
    assert list(out.columns)[: len(frame.columns)] == list(frame.columns)
    assert out is not frame
    assert frame.columns.tolist() == ["a", "b", "c", "keep"]
    assert out["sum_ab"].tolist() == [11.0, 22.0, 33.0, 44.0]
    assert np.isnan(out.loc[0, "sum_ab_lag"])
    assert out.loc[1:, "sum_ab_lag"].tolist() == [11.0, 22.0, 33.0]
    assert np.isnan(out.loc[0, "sum_ab_roll"])
    assert np.isnan(out.loc[1, "sum_ab_roll"])
    assert out.loc[2, "sum_ab_roll"] == pytest.approx(16.5)
    assert out.loc[3, "sum_ab_roll"] == pytest.approx(27.5)


def test_apply_numpy_and_scalar_features() -> None:
    code = {
        "positive_a": "np.where(a > 0, a, 0.0)",
        "ones": "1.0",
        "gap": "a - b",
        "safe_abs": "abs(gap)",
        "ratio": "a / (b + 1.0)",
        "smooth": "ratio.ewm(span=2).mean()",
    }
    out = apply_feature_code(_frame(), code, base_features=BASE)
    assert out["positive_a"].tolist() == [1.0, 2.0, 3.0, 4.0]
    assert out["ones"].tolist() == [1.0, 1.0, 1.0, 1.0]
    assert out["gap"].tolist() == [-9.0, -18.0, -27.0, -36.0]
    assert out["safe_abs"].tolist() == [9.0, 18.0, 27.0, 36.0]
    assert np.isfinite(out["smooth"]).all()


def test_inf_results_become_nan() -> None:
    code = {"exploded": "a / (b - b)"}
    out = apply_feature_code(_frame(), code, base_features=BASE)
    assert out["exploded"].isna().all()


def test_empty_feature_code_is_allowed() -> None:
    assert validate_feature_code(None, base_features=BASE) == {}
    assert validate_feature_code({}, base_features=BASE) == {}
    frame = _frame()
    out = apply_feature_code(frame, {}, base_features=BASE)
    assert out.equals(frame)
    assert out is not frame


def test_compute_feature_code_alias() -> None:
    assert compute_feature_code is apply_feature_code


def test_validate_rejects_bad_container_and_names() -> None:
    with pytest.raises(ProposalError):
        validate_feature_code(["a"], base_features=BASE)
    with pytest.raises(ProposalError):
        validate_feature_code({}, base_features=[])
    with pytest.raises(ProposalError):
        validate_feature_code(
            {f"f{i}": "a" for i in range(MAX_FEATURE_CODE_ITEMS + 1)},
            base_features=BASE,
        )
    invalid_names = [
        "",
        "1bad",
        "_hidden",
        "a",
        "date",
        "np",
        "abs",
        "a b",
    ]
    for name in invalid_names:
        with pytest.raises(ProposalError):
            validate_feature_code({name: "a + 1"}, base_features=BASE, reserved_names=["date"])
    with pytest.raises(ProposalError):
        validate_feature_code({1: "a + 1"}, base_features=BASE)  # type: ignore[dict-item]
    with pytest.raises(ProposalError):
        validate_feature_code({"d": 1}, base_features=BASE)  # type: ignore[dict-item]


@pytest.mark.parametrize(
    "expression",
    [
        "",
        "   ",
        "a +",
        "lambda x: x",
        "'literal'",
        "a.__class__",
        "__import__('os')",
        "open('x')",
        "a.eval('x')",
        "a.values",
        "np.load('x')",
        "a[0]",
        "unknown + 1",
        "a.shift(-1)",
        "a.shift(1.5)",
        "a.shift(b)",
        "a.diff(-1)",
        "a.diff(0.5)",
        "a.pct_change(0)",
        "a.pct_change(-1)",
        "a.pct_change(1.5)",
        "a.rolling(0)",
        "a.rolling(-2)",
        "a.rolling(b)",
        "a.expanding(-1)",
        "a.fillna(value=0, inplace=True)",
        "a.clip(**{})",
        "a + " * 40 + "a",
        "a ** 11",
        "a ** -11",
        "a + " * (MAX_EXPRESSION_LENGTH // 4 + 2) + "a",
    ],
)
def test_validate_rejects_unsafe_or_leaky_expressions(expression: str) -> None:
    with pytest.raises(ProposalError):
        validate_feature_code({"derived": expression}, base_features=BASE)


def test_validate_allows_safe_period_forms() -> None:
    code = {
        "lag0": "a.shift(0)",
        "lag1": "a.shift(periods=1)",
        "diff1": "a.diff()",
        "pct1": "a.pct_change()",
        "pct2": "a.pct_change(periods=2)",
        "roll": "a.rolling(window=3).mean()",
        "expand": "a.expanding(min_periods=1).mean()",
        "ewm": "a.ewm(span=3, adjust=False).mean()",
    }
    normalized = validate_feature_code(code, base_features=BASE)
    assert normalized == code
    assert validate_feature_code({"power": "a ** 2"}, base_features=BASE) == {
        "power": "a ** 2"
    }


def test_validate_rejects_forward_reference_and_duplicate_after_strip() -> None:
    with pytest.raises(ProposalError):
        validate_feature_code({"first": "second + 1", "second": "a + 1"}, base_features=BASE)
    with pytest.raises(ProposalError):
        validate_feature_code({"first": "a + 1", " first ": "a + 2"}, base_features=BASE)


def test_apply_rejects_missing_base_and_collisions() -> None:
    with pytest.raises(EvaluationError):
        apply_feature_code("not-a-frame", {"d": "a + 1"}, base_features=BASE)  # type: ignore[arg-type]
    with pytest.raises(EvaluationError):
        apply_feature_code(_frame(), {"d": "missing + 1"}, base_features=[*BASE, "missing"])
    with pytest.raises(EvaluationError):
        apply_feature_code(_frame(), {"keep": "a + 1"}, base_features=BASE)
    with pytest.raises(EvaluationError):
        apply_feature_code(_frame(), {"d": "a.mean"}, base_features=BASE)
