from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import numpy as np
import pytest

from persistent_lab.projects.timing_drill import (
    BASELINE_MODEL_FEATURES,
    BASELINE_POLICY_CONFIG,
    DEFAULT_MODEL_PARAMS,
    TimingDrillAdapter,
    resolve_timing_data_dir,
)
from persistent_lab.types import EvaluationError, ProposalError


def _policy_adapter(data_dir: Path, **overrides: Any) -> TimingDrillAdapter:
    kwargs: dict[str, Any] = {
        "mode": "policy",
        "data_dir": data_dir,
        "policy_seeds": 2,
        "late_seeds": 1,
    }
    kwargs.update(overrides)
    return TimingDrillAdapter(**kwargs)


def _model_adapter(data_dir: Path, **overrides: Any) -> TimingDrillAdapter:
    kwargs: dict[str, Any] = {
        "mode": "model",
        "data_dir": data_dir,
        "max_train_rows": 700,
        "max_val_rows": 300,
        "max_holdout_rows": 300,
        "max_estimators": 30,
        "n_jobs": 1,
    }
    kwargs.update(overrides)
    return TimingDrillAdapter(**kwargs)


def test_sequence_mode_trains_and_saves_live_outcome_model(
    synthetic_timing_dir: Path,
    tmp_path: Path,
) -> None:
    adapter = TimingDrillAdapter(
        mode="sequence",
        data_dir=synthetic_timing_dir,
        cutoff="2023-01-01",
        val_end="2025-01-01",
    )
    proposal = adapter.validate_proposal(adapter.baseline_proposal())

    result = adapter.evaluate(proposal, tmp_path)

    assert proposal == {"order": 4, "smoothing": 0.5}
    assert result.metrics["mode"] == "sequence"
    assert result.metrics["val_samples"] > 0
    assert result.metrics["holdout_samples"] > 0
    assert result.metrics["val_mean_log_probability"] < 0
    assert (tmp_path / "sequence_model.json").is_file()
    assert (tmp_path / "metrics.json").is_file()
    assert (tmp_path / "evaluation.json").is_file()
    assert set(result.artifacts) == {"model", "metrics", "evaluation", "summary"}


@pytest.mark.parametrize(
    "proposal",
    [
        {"order": 0, "smoothing": 0.5},
        {"order": 17, "smoothing": 0.5},
        {"order": True, "smoothing": 0.5},
        {"order": 4, "smoothing": 0.0},
        {"order": 4, "smoothing": float("inf")},
        {"order": 4, "smoothing": 0.5, "unexpected": True},
    ],
)
def test_sequence_mode_rejects_invalid_model_proposals(
    synthetic_timing_dir: Path,
    proposal: dict[str, Any],
) -> None:
    adapter = TimingDrillAdapter(mode="sequence", data_dir=synthetic_timing_dir)

    with pytest.raises(ProposalError):
        adapter.validate_proposal(proposal)


def test_policy_config_roundtrip_and_scoring_policy(
    synthetic_timing_dir: Path,
) -> None:
    adapter = _policy_adapter(synthetic_timing_dir, min_delta=0.2)
    config = adapter.to_config()
    assert config["mode"] == "policy"
    assert config["data_dir"] == str(synthetic_timing_dir.resolve())
    assert config["min_delta"] == 0.2
    assert TimingDrillAdapter(**config).to_config() == config
    assert adapter.scoring_policy().primary_metric == "alpha_win_rate"
    assert adapter.scoring_policy().min_delta == 0.2
    default_adapter = _policy_adapter(synthetic_timing_dir)
    assert default_adapter.scoring_policy().min_delta == 0.01
    assert {g.metric for g in default_adapter.scoring_policy().guardrails} == {
        "late_alpha_win_rate",
        "median_alpha_pct",
        "mean_trades",
    }


def test_policy_validation_accepts_baseline_and_partial(
    synthetic_timing_dir: Path,
) -> None:
    adapter = _policy_adapter(synthetic_timing_dir)
    baseline = adapter.validate_proposal(adapter.baseline_proposal())
    assert baseline["cache_model"] == "V5_OLD"
    assert baseline["policy"] == BASELINE_POLICY_CONFIG

    partial = adapter.validate_proposal(
        {
            "cache_model": " V5_V3RS ",
            "policy": {"q": 0.7, "sell_streak": 4.0, "trail_pct": 0.1},
        }
    )
    assert partial["cache_model"] == "V5_V3RS"
    assert partial["policy"] == {
        **BASELINE_POLICY_CONFIG,
        "q": 0.7,
        "sell_streak": 4,
        "trail_pct": 0.1,
    }
    assert isinstance(partial["policy"]["sell_streak"], int)


