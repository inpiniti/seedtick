"""LLM이 제안한 파생 피처 코드를 검증·실행하는 제한 샌드박스.

LLM 제안의 `feature_code`는 `{"새_피처명": "수식 문자열"}` 형태다. 임의 코드 실행을
막기 위해 AST를 먼저 검사한다.

- import/속성 접근 남용/dunder/위험 내장함수/lambda/문자열 상수 금지
- 허용된 DataFrame/Series/NumPy 메서드·함수만 호출 가능
- 미래 정보 누수 차단: 기준 피처 열만 환경에 넣고, 음수 `shift`/`diff`/`pct_change`
  기간과 0 이하 `rolling` 창은 거부
- 평가는 행 길이를 유지하는 수치 Series/스칼라 결과만 허용
"""

from __future__ import annotations

import ast
import math
import re
from collections.abc import Mapping, Sequence
from typing import Any

import numpy as np
import pandas as pd

from persistent_lab.types import EvaluationError, ProposalError

MAX_FEATURE_CODE_ITEMS = 8
MAX_EXPRESSION_LENGTH = 300
MAX_AST_NODES = 80

_NAME_RE = re.compile(r"^[A-Za-z_][A-Za-z0-9_]*$")

_ALLOWED_NODE_TYPES: tuple[type[ast.AST], ...] = (
    ast.Expression,
    ast.BinOp,
    ast.UnaryOp,
    ast.Call,
    ast.Attribute,
    ast.Name,
    ast.Constant,
    ast.Load,
    ast.keyword,
    ast.Compare,
    ast.BoolOp,
    ast.Add,
    ast.Sub,
    ast.Mult,
    ast.Div,
    ast.FloorDiv,
    ast.Mod,
    ast.Pow,
    ast.UAdd,
    ast.USub,
    ast.Not,
    ast.And,
    ast.Or,
    ast.Eq,
    ast.NotEq,
    ast.Lt,
    ast.LtE,
    ast.Gt,
    ast.GtE,
)

_ALLOWED_NODE_NAMES = {cls.__name__ for cls in _ALLOWED_NODE_TYPES}

SAFE_FUNCTIONS: dict[str, Any] = {
    "abs": abs,
    "sign": np.sign,
    "log": np.log,
    "log1p": np.log1p,
    "sqrt": np.sqrt,
    "tanh": np.tanh,
    "clip": np.clip,
    "minimum": np.minimum,
    "maximum": np.maximum,
    "where": np.where,
}
_NP_ATTRS = frozenset(SAFE_FUNCTIONS)

ALLOWED_METHODS = frozenset(
    {
        "abs",
        "between",
        "clip",
        "count",
        "cummax",
        "cummin",
        "cumsum",
        "diff",
        "ewm",
        "expanding",
        "fillna",
        "first",
        "isna",
        "last",
        "mask",
        "max",
        "mean",
        "median",
        "min",
        "notna",
        "pct_change",
        "pow",
        "rank",
        "replace",
        "rolling",
        "round",
        "shift",
        "skew",
        "kurt",
        "std",
        "sum",
        "var",
        "where",
    }
)

_BLOCKED_KEYWORDS = frozenset({"inplace"})
_RESERVED_DERIVED_NAMES = frozenset({"np", "pd", "None", "True", "False", "and", "or", "not"})


def _literal_number(node: ast.AST | None, *, name: str) -> float:
    if node is None:
        return 0.0
    sign = 1.0
    if isinstance(node, ast.UnaryOp) and isinstance(node.op, (ast.UAdd, ast.USub)):
        sign = -1.0 if isinstance(node.op, ast.USub) else 1.0
        node = node.operand
    if not isinstance(node, ast.Constant) or isinstance(node.value, bool):
        raise ProposalError(f"{name} 인자는 숫자 리터럴이어야 합니다")
    if not isinstance(node.value, (int, float)):
        raise ProposalError(f"{name} 인자는 숫자 리터럴이어야 합니다")
    value = sign * float(node.value)
    if not math.isfinite(value):
        raise ProposalError(f"{name} 인자는 유한한 숫자여야 합니다")
    return value


def _maybe_literal_number(node: ast.AST) -> float | None:
    try:
        return _literal_number(node, name="constant")
    except ProposalError:
        return None


