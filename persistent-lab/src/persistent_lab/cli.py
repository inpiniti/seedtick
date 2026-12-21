"""Persistent Lab 명령줄 인터페이스.

하위 명령:
- `init`: 새 실행(run)을 만들고 LLM 없이 기본 챔피언을 부트스트랩한다.
- `run`: 기존(또는 새) 실행에서 제안→평가→승격 루프를 진행한다.
- `step`: 실행을 1스텝(기본) 진행한다.
- `status`: 실행/챔피언/최근 실험 기록을 조회한다.
- `models`: 게이트웨이 `/v1/models`와 자동 선택 모델을 조회한다.
- `review`: 실행/챔피언/실험/기억/실패 분석을 7항목 쉬운 진단 리포트로 요약한다.
"""

from __future__ import annotations

import argparse
import json
import sqlite3
import sys
from collections.abc import Mapping, Sequence
from pathlib import Path
from typing import Any

from persistent_lab.config import LabConfig
from persistent_lab.failure_analysis import analyze_failures
from persistent_lab.gateway import GatewayClient, select_best_model
from persistent_lab.loop import PersistentLoop
from persistent_lab.master_prompt import build_easy_report
from persistent_lab.projects import PROJECT_NAMES, create_adapter
from persistent_lab.projects.sequence_model import SequenceOutcomeModel
from persistent_lab.store import StateStore
from persistent_lab.types import PersistentLabError, dumps_json

DEFAULT_PROJECT = "timing_drill"
DEFAULT_GOAL = "타이밍 전략/모델을 반복 개선해 S&P 500 대비 초과수익을 극대화한다"
DEFAULT_STATUS_LIMIT = 10
DEFAULT_LOOP_CONFIG: dict[str, Any] = {
    "target_metric": None,
    "target_value": None,
    "auto_resume": False,
    "max_consecutive_errors": 3,
    "retry_sleep_s": 1.0,
}


def _add_state_args(parser: argparse.ArgumentParser) -> None:
    parser.add_argument(
        "--state-dir",
        default=None,
        help="SQLite 상태 디렉터리 (기본: PERSISTENT_LAB_STATE_DIR 또는 .state)",
    )
    parser.add_argument("--json", action="store_true", help="결과를 JSON으로 출력")


def _add_gateway_args(parser: argparse.ArgumentParser) -> None:
    parser.add_argument(
        "--gateway-url",
        default=None,
        help="reportist-ai-gateway 주소 (기본: PERSISTENT_LAB_GATEWAY_URL/AI_GATEWAY_URL)",
    )
    parser.add_argument(
        "--model",
        default=None,
        help="게이트웨이 모델 고정. 빈 문자열이면 자동 선택(환경 변수 재정의)",
    )
    parser.add_argument("--timeout", type=float, default=None, help="게이트웨이 타임아웃(초)")
    parser.add_argument("--retries", type=int, default=None, help="게이트웨이 재시도 횟수")


def _add_adapter_args(parser: argparse.ArgumentParser, *, for_init: bool) -> None:
    parser.add_argument(
        "--project",
        default=DEFAULT_PROJECT if for_init else None,
        help=f"프로젝트 이름 (기본: {DEFAULT_PROJECT}; 지원: {', '.join(PROJECT_NAMES)})",
    )
    parser.add_argument(
        "--mode",
        choices=("policy", "model", "sequence"),
        default=None,
        help="timing_drill 모드",
    )
    parser.add_argument("--timing-data-dir", default=None, help="타이밍 데이터 디렉터리")
    parser.add_argument("--policy-seeds", type=int, default=None, help="전체 정책 평가 시드 수")
    parser.add_argument("--late-seeds", type=int, default=None, help="후반 정책 평가 시드 수")
    parser.add_argument("--cutoff", default=None, help="학습 cutoff 날짜 (YYYY-MM-DD)")
    parser.add_argument("--eval-start", default=None, help="후반 평가 시작 날짜")
    parser.add_argument("--val-end", default=None, help="검증 종료/홀드아웃 시작 날짜")
    parser.add_argument("--max-train-rows", type=int, default=None, help="학습 표본 상한 (0=전체)")
    parser.add_argument("--max-val-rows", type=int, default=None, help="검증 표본 상한 (0=전체)")
    parser.add_argument("--max-holdout-rows", type=int, default=None, help="홀드아웃 표본 상한 (0=전체)")
    parser.add_argument("--max-estimators", type=int, default=None, help="n_estimators 허용 상한")
    parser.add_argument("--n-jobs", type=int, default=None, help="LightGBM 스레드 수 (-1=전체)")
    parser.add_argument(
        "--min-delta",
        type=float,
        default=None,
        help="승격에 필요한 주 지표 최소 개선폭 (프로젝트 기본값 덮어쓰기)",
    )
    parser.add_argument(
        "--walk-forward-folds",
        type=int,
        default=None,
        help="모델 검증 walk-forward expanding OOF fold 수 (2 이상)",
    )