@pytest.mark.parametrize(
    "proposal",
    [
        {"cache_model": "NOPE", "policy": {}},
        {"cache_model": "", "policy": {}},
        {"cache_model": 1, "policy": {}},
        {"cache_model": "V5_OLD", "policy": {}, "extra": 1},
        {"cache_model": "V5_OLD", "policy": "bad"},
        {"cache_model": "V5_OLD", "policy": {"unknown": 1}},
        {"cache_model": "V5_OLD", "policy": {"q": 0.2}},
        {"cache_model": "V5_OLD", "policy": {"q": 0.99}},
        {"cache_model": "V5_OLD", "policy": {"sell_streak": True}},
        {"cache_model": "V5_OLD", "policy": {"sell_streak": 0}},
        {"cache_model": "V5_OLD", "policy": {"sell_streak": 13}},
        {"cache_model": "V5_OLD", "policy": {"sell_streak": 1.5}},
        {"cache_model": "V5_OLD", "policy": {"min_hold": -1}},
        {"cache_model": "V5_OLD", "policy": {"min_hold": 61}},
        {"cache_model": "V5_OLD", "policy": {"min_seg_days": 61}},
        {"cache_model": "V5_OLD", "policy": {"exp_min": -0.3}},
        {"cache_model": "V5_OLD", "policy": {"exp_min": 0.3}},
        {"cache_model": "V5_OLD", "policy": {"trail_pct": 0.01}},
        {"cache_model": "V5_OLD", "policy": {"trail_pct": True}},
        {"cache_model": "V5_OLD", "policy": {"sell_thr": 0.04}},
        {"cache_model": "V5_OLD", "policy": {"sell_thr": 0.96}},
        {"cache_model": "V5_OLD", "policy": {"exp_gate": "yes"}},
        {"cache_model": "V5_OLD", "policy": {"momentum_only": 1}},
    ],
)
def test_policy_validation_rejects_invalid(
    synthetic_timing_dir: Path, proposal: dict[str, Any]
) -> None:
    adapter = _policy_adapter(synthetic_timing_dir)
    with pytest.raises(ProposalError):
        adapter.validate_proposal(proposal)


def test_policy_validation_rejects_non_mapping(synthetic_timing_dir: Path) -> None:
    adapter = _policy_adapter(synthetic_timing_dir)
    with pytest.raises(ProposalError):
        adapter.validate_proposal("not-a-dict")  # type: ignore[arg-type]


def test_policy_guidance_contains_schema(synthetic_timing_dir: Path) -> None:
    adapter = _policy_adapter(synthetic_timing_dir)
    text = adapter.proposal_guidance()
    assert "V5_OLD" in text and "V5_V3RS" in text
    assert "alpha_win_rate" in text
    assert "sell_streak 1..12" in text
    assert "q 0.35..0.98" in text


def test_policy_evaluate_and_artifacts(synthetic_timing_dir: Path, tmp_path: Path) -> None:
    adapter = _policy_adapter(synthetic_timing_dir)
    work = tmp_path / "policy_eval"
    result = adapter.evaluate(adapter.baseline_proposal(), work)
    metrics = result.metrics
    required_keys = {
        "mode",
        "cache_model",
        "policy",
        "threshold",
        "cutoff",
        "eval_start",
        "seeds_n",
        "late_seeds_n",
        "alpha_win_rate",
        "mean_final_capital_x",
        "median_final_capital_x",
        "mean_alpha_pct",
        "median_alpha_pct",
        "mean_trades",
        "mean_trade_win_rate",
        "late_alpha_win_rate",
        "late_mean_final_capital_x",
        "late_median_final_capital_x",
        "late_mean_alpha_pct",
        "late_median_alpha_pct",
        "late_mean_trades",
        "late_mean_trade_win_rate",
    }
    assert required_keys <= set(metrics)
    assert metrics["mode"] == "policy"
    assert metrics["cache_model"] == "V5_OLD"
    assert metrics["seeds_n"] == 2
    assert metrics["late_seeds_n"] == 1
    assert np.isfinite(metrics["threshold"])
    assert 0.0 <= metrics["alpha_win_rate"] <= 1.0
    assert np.isfinite(metrics["late_alpha_win_rate"])
    scoring = adapter.scoring_policy()
    assert scoring.primary_metric in metrics
    for guardrail in scoring.guardrails:
        assert guardrail.metric in metrics
        assert np.isfinite(metrics[guardrail.metric])

    assert set(result.artifacts) == {"metrics", "evaluation", "summary"}
    for name in result.artifacts.values():
        assert (work / name).is_file()
    saved_metrics = json.loads((work / "metrics.json").read_text(encoding="utf-8"))
    assert saved_metrics == metrics
    evaluation = json.loads((work / "evaluation.json").read_text(encoding="utf-8"))
    assert len(evaluation["full"]["seed_results"]) == 2
    assert len(evaluation["late"]["seed_results"]) == 1
    assert "V5_OLD" in result.summary
    assert (work / "summary.txt").read_text(encoding="utf-8").strip() == result.summary