def _call_period_arg(node: ast.Call, *, method: str, keywords: tuple[str, ...]) -> float:
    """shift/diff/pct_change/rolling의 기간/창 인자를 리터럴로 확인한다."""
    for keyword in node.keywords:
        if keyword.arg in keywords:
            return _literal_number(keyword.value, name=f"{method}.{keyword.arg}")
    if node.args:
        first = node.args[0]
        if isinstance(first, ast.Starred):
            raise ProposalError(f"{method} 인자는 리터럴이어야 합니다")
        return _literal_number(first, name=method)
    return 0.0


def _validate_call(node: ast.Call, *, allowed_names: set[str]) -> None:
    func = node.func
    if isinstance(func, ast.Name):
        if func.id not in SAFE_FUNCTIONS:
            raise ProposalError(f"허용되지 않은 함수 호출입니다: {func.id}")
    elif isinstance(func, ast.Attribute):
        attr = func.attr
        is_np = isinstance(func.value, ast.Name) and func.value.id == "np"
        if attr.startswith("_"):
            raise ProposalError(f"허용되지 않은 메서드 호출입니다: {attr}")
        if is_np:
            if attr not in _NP_ATTRS:
                raise ProposalError(f"허용되지 않은 NumPy 함수입니다: {attr}")
        elif attr not in ALLOWED_METHODS:
            raise ProposalError(f"허용되지 않은 메서드 호출입니다: {attr}")
        if attr == "shift":
            value = _call_period_arg(node, method="shift", keywords=("periods",))
            if value < 0:
                raise ProposalError("shift 기간은 0 이상이어야 합니다 (미래 정보 차단)")
            if not float(value).is_integer():
                raise ProposalError("shift 기간은 정수여야 합니다")
        elif attr in {"diff", "pct_change"}:
            raw = next(
                (
                    kw.value
                    for kw in node.keywords
                    if kw.arg == "periods"
                ),
                node.args[0] if node.args else None,
            )
            default_period = 1.0 if attr == "pct_change" else 0.0
            value = (
                default_period
                if raw is None
                else _literal_number(raw, name=f"{attr}.periods")
            )
            if attr == "diff":
                if value < 0:
                    raise ProposalError("diff 기간은 0 이상이어야 합니다 (미래 정보 차단)")
                if not float(value).is_integer():
                    raise ProposalError("diff 기간은 정수여야 합니다")
            else:
                if value < 1:
                    raise ProposalError("pct_change 기간은 1 이상이어야 합니다 (미래 정보 차단)")
                if not float(value).is_integer():
                    raise ProposalError("pct_change 기간은 정수여야 합니다")
        elif attr in {"rolling", "expanding"}:
            raw = next(
                (kw.value for kw in node.keywords if kw.arg == "window"),
                node.args[0] if node.args else None,
            )
            if attr == "rolling":
                if raw is None:
                    raise ProposalError("rolling에는 양의 정수 window가 필요합니다")
                value = _literal_number(raw, name="rolling.window")
                if value < 1 or not float(value).is_integer():
                    raise ProposalError("rolling 창은 1 이상의 정수 리터럴이어야 합니다")
            elif raw is not None:
                value = _literal_number(raw, name="expanding.min_periods")
                if value < 0 or not float(value).is_integer():
                    raise ProposalError("expanding min_periods는 0 이상의 정수여야 합니다")
        elif attr == "ewm":
            for keyword in node.keywords:
                if keyword.arg in {"com", "span", "halflife", "alpha", "min_periods"}:
                    _literal_number(keyword.value, name=f"ewm.{keyword.arg}")
        else:
            _ = allowed_names  # 인자 검증 외 이름 검사는 walk 단계에서 한다.
    else:
        raise ProposalError("호출 대상은 허용된 함수/메서드여야 합니다")

    for keyword in node.keywords:
        if keyword.arg is None:
            raise ProposalError("**kwargs 인자는 허용되지 않습니다")
        if keyword.arg.startswith("_") or keyword.arg in _BLOCKED_KEYWORDS:
            raise ProposalError(f"허용되지 않은 키워드 인자입니다: {keyword.arg}")
    if any(isinstance(arg, ast.Starred) for arg in node.args):
        raise ProposalError("*args 인자는 허용되지 않습니다")

    if isinstance(func, ast.Name):
        return
    assert isinstance(func, ast.Attribute)