def _add_loop_args(parser: argparse.ArgumentParser) -> None:
    parser.add_argument(
        "--target-metric",
        default=None,
        help="목표 지표 이름 (target-value와 함께 지정 시 도달하면 completed 종료)",
    )
    parser.add_argument(
        "--target-value",
        type=float,
        default=None,
        help="목표 지표 도달 기준값 (target-metric과 함께 지정)",
    )
    parser.add_argument(
        "--auto-resume",
        action=argparse.BooleanOptionalAction,
        default=None,
        help="게이트웨이/무효 제안/평가 오류 시 한도까지 자동 재시도",
    )
    parser.add_argument(
        "--max-consecutive-errors",
        type=int,
        default=None,
        help="auto-resume 연속 오류 허용 한도 (기본 3)",
    )
    parser.add_argument(
        "--retry-sleep-s",
        type=float,
        default=None,
        help="auto-resume 재시도 전 대기 초 (기본 1.0)",
    )


def _add_selection_args(parser: argparse.ArgumentParser) -> None:
    parser.add_argument("--new-run", action="store_true", help="새 실행을 만들어 진행")
    parser.add_argument("--run-id", type=int, default=None, help="이어서 진행할 실행 id")
    parser.add_argument("--goal", default=None, help="새 실행의 목표 (init 기본값 사용 가능)")
    parser.add_argument("--steps", type=int, default=1, help="진행할 스텝 수 (0=무제한)")
    parser.add_argument(
        "--max-seconds",
        type=float,
        default=None,
        help="시간 예산(초). steps=0 무제한일 때 필수",
    )


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="persistent_lab",
        description="reportist-ai-gateway 기반 챔피언 유지형 지속 연구 루프",
    )
    parser.add_argument("--version", action="version", version="persistent-lab 0.1.0")
    sub = parser.add_subparsers(dest="command", required=True)

    init_parser = sub.add_parser("init", help="새 실행 생성 + 기본 챔피언 부트스트랩")
    init_parser.add_argument("--goal", default=DEFAULT_GOAL, help="연구 목표")
    _add_adapter_args(init_parser, for_init=True)
    _add_loop_args(init_parser)
    _add_state_args(init_parser)
    init_parser.set_defaults(func=_cmd_init)

    run_parser = sub.add_parser("run", help="제안→평가→승격 루프 실행")
    _add_selection_args(run_parser)
    _add_adapter_args(run_parser, for_init=False)
    _add_loop_args(run_parser)
    _add_gateway_args(run_parser)
    _add_state_args(run_parser)
    run_parser.set_defaults(func=_cmd_run)

    step_parser = sub.add_parser("step", help="실행을 한 스텝 진행")
    _add_selection_args(step_parser)
    _add_adapter_args(step_parser, for_init=False)
    _add_loop_args(step_parser)
    _add_gateway_args(step_parser)
    _add_state_args(step_parser)
    step_parser.set_defaults(func=_cmd_run)

    status_parser = sub.add_parser("status", help="실행/챔피언/실험 현황")
    status_parser.add_argument(
        "--project", default=DEFAULT_PROJECT, help=f"프로젝트 이름 (기본: {DEFAULT_PROJECT})"
    )
    status_parser.add_argument("--run-id", type=int, default=None, help="조회할 실행 id")
    status_parser.add_argument("--limit", type=int, default=DEFAULT_STATUS_LIMIT, help="표시 개수")
    _add_state_args(status_parser)
    status_parser.set_defaults(func=_cmd_status)

    models_parser = sub.add_parser("models", help="게이트웨이 모델 목록/자동 선택 결과")
    models_parser.add_argument("--refresh", action="store_true", help="캐시 무시하고 새로 조회")
    _add_gateway_args(models_parser)
    _add_state_args(models_parser)
    models_parser.set_defaults(func=_cmd_models)

    review_parser = sub.add_parser("review", help="실행/실패/기억을 7항목 쉬운 진단 리포트로 요약")
    review_parser.add_argument(
        "--project", default=DEFAULT_PROJECT, help=f"프로젝트 이름 (기본: {DEFAULT_PROJECT})"
    )
    review_parser.add_argument("--run-id", type=int, default=None, help="리뷰할 실행 id")
    review_parser.add_argument("--limit", type=int, default=DEFAULT_STATUS_LIMIT, help="표시 개수")
    _add_state_args(review_parser)
    review_parser.set_defaults(func=_cmd_review)

    predict_parser = sub.add_parser(
        "predict-sequence",
        help="챔피언 시퀀스 모델로 진행 중 거래의 최종 결과 분포 예측",
    )
    predict_parser.add_argument("--input-json", required=True, help="history/live prefix JSON 파일")
    predict_parser.add_argument(
        "--max-holding-days",
        type=int,
        default=60,
        help="예측 기간 상한 (기본 60 거래일)",
    )
    _add_state_args(predict_parser)
    predict_parser.set_defaults(func=_cmd_predict_sequence)

    return parser


