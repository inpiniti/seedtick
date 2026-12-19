from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import numpy as np
import pytest

from persistent_lab.projects.timing_drill import TimingDrillAdapter
from persistent_lab.types import ProposalError


def _fast_model_adapter(data_dir: Path, **overrides: Any) -> TimingDrillAdapter:
    kwargs: dict[str, Any] = {
        "mode": "model",
        "data_dir": data_dir,
        "max_train_rows": 400,
        "max_val_rows": 180,
        "max_holdout_rows": 160,
        "max_estimators": 700,
        "n_jobs": 1,
        "walk_forward_folds": 2,
    }
    kwargs.update(overrides)
    return TimingDrillAdapter(**kwargs)


def test_walk_forward_config_roundtrip_and_constructor_validation(
    synthetic_timing_dir: Path,
) -> None:
    adapter = _fast_model_adapter(
        synthetic_timing_dir, min_delta=0.25, walk_forward_folds=4
    )
    config = adapter.to_config()
    assert config["walk_forward_folds"] == 4
    assert config["min_delta"] == 0.25
    assert TimingDrillAdapter(**config).to_config() == config
    assert _fast_model_adapter(synthetic_timing_dir, min_delta=0).to_config()["min_delta"] == 0.0
    assert _fast_model_adapter(synthetic_timing_dir).to_config()["min_delta"] is None

    for bad_folds in (True, False, 1, 0, -2, 2.0, 3.5, "2", None):
        with pytest.raises(ValueError):
            TimingDrillAdapter(
                mode="model",
                data_dir=synthetic_timing_dir,
                walk_forward_folds=bad_folds,
            )
    for bad_delta in (True, False, -0.1, float("nan"), float("inf"), "0.1"):
        with pytest.raises(ValueError):
            TimingDrillAdapter(
                mode="model",
                data_dir=synthetic_timing_dir,
                min_delta=bad_delta,
            )


def test_model_guidance_describes_feature_code_and_walk_forward(
    synthetic_timing_dir: Path,
) -> None:
    adapter = _fast_model_adapter(synthetic_timing_dir)
    text = adapter.proposal_guidance()
    assert '"feature_code": {"새_피처명": "수식 문자열"}' in text
    assert "최대 8개" in text
    assert "expanding walk-forward 2개 fold OOF" in text
    assert "잠금 홀드아웃" in text
    assert "홀드아웃 수치를 튜닝에 쓰지 말라" in text
    assert "shift/diff 기간은 0 이상" in text


def test_model_validation_accepts_normalizes_and_chains_feature_code(
    synthetic_timing_dir: Path,
) -> None:
    adapter = _fast_model_adapter(synthetic_timing_dir)
    baseline = adapter.validate_proposal(adapter.baseline_proposal())
    assert "feature_code" not in baseline

    proposal = {
        "label": "label_profit_20d",
        "features": ["mom_spread_smooth", "ret_20d"],
        "top_quantile": 0.2,
        "params": {"n_estimators": 12},
        "feature_code": {
            " mom_spread ": "  ret_20d - ret_5d ",
            "mom_spread_smooth": "mom_spread.rolling(5).mean()",
        },
    }
    normalized = adapter.validate_proposal(proposal)
    assert normalized["features"] == ["mom_spread_smooth", "ret_20d"]
    assert normalized["feature_code"] == {
        "mom_spread": "ret_20d - ret_5d",
        "mom_spread_smooth": "mom_spread.rolling(5).mean()",
    }
    assert normalized["params"]["n_estimators"] == 12
    assert normalized["params"]["seed"] == 42

    only_derived = adapter.validate_proposal(
        {"features": ["spread"], "feature_code": {"spread": "ret_20d - ret_5d"}}
    )
    assert only_derived["feature_code"] == {"spread": "ret_20d - ret_5d"}


@pytest.mark.parametrize(
    "proposal",
    [
        {"features": ["derived"]},
        {"features": ["derived"], "feature_code": ["ret_20d"]},
        {"features": ["derived"], "feature_code": {"derived": 1}},
        {"features": ["derived"], "feature_code": {"1bad": "ret_20d"}},
        {"features": ["derived"], "feature_code": {"_hidden": "ret_20d"}},
        {"features": ["derived"], "feature_code": {"ret_20d": "ret_5d"}},
        {"features": ["derived"], "feature_code": {"date": "ret_5d"}},
        {"features": ["derived"], "feature_code": {"label_profit_20d": "ret_5d"}},
        {"features": ["derived"], "feature_code": {"fut_ret_20d_net": "ret_5d"}},
        {"features": ["derived"], "feature_code": {"x": "ret_20d", " x ": "ret_5d"}},
        {
            "features": ["derived"],
            "feature_code": {f"f{i}": "ret_20d" for i in range(9)},
        },
        {"features": ["derived"], "feature_code": {"derived": ""}},
        {"features": ["derived"], "feature_code": {"derived": "ret_20d.shift(-1)"}},
        {"features": ["derived"], "feature_code": {"derived": "__import__('os')"}},
        {
            "features": ["derived"],
            "feature_code": {"derived": "ret_20d + fut_ret_20d_net"},
        },
        {
            "features": ["derived"],
            "feature_code": {"derived": "ret_20d"},
            "extra": 1,
        },
    ],
)
def test_model_validation_rejects_invalid_feature_code(
    synthetic_timing_dir: Path, proposal: dict[str, Any]
) -> None:
    adapter = _fast_model_adapter(synthetic_timing_dir)
    with pytest.raises(ProposalError):
        adapter.validate_proposal(proposal)