def _validate_expression(expression: str, *, allowed_names: set[str]) -> ast.Expression:
    if not isinstance(expression, str) or not expression.strip():
        raise ProposalError("feature_code 수식은 비어 있지 않은 문자열이어야 합니다")
    text = expression.strip()
    if len(text) > MAX_EXPRESSION_LENGTH:
        raise ProposalError(f"feature_code 수식이 너무 깁니다 (최대 {MAX_EXPRESSION_LENGTH}자)")
    try:
        tree = ast.parse(text, mode="eval")
    except SyntaxError as exc:
        raise ProposalError(f"feature_code 수식 문법 오류: {exc.msg}") from exc
    if sum(1 for _ in ast.walk(tree)) > MAX_AST_NODES:
        raise ProposalError("feature_code 수식이 너무 복잡합니다")
    for node in ast.walk(tree):
        if type(node).__name__ not in _ALLOWED_NODE_NAMES:
            raise ProposalError(f"허용되지 않은 수식 구문입니다: {type(node).__name__}")
        if isinstance(node, ast.Name):
            if (
                node.id.startswith("_")
                or node.id not in allowed_names
                or node.id in _RESERVED_DERIVED_NAMES
                and node.id not in {"np"}
            ):
                raise ProposalError(f"허용되지 않은 이름입니다: {node.id}")
        elif isinstance(node, ast.Attribute):
            if node.attr.startswith("_"):
                raise ProposalError("비공개/dunder 속성 접근은 금지됩니다")
            if isinstance(node.value, ast.Name) and node.value.id == "np":
                if node.attr not in _NP_ATTRS:
                    raise ProposalError(f"허용되지 않은 NumPy 속성입니다: {node.attr}")
            elif node.attr not in ALLOWED_METHODS:
                raise ProposalError(f"허용되지 않은 메서드/속성입니다: {node.attr}")
        elif isinstance(node, ast.Call):
            _validate_call(node, allowed_names=allowed_names)
        elif isinstance(node, ast.Constant):
            value = node.value
            if isinstance(value, bool) or value is None:
                continue
            if not isinstance(value, (int, float)):
                raise ProposalError(f"허용되지 않은 상수입니다: {type(value).__name__}")
            if not math.isfinite(float(value)):
                raise ProposalError("수식 상수는 유한해야 합니다")
        elif isinstance(node, ast.BinOp) and isinstance(node.op, ast.Pow):
            exponent = _maybe_literal_number(node.right)
            if exponent is not None and abs(exponent) > 10:
                raise ProposalError("거듭제곱 지수는 절댓값 10 이하여야 합니다")
        elif isinstance(node, ast.Compare):
            for op in node.ops:
                if not isinstance(
                    op, (ast.Eq, ast.NotEq, ast.Lt, ast.LtE, ast.Gt, ast.GtE)
                ):
                    raise ProposalError("허용되지 않은 비교 연산자입니다")
    return tree


def validate_feature_code(
    code: Any,
    *,
    base_features: Sequence[str],
    reserved_names: Sequence[str] = (),
) -> dict[str, str]:
    """LLM `feature_code`를 검증하고 정규화된 사본을 반환한다."""
    if code is None:
        return {}
    if not isinstance(code, Mapping):
        raise ProposalError("feature_code는 {새_피처명: 수식} 객체여야 합니다")
    if len(code) > MAX_FEATURE_CODE_ITEMS:
        raise ProposalError(f"feature_code는 최대 {MAX_FEATURE_CODE_ITEMS}개까지 허용됩니다")
    base = [str(name) for name in base_features]
    if not base:
        raise ProposalError("기준 피처 목록이 비어 있어 feature_code를 검증할 수 없습니다")
    base_set = set(base)
    reserved = {str(name) for name in reserved_names}
    available = set(base)
    allowed_names = available | set(SAFE_FUNCTIONS) | {"np"}
    normalized: dict[str, str] = {}
    for raw_name, raw_expression in code.items():
        if not isinstance(raw_name, str):
            raise ProposalError(f"feature_code 피처명은 문자열이어야 합니다: {raw_name!r}")
        name = raw_name.strip()
        if not name or not _NAME_RE.match(name):
            raise ProposalError(f"feature_code 피처명이 올바르지 않습니다: {raw_name!r}")
        if name.startswith("_"):
            raise ProposalError(f"feature_code 피처명은 밑줄로 시작할 수 없습니다: {name!r}")
        if name in base_set:
            raise ProposalError(f"feature_code가 기존 피처를 덮어쓸 수 없습니다: {name!r}")
        if name in reserved:
            raise ProposalError(f"feature_code가 예약된 열 이름을 쓸 수 없습니다: {name!r}")
        if name in normalized:
            raise ProposalError(f"feature_code에 중복 피처명이 있습니다: {name!r}")
        if name in _RESERVED_DERIVED_NAMES or name in SAFE_FUNCTIONS:
            raise ProposalError(f"feature_code 피처명이 예약어와 겹칩니다: {name!r}")
        if not isinstance(raw_expression, str):
            raise ProposalError(f"feature_code[{name!r}] 수식은 문자열이어야 합니다")
        expression = raw_expression.strip()
        _validate_expression(expression, allowed_names=allowed_names)
        normalized[name] = expression
        available.add(name)
        allowed_names.add(name)
    return normalized


