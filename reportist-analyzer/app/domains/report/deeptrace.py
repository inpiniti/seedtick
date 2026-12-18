"""DeepTRACE 수치 인용 검증 (Financial Agents in the Wild 근거).

거장별 의견이 인용한 지표(PER·매출성장률·부채비율 등, 구조화 필드 key_metrics_used)가
DataPack 원문 값과 일치하는지 집계 전에 코드로 대조한다. LLM 인용이 원본과 다르면
해당 인용은 근거로 쓰지 않고 리뷰 플래그로 남긴다 (집계 자체는 기존 결정론 규칙 유지).
"""
from __future__ import annotations

from collections.abc import Sequence

from app.domains.report.models import PersonaSummaryBlock, StockDataPack

# 지표명 정규화 -> DataPack flat 키 별칭표
METRIC_ALIASES: dict[str, str] = {
    "per": "trailing_pe",
    "trailingpe": "trailing_pe",
    "후행per": "trailing_pe",
    "forwardper": "forward_pe",
    "예상per": "forward_pe",
    "peg": "peg",
    "pbr": "pbr",
    "psr": "psr",
    "pfcf": "pfcf",
    "evebitda": "ev_ebitda",
    "ev/ebitda": "ev_ebitda",
    "배당수익률": "dividend_yield_pct",
    "이익수익률": "earnings_yield_pct",
    "부채비율": "debt_ratio",
    "유동비율": "current_ratio",
    "roe": "roe_pct",
    "자기자본이익률": "roe_pct",
    "roa": "roa_pct",
    "roic": "roic_pct",
    "매출성장률": "revenue_growth_pct",
    "매출증가율": "revenue_growth_pct",
    "매출총이익률": "gross_margin_pct",
    "영업이익률": "operating_margin_pct",
    "순이익률": "net_margin_pct",
    "eps": "eps",
    "주당순이익": "eps",
    "그레이엄계수": "graham_multiplier",
}

REL_TOL = 0.02  # 상대오차 2% 이내면 일치 (반올림 허용)
ABS_TOL = 0.1


def _normalize_name(name: str) -> str:
    text = str(name).strip().lower()
    for ch in (" ", "%", "₩", "$", ","):
        text = text.replace(ch, "")
    # 'PERx'/'15배' 같은 배수 표기만 접미사로 제거한다 (배당수익률 등 본문에 든 글자는 유지).
    if text.endswith("배"):
        text = text[:-1]
    if text.endswith("x") and not text.endswith("index"):
        text = text[:-1]
    return text


def flatten_datapack(datapack: StockDataPack) -> dict[str, float | None]:
    """DataPack에서 인용 대조용 수치 맵을 만든다 (최신 보고 행 우선)."""
    flat: dict[str, float | None] = {}
    v = datapack.valuation
    for key in (
        "trailing_pe", "forward_pe", "peg", "pbr", "psr", "pfcf", "ev_ebitda",
        "dividend_yield_pct", "earnings_yield_pct", "graham_multiplier", "market_cap",
        "enterprise_value", "current_price",
    ):
        flat[key] = getattr(v, key, None)
    bs = datapack.balance_sheet
    for key in ("debt_ratio", "current_ratio", "roe_pct", "roa_pct", "roic_pct", "ncav"):
        flat[key] = getattr(bs, key, None)
    income = (datapack.income_annual or datapack.income_quarterly or [None])[0]
    if income is not None:
        for key in (
            "revenue_growth_pct", "gross_margin_pct", "operating_margin_pct",
            "net_margin_pct", "eps", "revenue", "operating_income", "net_income",
        ):
            flat[key] = getattr(income, key, None)
    for key, val in (datapack.forensic_metrics or {}).items():
        if isinstance(val, (int, float)):
            flat[str(key)] = float(val)
    return flat


def _resolve_key(name: str, flat: dict[str, float | None]) -> str | None:
    norm = _normalize_name(name)
    if norm in METRIC_ALIASES:
        return METRIC_ALIASES[norm]
    # forensic 등 flat 키와 정규화 이름이 직접 일치하면 그 키를 쓴다.
    for key in flat:
        if _normalize_name(key) == norm:
            return key
    return None


def verify_citations(
    summaries: Sequence[PersonaSummaryBlock], datapack: StockDataPack
) -> list[dict]:
    """구조화 인용(key_metrics_used)을 DataPack 값과 대조해 판정 목록을 반환한다."""
    flat = flatten_datapack(datapack)
    verdicts: list[dict] = []
    for summary in summaries:
        for item in summary.key_metrics_used or []:
            if not isinstance(item, dict):
                continue
            name = str(item.get("name", "")).strip()
            try:
                cited = float(item.get("value"))
            except (TypeError, ValueError):
                continue
            key = _resolve_key(name, flat)
            expected = flat.get(key) if key else None
            if key is None or expected is None:
                status = "unverifiable"
                rel_diff = None
            else:
                denom = max(abs(expected), 1e-9)
                rel_diff = abs(cited - expected) / denom
                status = (
                    "verified"
                    if (rel_diff <= REL_TOL or abs(cited - expected) <= ABS_TOL)
                    else "mismatch"
                )
            verdicts.append(
                {
                    "persona": summary.persona,
                    "metric": name,
                    "cited": cited,
                    "datapack_value": expected,
                    "status": status,
                    "rel_diff": rel_diff,
                }
            )
    return verdicts


def citation_summary(verdicts: Sequence[dict]) -> dict:
    counts = {"verified": 0, "mismatch": 0, "unverifiable": 0}
    mismatch_personas: list[str] = []
    for verdict in verdicts:
        counts[verdict["status"]] = counts.get(verdict["status"], 0) + 1
        if verdict["status"] == "mismatch" and verdict["persona"] not in mismatch_personas:
            mismatch_personas.append(verdict["persona"])
    return {**counts, "mismatch_personas": mismatch_personas}