def test_model_evaluate_feature_code_and_walk_forward_metrics(
    synthetic_timing_dir: Path, tmp_path: Path
) -> None:
    adapter = _fast_model_adapter(synthetic_timing_dir)
    feature_code = {
        "mom_spread": "ret_20d - ret_5d",
        "mom_spread_smooth": "mom_spread.rolling(5).mean()",
    }
    proposal = {
        "label": "label_profit_20d",
        "features": ["mom_spread_smooth", "ret_20d", "rsi14"],
        "top_quantile": 0.2,
        "params": {"n_estimators": 10, "num_leaves": 7, "learning_rate": 0.1},
        "feature_code": feature_code,
    }
    work = tmp_path / "model_v2"
    result = adapter.evaluate(proposal, work)
    metrics = result.metrics

    assert metrics["mode"] == "model"
    assert metrics["features_n"] == 3
    assert metrics["train_rows_used"] <= 400
    assert 0 < metrics["val_rows_used"] <= 180
    assert 0 < metrics["holdout_rows_used"] <= 160
    assert metrics["val_n"] == metrics["val_rows_used"]
    assert metrics["holdout_n"] == metrics["holdout_rows_used"]
    assert metrics["walk_forward_folds"] == 2
    assert metrics["walk_forward_folds_completed"] == 2

    split_keys = {
        "n",
        "base_rate",
        "auc",
        "brier",
        "top_quantile",
        "top_threshold",
        "n_selected",
        "top_mean_net_pct",
        "top_median_net_pct",
        "top_win_rate",
        "top_mean_excess_pct",
        "top_median_excess_pct",
        "top_excess_win_rate",
    }
    for key in split_keys:
        assert f"val_{key}" in metrics
        assert f"holdout_{key}" in metrics
        assert f"walk_forward_{key}" in metrics
        assert metrics[f"walk_forward_{key}"] == metrics[f"val_{key}"]
    for fold_idx in (0, 1):
        for key in ("n", "auc", "brier", "top_mean_excess_pct", "top_excess_win_rate"):
            assert f"walk_forward_fold_{fold_idx}_{key}" in metrics
        assert metrics[f"walk_forward_fold_{fold_idx}_n"] > 0
        assert np.isfinite(metrics[f"walk_forward_fold_{fold_idx}_auc"])
        assert np.isfinite(metrics[f"walk_forward_fold_{fold_idx}_brier"])
    assert np.isfinite(metrics["val_top_mean_excess_pct"])
    assert np.isfinite(metrics["holdout_top_mean_excess_pct"])

    metadata = json.loads((work / "metadata.json").read_text(encoding="utf-8"))
    assert metadata["feature_columns"] == proposal["features"]
    assert metadata["feature_code"] == feature_code
    walk_forward = metadata["walk_forward"]
    assert walk_forward["method"] == "expanding_oof"
    assert walk_forward["folds"] == 2
    assert walk_forward["folds_completed"] == 2
    assert walk_forward["n"] == metrics["val_n"]
    assert walk_forward["auc"] == metrics["val_auc"]
    assert walk_forward["brier"] == metrics["val_brier"]
    assert walk_forward["top_mean_excess_pct"] == metrics["val_top_mean_excess_pct"]
    assert walk_forward["top_excess_win_rate"] == metrics["val_top_excess_win_rate"]
    fold_results = walk_forward["fold_results"]
    assert len(fold_results) == 2
    first, second = fold_results
    assert first["fold"] == 0
    assert second["fold"] == 1
    assert first["train_before"] == adapter.cutoff
    assert second["train_before"] == second["val_start"]
    assert first["val_end"] < second["val_start"]
    assert 0 < first["train_rows_used"] <= 400
    assert 0 < second["train_rows_used"] <= 400
    assert second["train_rows_used"] >= first["train_rows_used"]
    assert first["n"] == metrics["walk_forward_fold_0_n"]
    assert second["n"] == metrics["walk_forward_fold_1_n"]
    assert first["metrics"]["auc"] == metrics["walk_forward_fold_0_auc"]
    assert second["metrics"]["auc"] == metrics["walk_forward_fold_1_auc"]

    assert set(result.artifacts) == {"model", "metadata", "metrics", "summary"}
    assert (work / "model.txt").read_text(encoding="utf-8").strip()
    assert "walk-forward OOF" in result.summary
    assert "folds=2/2" in result.summary
    assert "홀드아웃" in result.summary
    assert (work / "summary.txt").read_text(encoding="utf-8").strip() == result.summary


def test_model_evaluate_without_feature_code_omits_metadata_key(
    synthetic_timing_dir: Path, tmp_path: Path
) -> None:
    adapter = _fast_model_adapter(synthetic_timing_dir, walk_forward_folds=3)
    proposal = {
        "label": "label_profit_5d",
        "features": ["ret_20d", "rsi14"],
        "top_quantile": 0.15,
        "params": {"n_estimators": 10, "num_leaves": 7},
    }
    work = tmp_path / "model_no_code"
    result = adapter.evaluate(proposal, work)
    assert result.metrics["horizon_days"] == 5
    assert result.metrics["walk_forward_folds"] == 3
    assert result.metrics["walk_forward_folds_completed"] == 3
    metadata = json.loads((work / "metadata.json").read_text(encoding="utf-8"))
    assert "feature_code" not in metadata
    assert len(metadata["walk_forward"]["fold_results"]) == 3

    bad_proposal = {
        "features": ["mom_spread_smooth"],
        "feature_code": {"mom_spread": "ret_20d - ret_5d"},
    }
    with pytest.raises(ProposalError):
        adapter.validate_proposal({"features": ["mom_spread"], **bad_proposal})