def apply_feature_code(
    frame: pd.DataFrame,
    code: Mapping[str, str],
    *,
    base_features: Sequence[str],
    reserved_names: Sequence[str] = (),
) -> pd.DataFrame:
    """검증된 파생 피처 코드를 평가해 새 열이 추가된 DataFrame 사본을 반환한다."""
    if not isinstance(frame, pd.DataFrame):
        raise EvaluationError("feature_code를 적용할 대상이 DataFrame이 아닙니다")
    normalized = validate_feature_code(
        code, base_features=base_features, reserved_names=reserved_names
    )
    if not normalized:
        return frame.copy()
    existing = set(str(column) for column in frame.columns)
    for name in normalized:
        if name in existing:
            raise EvaluationError(f"파생 피처명이 데이터프레임 기존 열과 충돌합니다: {name!r}")
    out = frame.copy()
    env: dict[str, Any] = {}
    for name in base_features:
        column = str(name)
        if column not in frame.columns:
            raise EvaluationError(f"feature_code 기준 피처 열이 없습니다: {column!r}")
        numeric = pd.to_numeric(frame[column], errors="coerce")
        env[column] = pd.Series(
            numeric.to_numpy(dtype=float, copy=False),
            index=frame.index,
            name=column,
        )
    safe_globals: dict[str, Any] = {"__builtins__": {}}
    safe_globals.update(SAFE_FUNCTIONS)
    safe_globals["np"] = np
    for name, expression in normalized.items():
        tree = ast.parse(expression, mode="eval")
        compiled = compile(tree, f"<feature_code:{name}>", "eval")
        try:
            value = eval(  # noqa: S307 - AST 화이트리스트 검증 후 제한 환경에서만 평가
                compiled,
                safe_globals,
                {**env},
            )
        except Exception as exc:
            raise EvaluationError(f"파생 피처 {name!r} 수식 평가 실패: {exc}") from exc
        if isinstance(value, pd.Series):
            series = value
        elif isinstance(value, np.ndarray):
            if value.ndim != 1 or len(value) != len(frame):
                raise EvaluationError(f"파생 피처 {name!r} 결과 길이가 행 수와 다릅니다")
            series = pd.Series(value, index=frame.index)
        elif isinstance(value, (int, float, bool, np.number, np.bool_)) and not isinstance(
            value, complex
        ):
            series = pd.Series(float(value), index=frame.index)
        else:
            raise EvaluationError(f"파생 피처 {name!r} 결과가 수치 Series/스칼라가 아닙니다")
        if len(series) != len(frame):
            raise EvaluationError(f"파생 피처 {name!r} 결과 길이가 행 수와 다릅니다")
        if series.index.equals(frame.index) is False:
            series = pd.Series(series.to_numpy(), index=frame.index)
        if pd.api.types.is_complex_dtype(series.dtype):
            raise EvaluationError(f"파생 피처 {name!r} 결과가 복소수입니다")
        if not pd.api.types.is_numeric_dtype(series.dtype):
            raise EvaluationError(f"파생 피처 {name!r} 결과가 수치형이 아닙니다")
        cleaned = series.astype(float).replace([np.inf, -np.inf], np.nan)
        env[name] = cleaned
        out[name] = cleaned.to_numpy(dtype=float)
    return out


# 호환용 별칭
compute_feature_code = apply_feature_code

__all__ = [
    "ALLOWED_METHODS",
    "MAX_AST_NODES",
    "MAX_EXPRESSION_LENGTH",
    "MAX_FEATURE_CODE_ITEMS",
    "SAFE_FUNCTIONS",
    "apply_feature_code",
    "compute_feature_code",
    "validate_feature_code",
]