def _lab_config(args: argparse.Namespace) -> LabConfig:
    return LabConfig.from_env(
        state_dir=getattr(args, "state_dir", None),
        gateway_url=getattr(args, "gateway_url", None),
        gateway_model=getattr(args, "model", None),
        gateway_timeout_s=getattr(args, "timeout", None),
        gateway_retries=getattr(args, "retries", None),
    )


def _resolve_loop_config(
    args: argparse.Namespace, stored_config: Mapping[str, Any] | None = None
) -> dict[str, Any]:
    resolved = dict(DEFAULT_LOOP_CONFIG)
    stored = stored_config.get("loop") if isinstance(stored_config, Mapping) else None
    if isinstance(stored, Mapping):
        for key in resolved:
            if key in stored:
                resolved[key] = stored[key]
    overrides = {
        "target_metric": getattr(args, "target_metric", None),
        "target_value": getattr(args, "target_value", None),
        "auto_resume": getattr(args, "auto_resume", None),
        "max_consecutive_errors": getattr(args, "max_consecutive_errors", None),
        "retry_sleep_s": getattr(args, "retry_sleep_s", None),
    }
    for key, value in overrides.items():
        if value is not None:
            resolved[key] = value
    return resolved


def _adapter_config(args: argparse.Namespace, stored: dict[str, Any] | None = None) -> dict[str, Any]:
    config = {
        key: value
        for key, value in dict(stored or {}).items()
        if key != "loop"
    }
    overrides: dict[str, Any] = {
        "mode": getattr(args, "mode", None),
        "data_dir": getattr(args, "timing_data_dir", None),
        "policy_seeds": getattr(args, "policy_seeds", None),
        "late_seeds": getattr(args, "late_seeds", None),
        "cutoff": getattr(args, "cutoff", None),
        "eval_start": getattr(args, "eval_start", None),
        "val_end": getattr(args, "val_end", None),
        "max_train_rows": getattr(args, "max_train_rows", None),
        "max_val_rows": getattr(args, "max_val_rows", None),
        "max_holdout_rows": getattr(args, "max_holdout_rows", None),
        "max_estimators": getattr(args, "max_estimators", None),
        "n_jobs": getattr(args, "n_jobs", None),
        "min_delta": getattr(args, "min_delta", None),
        "walk_forward_folds": getattr(args, "walk_forward_folds", None),
    }
    for key, value in overrides.items():
        if value is not None:
            config[key] = value
    return config