def test_policy_alternate_cache_model(synthetic_timing_dir: Path, tmp_path: Path) -> None:
    adapter = _policy_adapter(synthetic_timing_dir, policy_seeds=1, late_seeds=1)
    proposal = {
        "cache_model": "V5_V3RS",
        "policy": {**BASELINE_POLICY_CONFIG, "q": 0.5, "sell_streak": 2},
    }
    result = adapter.evaluate(proposal, tmp_path / "alt")
    assert result.metrics["cache_model"] == "V5_V3RS"
    assert result.metrics["policy"]["q"] == 0.5
    assert np.isfinite(result.metrics["alpha_win_rate"])


def test_model_validation_and_bounds(synthetic_timing_dir: Path) -> None:
    adapter = TimingDrillAdapter(mode="model", data_dir=synthetic_timing_dir)
    baseline = adapter.validate_proposal(adapter.baseline_proposal())
    assert baseline["label"] == "label_profit_20d"
    assert baseline["features"] == list(BASELINE_MODEL_FEATURES)
    assert len(baseline["features"]) == 42
    assert baseline["top_quantile"] == 0.20
    assert baseline["params"] == DEFAULT_MODEL_PARAMS
    assert adapter.scoring_policy().primary_metric == "val_top_mean_excess_pct"
    assert {g.metric for g in adapter.scoring_policy().guardrails} == {
        "val_auc",
        "val_brier",
        "holdout_top_mean_excess_pct",
        "holdout_top_excess_win_rate",
    }

    partial = adapter.validate_proposal(
        {
            "label": "label_profit_5d",
            "features": [" ret_20d ", "seg_cum_pct"],
            "top_quantile": 0.1,
            "params": {"n_estimators": 20, "num_leaves": 7, "seed": 7},
        }
    )
    assert partial["label"] == "label_profit_5d"
    assert partial["features"] == ["ret_20d", "seg_cum_pct"]
    assert partial["top_quantile"] == 0.1
    assert partial["params"]["n_estimators"] == 20
    assert partial["params"]["num_leaves"] == 7
    assert partial["params"]["seed"] == 7
    assert partial["params"]["learning_rate"] == DEFAULT_MODEL_PARAMS["learning_rate"]

    capped = TimingDrillAdapter(
        mode="model", data_dir=synthetic_timing_dir, max_estimators=50
    )
    assert capped.validate_proposal(
        {"features": ["ret_20d"], "params": {"n_estimators": 50}}
    )["params"]["n_estimators"] == 50