def _print_json(payload: Any) -> None:
    print(dumps_json(payload, indent=2))


def _print_init(result: dict[str, Any]) -> None:
    baseline = result.get("baseline") or {}
    print(f"실행 생성: run_id={result.get('run_id')} status={result.get('status')}")
    print(f"정지 사유: {result.get('stop_reason')}")
    print(
        f"기본 챔피언: experiment_id={baseline.get('experiment_id')} "
        f"status={baseline.get('status')} bootstrapped={baseline.get('bootstrapped')}"
    )
    if baseline.get("summary"):
        print(str(baseline["summary"]))


def _print_run(result: dict[str, Any]) -> None:
    print(
        f"실행 {result.get('run_id')} ({result.get('project')}): "
        f"status={result.get('status')} stop_reason={result.get('stop_reason')}"
    )
    print(
        f"스텝 {result.get('steps_run')}회 (평가 {result.get('evaluated')}, "
        f"승격 {result.get('promoted')}, 무효 {result.get('invalid')})"
    )
    champion_id = result.get("champion_experiment_id")
    if champion_id is not None:
        print(
            f"챔피언: experiment_id={champion_id} "
            f"score={result.get('champion_score')}"
        )
    errors = result.get("errors") or []
    for error in errors:
        print(f"오류: {error}")


def _print_status(payload: dict[str, Any]) -> None:
    print(f"프로젝트: {payload.get('project')}")
    run = payload.get("run")
    if run is None:
        print("실행 기록이 없습니다.")
    else:
        print(
            f"실행: run_id={run.get('id')} status={run.get('status')} "
            f"stop_reason={run.get('stop_reason')} steps_done={run.get('steps_done')}"
        )
        print(f"목표: {run.get('goal')}")
    champion = payload.get("champion")
    if champion is None:
        print("챔피언: 없음")
    else:
        print(
            f"챔피언: experiment_id={champion.get('experiment_id')} "
            f"score={champion.get('score')} artifact_dir={champion.get('artifact_dir')}"
        )
        print(f"챔피언 지표: {dumps_json(champion.get('metrics', {}))}")
    experiments = payload.get("experiments") or []
    print(f"최근 실험 {len(experiments)}건:")
    for item in experiments:
        detail = item.get("error") or item.get("summary") or ""
        first_line = str(detail).splitlines()[0] if detail else ""
        print(
            f"- #{item.get('id')} run={item.get('run_id')} status={item.get('status')} "
            f"promoted={item.get('promoted')} score={item.get('score')} {first_line}".rstrip()
        )


def _print_models(payload: dict[str, Any]) -> None:
    print(f"게이트웨이: {payload.get('gateway_url')}")
    print(f"고정 모델: {payload.get('pinned_model')}")
    print(f"자동 선택: {payload.get('selected')}")
    models = payload.get("models") or []
    print(f"모델 {len(models)}개:")
    for model in models:
        print(
            f"- {model.get('id')} intelligenceIndex={model.get('intelligenceIndex')} "
            f"structured={model.get('supportsStructuredOutput')} "
            f"context={model.get('contextLength')}"
        )


def _cmd_init(args: argparse.Namespace) -> int:
    project = args.project or DEFAULT_PROJECT
    config = _lab_config(args)
    adapter_config = _adapter_config(args)
    loop_config = _resolve_loop_config(args)
    with StateStore(config.state_dir) as store:
        adapter = create_adapter(project, adapter_config)
        loop = PersistentLoop(store, adapter, None, project=project, **loop_config)
        result = loop.init_run(args.goal, {**adapter.to_config(), "loop": loop_config})
    if args.json:
        _print_json(result)
    else:
        _print_init(result)
    return 0


def _cmd_run(args: argparse.Namespace) -> int:
    project = args.project or DEFAULT_PROJECT
    config = _lab_config(args)
    with StateStore(config.state_dir) as store:
        chosen = _select_run(args, store, project)
        stored_config: dict[str, Any] | None = None
        run_id: int | None = None
        if chosen is not None:
            run = store.get_run(chosen)
            if run is None:
                raise PersistentLabError(f"run {chosen}을 찾을 수 없습니다")
            if run.get("project") != project:
                raise PersistentLabError(
                    f"run {chosen}의 프로젝트({run.get('project')})가 요청({project})과 다릅니다"
                )
            stored_config = run.get("config") if isinstance(run.get("config"), dict) else {}
            run_id = chosen
        adapter = create_adapter(project, _adapter_config(args, stored_config))
        loop_config = _resolve_loop_config(args, stored_config)
        if run_id is not None and isinstance(stored_config, Mapping):
            stored_loop = stored_config.get("loop")
            if stored_loop != loop_config:
                updated_config = dict(stored_config)
                updated_config["loop"] = loop_config
                store.update_run_config(run_id, updated_config)
        client = GatewayClient(config)
        try:
            loop = PersistentLoop(store, adapter, client, project=project, **loop_config)
            created: dict[str, Any] | None = None
            if run_id is None:
                goal = args.goal or DEFAULT_GOAL
                created = loop.init_run(
                    goal, {**adapter.to_config(), "loop": loop_config}
                )
                run_id = int(created["run_id"])
            outcome = loop.run_steps(
                run_id,
                max_steps=args.steps,
                max_seconds=args.max_seconds,
            )
        finally:
            client.close()
    payload = dict(outcome)
    if created is not None:
        payload["initialized"] = {
            "run_id": created.get("run_id"),
            "baseline_experiment_id": (created.get("baseline") or {}).get("experiment_id"),
        }
    if args.json:
        _print_json(payload)
    else:
        _print_run(payload)
    return 0


def _select_run(args: argparse.Namespace, store: StateStore, project: str) -> int | None:
    if args.run_id is not None and args.new_run:
        raise ValueError("--run-id와 --new-run은 함께 쓸 수 없습니다")
    if args.new_run:
        return None
    if args.run_id is not None:
        return int(args.run_id)
    latest = store.latest_run(project)
    return int(latest["id"]) if latest is not None else None


def _cmd_status(args: argparse.Namespace) -> int:
    config = _lab_config(args)
    limit = max(int(args.limit), 0)
    with StateStore(config.state_dir) as store:
        if args.run_id is not None:
            run = store.get_run(args.run_id)
            if run is None:
                raise PersistentLabError(f"run {args.run_id}을 찾을 수 없습니다")
            if run.get("project") != args.project:
                raise PersistentLabError(
                    f"run {args.run_id}의 프로젝트({run.get('project')})가 "
                    f"요청({args.project})과 다릅니다"
                )
        else:
            run = store.latest_run(args.project)
        champion = store.get_champion(args.project)
        experiments = store.list_experiments(project=args.project, limit=limit) if limit else []
        events = store.list_events(run_id=int(run["id"]), limit=limit) if run and limit else []
    payload = {
        "project": args.project,
        "run": run,
        "champion": champion,
        "experiments": experiments,
        "events": events,
    }
    if args.json:
        _print_json(payload)
    else:
        _print_status(payload)
    return 0


def _cmd_models(args: argparse.Namespace) -> int:
    config = _lab_config(args)
    client = GatewayClient(config)
    try:
        pinned = client.pinned_model
        models = client.list_models()
        selected = pinned or select_best_model(models)
    finally:
        client.close()
    payload = {
        "gateway_url": config.gateway_url,
        "pinned_model": pinned,
        "selected": selected,
        "count": len(models),
        "models": models,
    }
    if args.json:
        _print_json(payload)
    else:
        _print_models(payload)
    return 0