@pytest.mark.parametrize(
    "proposal",
    [
        {"features": ["ret_20d"], "label": "label_profit_10d"},
        {"features": ["ret_20d"], "extra": 1},
        {"features": []},
        {"features": "ret_20d"},
        {"features": [""]},
        {"features": [1]},
        {"features": ["ret_20d", "ret_20d"]},
        {"features": ["unknown_feature"]},
        {"features": ["date"]},
        {"features": ["fut_ret_20d_net"]},
        {"features": ["label_profit_20d"]},
        {"features": ["fut_ret_5d"]},
        {"features": ["label_profit_5d"]},
        {"features": ["ret_20d"], "top_quantile": 0.01},
        {"features": ["ret_20d"], "top_quantile": 0.31},
        {"features": ["ret_20d"], "top_quantile": True},
        {"features": ["ret_20d"], "params": "bad"},
        {"features": ["ret_20d"], "params": {"unknown": 1}},
        {"features": ["ret_20d"], "params": {"n_estimators": 9}},
        {"features": ["ret_20d"], "params": {"n_estimators": 601}},
        {"features": ["ret_20d"], "params": {"learning_rate": 0.001}},
        {"features": ["ret_20d"], "params": {"learning_rate": 0.3}},
        {"features": ["ret_20d"], "params": {"num_leaves": 2}},
        {"features": ["ret_20d"], "params": {"num_leaves": 256}},
        {"features": ["ret_20d"], "params": {"subsample": 0.2}},
        {"features": ["ret_20d"], "params": {"subsample": 1.1}},
        {"features": ["ret_20d"], "params": {"colsample_bytree": 0.2}},
        {"features": ["ret_20d"], "params": {"colsample_bytree": 1.1}},
        {"features": ["ret_20d"], "params": {"min_child_samples": 4}},
        {"features": ["ret_20d"], "params": {"min_child_samples": 501}},
        {"features": ["ret_20d"], "params": {"reg_lambda": -1}},
        {"features": ["ret_20d"], "params": {"reg_lambda": 51}},
        {"features": ["ret_20d"], "params": {"seed": -1}},
        {"features": ["ret_20d"], "params": {"seed": 1_000_001}},
        {"features": ["ret_20d"], "params": {"n_estimators": True}},
    ],
)
def test_model_validation_rejects_invalid(
    synthetic_timing_dir: Path, proposal: dict[str, Any]
) -> None:
    adapter = TimingDrillAdapter(mode="model", data_dir=synthetic_timing_dir)
    with pytest.raises(ProposalError):
        adapter.validate_proposal(proposal)


def test_model_validation_rejects_above_max_estimators(synthetic_timing_dir: Path) -> None:
    adapter = TimingDrillAdapter(
        mode="model", data_dir=synthetic_timing_dir, max_estimators=50
    )
    with pytest.raises(ProposalError):
        adapter.validate_proposal({"features": ["ret_20d"], "params": {"n_estimators": 51}})


def test_model_guidance_contains_schema(synthetic_timing_dir: Path) -> None:
    adapter = TimingDrillAdapter(
        mode="model", data_dir=synthetic_timing_dir, max_estimators=30
    )
    text = adapter.proposal_guidance()
    assert "label_profit_5d" in text
    assert "ret_20d" in text
    assert "seg_slope_accel" in text
    assert "n_estimators 10..30" in text
    assert "val_top_mean_excess_pct" in text


def test_model_evaluate_artifacts_and_metrics(
    synthetic_timing_dir: Path, tmp_path: Path
) -> None:
    adapter = _model_adapter(synthetic_timing_dir)
    proposal = {
        "label": "label_profit_20d",
        "features": list(BASELINE_MODEL_FEATURES),
        "top_quantile": 0.20,
        "params": {"n_estimators": 12, "num_leaves": 15, "learning_rate": 0.1},
    }
    work = tmp_path / "model_eval"
    result = adapter.evaluate(proposal, work)
    metrics = result.metrics
    assert metrics["mode"] == "model"
    assert metrics["label"] == "label_profit_20d"
    assert metrics["horizon_days"] == 20
    assert metrics["features_n"] == 42
    assert metrics["train_rows"] > 700
    assert metrics["train_rows_used"] == 700
    assert metrics["val_rows_used"] == 300
    assert metrics["holdout_rows_used"] == 300
    assert metrics["val_n"] == 300
    assert metrics["holdout_n"] == 300
    assert metrics["val_n_selected"] >= 1
    assert metrics["holdout_n_selected"] >= 1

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
    for prefix in ("val_", "holdout_"):
        for key in split_keys:
            assert f"{prefix}{key}" in metrics
    scoring = adapter.scoring_policy()
    assert scoring.primary_metric in metrics
    for guardrail in scoring.guardrails:
        assert guardrail.metric in metrics
        assert metrics[guardrail.metric] is not None
        assert np.isfinite(metrics[guardrail.metric])
    assert 0.0 <= metrics["val_auc"] <= 1.0
    assert 0.0 <= metrics["val_brier"] <= 1.0
    assert np.isfinite(metrics["val_top_mean_excess_pct"])

    assert set(result.artifacts) == {"model", "metadata", "metrics", "summary"}
    for name in result.artifacts.values():
        assert (work / name).is_file()
    model_text = (work / "model.txt").read_text(encoding="utf-8")
    assert model_text.strip()
    assert "tree" in model_text
    saved_metrics = json.loads((work / "metrics.json").read_text(encoding="utf-8"))
    assert saved_metrics == metrics
    metadata = json.loads((work / "metadata.json").read_text(encoding="utf-8"))
    assert metadata["project"] == "timing_drill"
    assert metadata["mode"] == "model"
    assert metadata["feature_columns"] == proposal["features"]
    assert metadata["split"] == {
        "train": "date < 2023-11-19",
        "val": "2023-11-19 <= date < 2025-06-01",
        "holdout": "date >= 2025-06-01",
    }
    assert metadata["rows"]["train_used"] == 700
    assert metadata["rows"]["val_used"] == 300
    assert metadata["rows"]["holdout_used"] == 300
    assert metadata["effective_params"]["subsample_freq"] == 1
    assert metadata["effective_params"]["n_estimators"] == 12
    assert metadata["effective_params"]["n_jobs"] == 1
    assert metadata["effective_params"]["random_state"] == 42
    assert metadata["scoring_policy"]["primary_metric"] == "val_top_mean_excess_pct"
    assert "label_profit_20d" in result.summary
    assert (work / "summary.txt").read_text(encoding="utf-8").strip() == result.summary

    work5 = tmp_path / "model_eval_5d"
    proposal5 = {
        "label": "label_profit_5d",
        "features": ["ret_20d", "rsi14", "rs_60d", "seg_cum_pct"],
        "top_quantile": 0.15,
        "params": {"n_estimators": 10, "num_leaves": 7},
    }
    result5 = adapter.evaluate(proposal5, work5)
    m5 = result5.metrics
    assert m5["horizon_days"] == 5
    assert m5["features_n"] == 4
    assert m5["val_n_selected"] >= 1
    assert np.isfinite(m5["val_top_mean_excess_pct"])
    assert np.isfinite(m5["holdout_top_mean_excess_pct"])


def test_resolve_timing_data_dir_precedence(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    explicit = tmp_path / "explicit"
    env_dir = tmp_path / "from_env"
    explicit.mkdir()
    env_dir.mkdir()
    assert resolve_timing_data_dir(explicit, env={"PERSISTENT_LAB_TIMING_DATA_DIR": str(env_dir)}) == (
        explicit.resolve()
    )
    assert resolve_timing_data_dir(None, env={"PERSISTENT_LAB_TIMING_DATA_DIR": str(env_dir)}) == (
        env_dir.resolve()
    )

    cwd = tmp_path / "cwd"
    fallback = cwd / "data" / "timing_model"
    fallback.mkdir(parents=True)
    monkeypatch.chdir(cwd)
    assert resolve_timing_data_dir(None, env={}) == fallback.resolve()
    repo_style = cwd / "reportist-analyzer" / "data" / "timing_model"
    repo_style.mkdir(parents=True)
    assert resolve_timing_data_dir(None, env={}) == fallback.resolve()
    empty_cwd = tmp_path / "empty"
    empty_cwd.mkdir()
    monkeypatch.chdir(empty_cwd)
    monkeypatch.setattr(
        "persistent_lab.projects.timing_drill.__file__",
        str(
            tmp_path
            / "fake_repo"
            / "src"
            / "persistent_lab"
            / "projects"
            / "timing_drill.py"
        ),
    )
    resolved = resolve_timing_data_dir(None, env={})
    assert resolved == (empty_cwd / "data" / "timing_model").resolve()


def test_constructor_and_missing_file_errors(tmp_path: Path) -> None:
    with pytest.raises(ValueError):
        TimingDrillAdapter(mode="bad")
    with pytest.raises(EvaluationError):
        TimingDrillAdapter(mode="policy", data_dir=tmp_path / "missing")
    missing_dir = tmp_path / "empty_dir"
    missing_dir.mkdir()
    adapter = TimingDrillAdapter(mode="policy", data_dir=missing_dir)
    with pytest.raises(EvaluationError):
        adapter.evaluate(adapter.baseline_proposal(), tmp_path / "work")

    with pytest.raises(ValueError):
        TimingDrillAdapter(mode="policy", data_dir=tmp_path, policy_seeds=0)
    with pytest.raises(ValueError):
        TimingDrillAdapter(mode="model", data_dir=tmp_path, cutoff="2025-06-01", val_end="2023-01-01")
    with pytest.raises(ValueError):
        TimingDrillAdapter(mode="model", data_dir=tmp_path, max_estimators=5)
    with pytest.raises(ValueError):
        TimingDrillAdapter(mode="policy", data_dir=tmp_path, max_train_rows=-1)
    with pytest.raises(ValueError):
        TimingDrillAdapter(mode="policy", data_dir=tmp_path, min_delta=-0.1)