def _cmd_review(args: argparse.Namespace) -> int:
    config = _lab_config(args)
    limit = max(int(args.limit), 0)
    with StateStore(config.state_dir) as store:
        if args.run_id is not None:
            run = store.get_run(args.run_id)
            if run is None:
                raise PersistentLabError(f"run {args.run_id}을 찾을 수 없습니다")
            if run.get("project") != args.project:
                raise PersistentLabError(
                    f"run {args.run_id}의 프로젝트({run.get('project')})가 "
                    f"요청({args.project})과 다릅니다"
                )
        else:
            run = store.latest_run(args.project)
            if run is None:
                raise PersistentLabError(
                    f"프로젝트 {args.project}의 실행 기록이 없습니다"
                )
        champion = store.get_champion(args.project)
        experiments = (
            store.list_experiments(project=args.project, limit=limit) if limit else []
        )
        memories = (
            store.list_memories(args.project, limit=max(limit, 20)) if limit else []
        )
    failure_analysis = analyze_failures(memories)
    report_payload = build_easy_report(
        {
            "project": args.project,
            "run": run,
            "champion": champion,
            "experiments": experiments,
            "memories": memories,
            "failure_analysis": failure_analysis,
        }
    )
    if args.json:
        _print_json(report_payload)
    else:
        print(report_payload["report"])
    return 0


def _cmd_predict_sequence(args: argparse.Namespace) -> int:
    config = _lab_config(args)
    model_path = (
        Path(config.state_dir)
        / "projects"
        / DEFAULT_PROJECT
        / "champion"
        / "sequence_model.json"
    )
    if not model_path.is_file():
        raise PersistentLabError(
            f"챔피언 시퀀스 모델을 찾지 못했습니다: {model_path} "
            "(init --mode sequence 실행 필요)"
        )
    raw_model = json.loads(model_path.read_text(encoding="utf-8-sig"))
    if not isinstance(raw_model, Mapping):
        raise ValueError("챔피언 시퀀스 모델 JSON 형식이 올바르지 않습니다")
    model = SequenceOutcomeModel.from_dict(raw_model)

    raw_input = json.loads(Path(args.input_json).read_text(encoding="utf-8-sig"))
    if not isinstance(raw_input, Mapping):
        raise ValueError("입력 JSON은 객체여야 합니다")
    raw_history = raw_input.get("history")
    if not isinstance(raw_history, list) or len(raw_history) > 99_999:
        raise ValueError("history는 0..99,999개의 쌍 객체 리스트여야 합니다")
    history: list[tuple[int, float]] = []
    for index, item in enumerate(raw_history):
        if not isinstance(item, Mapping):
            raise ValueError(f"history[{index}]는 객체여야 합니다")
        days = item.get("holding_days")
        return_pct = item.get("net_return_pct")
        if isinstance(days, bool) or not isinstance(days, int):
            raise ValueError(f"history[{index}].holding_days는 정수여야 합니다")
        if isinstance(return_pct, bool) or not isinstance(return_pct, (int, float)):
            raise ValueError(f"history[{index}].net_return_pct는 숫자여야 합니다")
        history.append((days, float(return_pct) / 100.0))

    elapsed_days = raw_input.get("elapsed_days")
    unrealized_return_pct = raw_input.get("unrealized_return_pct")
    if isinstance(elapsed_days, bool) or not isinstance(elapsed_days, int):
        raise ValueError("elapsed_days는 정수여야 합니다")
    if isinstance(unrealized_return_pct, bool) or not isinstance(
        unrealized_return_pct, (int, float)
    ):
        raise ValueError("unrealized_return_pct는 숫자여야 합니다")
    prediction = model.predict(
        history,
        elapsed_days=elapsed_days,
        unrealized_return=float(unrealized_return_pct) / 100.0,
        max_holding_days=args.max_holding_days,
    )
    if args.json:
        _print_json(prediction)
    else:
        best = prediction["best"]
        print(
            f"예측 결과: 보유 {best['holding_days']}거래일, "
            f"예상 순수익률 {best['expected_net_return_pct']:.1f}%, "
            f"기대 로그성장률/일 {best['expected_log_growth_per_day']:.6f}"
        )
        print(f"확률 쌍 수: {len(prediction['distribution'])}")
    return 0


def main(argv: Sequence[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)
    try:
        return int(args.func(args))
    except (PersistentLabError, ValueError, OSError, sqlite3.Error) as exc:
        if getattr(args, "json", False):
            print(dumps_json({"ok": False, "error": str(exc)}, indent=2))
        print(f"오류: {exc}", file=sys.stderr)
        return 1
    except KeyboardInterrupt:
        print("중단되었습니다.", file=sys.stderr)
        return 130


__all__ = ["build_parser", "main"]
