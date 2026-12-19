"""livepaper LLM 감사 게이트 (Phase 3): FBPA 괴리 + Credo + 결정론 Typed IR.

역할 분리(12편 논문 공통 결론):
- 퀀트(LightGBM OLD31+R2G)가 전 종목 스크리너이자 캘리브레이션 앵커다.
- 게이트웨이 LLM은 상위 후보의 팩트·신념·가격 괴리 감사관일 뿐 신규 매수 종목을 발명하지 않는다.
- 최종 판정은 이 모듈의 결정론 IR(sign_agree / earn_guard / hysteresis / risk_consensus)이 내린다.

기본 OFF(env LIVE_PAPER_LLM_GATE=1 일 때만). 감사 실패/기권 시 퀀트 단독과 동일하게 동작한다.
분석/섀도 전용이며 실계좌 집행은 하지 않는다 (docs/rules/safety-rules.md).
"""
from __future__ import annotations

import json
import os
import re
import time

import httpx

from app.config.settings import settings

ROUNDTRIP_COST = 0.0105  # 왕복 슬리피지 약 1.05% (게임 규칙과 동일)

# TradeCraft Credo 6차원 의사결정 원칙 (승/패 궤적 대조에서 추출된 정책 형태).
CREDO = (
    "반증 탐색: 내 논리를 깨는 증거(공시·실적 훼손·수급 이탈)를 먼저 찾아라",
    "회계 왜곡 구분: 일회성 이익·분식성 지표를 본업 성장으로 착각하지 마라",
    "공시 전 디리스킹: 실적 발표 임박 구간에서는 신규 진입보다 방어를 우선하라",
    "추세 유지·패닉 금지: 펀더멘털 훼손이 확인되지 않은 변동성 흔들림으로 보유 종목을 버리지 마라",
    "수익 후회 금지: 이미 오른 종목을 놓친 아쉬움으로 늦게 추격하지 마라",
    "비용 차감 기대값: 왕복 비용 1.05%를 뺀 뒤에도 기대값이 남을 때만 진입을 승인하라",
)

DIRECTIONS = ("buy", "hold", "sell", "abstain")


def fbpa_gaps(q_fact: float, b_soc: float, abnormal_ret_pct: float | None) -> dict:
    """FBPA Fact/Belief/Price 괴리 지표.

    - delta_hype = b_soc - q_fact (신념이 팩트를 초과: 과열/추격 위험)
    - delta_misprice = q_fact - p_mkt (팩트가 가격 반영을 앞섬: 저평가 여지, 양수일 때만 기회)
    p_mkt는 초과수익률(20일)을 -1~1 스코어로 환산한 근사다.
    """
    if abnormal_ret_pct is None:
        p_mkt = 0.0
    else:
        p_mkt = max(-1.0, min(1.0, float(abnormal_ret_pct) / 20.0))
    return {
        "p_mkt_score": round(p_mkt, 4),
        "delta_hype": round(float(b_soc) - float(q_fact), 4),
        "delta_misprice": round(float(q_fact) - p_mkt, 4),
    }


def sign_agree(quant_dir: int, llm_dir: int) -> bool:
    """퀀트와 LLM의 방향 부호가 모두 0이 아니고 일치할 때만 True (TradingTeam IR)."""
    if quant_dir == 0 or llm_dir == 0:
        return False
    return (quant_dir > 0) == (llm_dir > 0)


def earn_guard(earnings_in_days: float | None) -> bool:
    """실적 발표 0~3일 전이면 신규 진입을 차단한다 (True=차단)."""
    if earnings_in_days is None:
        return False
    return 0 <= float(earnings_in_days) <= 3


def hysteresis_entry_ok(min_expected_net: float, cost: float = ROUNDTRIP_COST) -> bool:
    """비대칭 히스테리시스 진입 게이트: K=3 샘플 최악 기대순익이 비용의 2배를 넘어야 한다."""
    return float(min_expected_net) > 2.0 * float(cost)


def parse_decision_card(text: str) -> dict:
    """LLM 응답에서 Decision Card JSON을 꺼내 검증·정규화한다."""
    match = re.search(r"\{.*\}", text, flags=re.DOTALL)
    if not match:
        raise ValueError("Decision Card JSON을 찾지 못했습니다.")
    card = json.loads(match.group(0))
    direction = str(card.get("direction", "")).strip().lower()
    if direction not in DIRECTIONS:
        raise ValueError(f"알 수 없는 direction: {direction!r}")

    def _pct(key: str) -> float:
        try:
            return float(card.get(key, 0.0))
        except (TypeError, ValueError):
            return 0.0

    bull, base, bear = _pct("bull_pct"), _pct("base_pct"), _pct("bear_pct")
    total = bull + base + bear
    if total <= 0:
        bull, base, bear, total = 0.0, 1.0, 0.0, 1.0
    risks = card.get("risks") or []
    return {
        "direction": direction,
        "confidence": max(0.0, min(1.0, _pct("confidence") or 0.5)),
        "bull_pct": bull / total,
        "base_pct": base / total,
        "bear_pct": bear / total,
        "min_expected_net": _pct("min_expected_net"),
        "fact_score": max(-1.0, min(1.0, _pct("fact_score"))),
        "belief_score": max(-1.0, min(1.0, _pct("belief_score"))),
        "risks": [str(r)[:160] for r in risks][:6] if isinstance(risks, list) else [],
    }


def _fmt_pct(value: object, *, ratio: bool) -> str:
    """값을 부호 포함 퍼센트 문자열로 바꾼다. ratio=True면 소수 비율(0.1)을 10%로 환산한다."""
    try:
        number = float(value)  # type: ignore[arg-type]
    except (TypeError, ValueError):
        return "정보 없음"
    if number != number:  # NaN
        return "정보 없음"
    if ratio:
        number *= 100.0
    return f"{number:+.2f}%"


def format_segment_sequence(segments: list[dict] | None) -> str:
    """부호-런 구간 시퀀스를 한 줄로 만든다. 마지막 구간은 진행 중으로 표시한다."""
    if not segments:
        return "정보 없음"
    parts: list[str] = []
    last = len(segments) - 1
    for index, segment in enumerate(segments):
        try:
            direction = int(segment.get("direction", 0) or 0)
            days = int(segment.get("days", 0) or 0)
            cum = float(segment.get("cum_pct", 0.0) or 0.0)
        except (AttributeError, TypeError, ValueError):
            continue
        if direction > 0:
            word = "상승"
        elif direction < 0:
            word = "하락"
        else:
            word = "보합"
        label = f"{word} 진행중" if index == last else f"{word}구간"
        sign = "+" if cum > 0 else ""
        parts.append(f"{label} ({days}일, {sign}{cum:.2f}%)")
    return ", ".join(parts) if parts else "정보 없음"


def build_audit_prompt(
    symbol: str,
    quant: dict,
    *,
    held: bool,
    pnl_pct: float | None,
    earnings_in_days: float | None,
) -> list[dict]:
    """컴팩트 Decision Card 입력 프롬프트 (과거 장문 해설은 넣지 않아 앵커링을 차단한다)."""
    credo_lines = "\n".join(f"{i + 1}. {rule}" for i, rule in enumerate(CREDO))
    held_line = (
        f"보유 중 (진입 대비 {pnl_pct:+.1f}%)"
        if held and pnl_pct is not None
        else ("보유 중" if held else "신규 후보")
    )
    earnings_line = (
        f"다음 실적 발표까지 {earnings_in_days:.0f}일"
        if earnings_in_days is not None
        else "다음 실적 발표일 정보 없음"
    )
    weak_streak = quant.get("weak_streak")
    held_bars = quant.get("held_bars")
    system = (
        "너는 퀀트 모델이 뽑은 후보를 감사하는 최종 PM이다. 새로운 종목을 추천하지 마라. "
        "아래 정량 지표와 가격·실적 맥락만으로 팩트 강도(fact_score)와 시장 신념 강도(belief_score)를 -1~1로 평가하고, "
        "반증 증거를 먼저 탐색한 뒤 direction을 정하라. "
        "가격 구간 시퀀스의 마지막 구간은 아직 진행 중이며, 연장되거나 반전될 수 있다. "
        "출력은 JSON 하나만."
    )
    user = "\n".join(
        [
            f"종목: {symbol} ({held_line})",
            f"실적 스케줄: {earnings_line}",
            "퀀트 앵커 (LightGBM): "
            f"20일 플러스 확률={quant.get('prob')}, 기대 순수익={quant.get('exp_ret')}, "
            f"현재 구간 나이={quant.get('seg_days')}일, "
            f"현재 구간 누적={_fmt_pct(quant.get('seg_cum_pct'), ratio=False)}, "
            f"20일 수익={_fmt_pct(quant.get('ret_20d'), ratio=True)}, "
            f"시장대비 20일 초과={_fmt_pct(quant.get('rs_20d'), ratio=True)}, "
            f"60일 일간변동성(1σ)={_fmt_pct(quant.get('vol_60d'), ratio=True)}, "
            f"약신호 연속={int(weak_streak) if weak_streak is not None else 0}봉, "
            f"보유={int(held_bars) if held_bars is not None else 0}봉",
            "가격 구간 시퀀스 (오래된 구간 → 현재 진행 중): "
            + format_segment_sequence(quant.get("segments")),
            "",
            "Credo 원칙:",
            credo_lines,
            "",
            "JSON 스키마: {\"direction\": \"buy|hold|sell|abstain\", \"confidence\": 0~1, "
            "\"bull_pct\": 0~1, \"base_pct\": 0~1, \"bear_pct\": 0~1 (합=1), "
            "\"min_expected_net\": 최악 시나리오 기대 순수익(소수, 비용 차감 후), "
            "\"fact_score\": -1~1, \"belief_score\": -1~1, \"risks\": [\"반증 증거...\"]}",
        ]
    )
    return [{"role": "system", "content": system}, {"role": "user", "content": user}]


class GatewayAuditClient:
    """게이트웨이를 경유하는 논스트리밍 구조화 출력 클라이언트 (deep-judge 역할)."""

    def __init__(
        self,
        base_url: str | None = None,
        secret: str | None = None,
        *,
        timeout: float = 60.0,
        model: str | None = None,
        transport: httpx.AsyncBaseTransport | None = None,
    ) -> None:
        raw = (base_url or settings.AI_GATEWAY_URL or "").rstrip("/")
        if raw.endswith("/v1/chat/completions"):
            raw = raw[: -len("/v1/chat/completions")].rstrip("/")
        self.url = f"{raw}/v1/chat/completions" if raw else ""
        self.secret = secret if secret is not None else settings.AI_GATEWAY_SECRET
        self.timeout = timeout
        # 명시 모델이 있으면 게이트웨이 자동 로테이션 대신 그 모델만 요청한다 (None이면 역할 라우팅).
        self.model = model.strip() if model and model.strip() else None
        self.transport = transport

    async def chat_json(self, messages: list[dict], *, temperature: float = 0.2) -> dict:
        if not self.url:
            raise RuntimeError("AI_GATEWAY_URL이 설정되지 않았습니다.")
        headers = {
            "Content-Type": "application/json",
            "x-routing-role": "deep-judge",
        }
        if self.secret:
            headers["Authorization"] = f"Bearer {self.secret}"
        payload = {
            "messages": messages,
            "temperature": temperature,
            "max_tokens": 1024,
            "stream": False,
            "response_format": {"type": "json_object"},
        }
        if self.model:
            payload["model"] = self.model
        async with httpx.AsyncClient(timeout=self.timeout, transport=self.transport) as client:
            resp = await client.post(self.url, json=payload, headers=headers)
            resp.raise_for_status()
            data = resp.json()
        content = data["choices"][0]["message"]["content"]
        return parse_decision_card(content)


def _direction_sign(direction: str) -> int:
    return {"buy": 1, "sell": -1}.get(direction, 0)


def ir_decide(
    quant: dict,
    audit: dict | None,
    *,
    buy_threshold: float,
    earnings_in_days: float | None,
    held: bool,
) -> dict:
    """결정론 Typed IR 최종 판정. 반환: {verdict, trace[]}."""
    trace: list[str] = []
    if audit is None or audit.get("abstain"):
        trace.append("LLM 감사 기권/실패 → 퀀트 단독 판정 유지")
        return {"verdict": "ABSTAIN", "trace": trace}

    llm_dir = _direction_sign(audit["direction"])
    quant_dir = 1 if float(quant.get("prob", 0.0)) >= buy_threshold else -1
    if float(quant.get("exp_ret", 0.0)) <= 0:
        quant_dir = -1 if held else quant_dir
    gaps = audit.get("gaps") or {}
    trace.append(
        f"sign_agree(quant={quant_dir}, llm={llm_dir})={sign_agree(quant_dir, llm_dir)}"
    )

    if held:
        if llm_dir < 0 and float(audit.get("fact_score", 0.0)) < 0.4:
            trace.append("보유 종목 펀더멘털 훼손 확인 (fact_score<0.4) → 매도 허용")
            return {"verdict": "SELL_OK", "trace": trace}
        if llm_dir < 0:
            trace.append("LLM 매도 의견이나 팩트 훼손 미확인 → 패닉 매도 차단 (Credo)")
            return {"verdict": "HOLD", "trace": trace}
        return {"verdict": "HOLD", "trace": trace}

    # 신규 진입 게이트 체인 (순서대로 trace를 남긴다)
    if earn_guard(earnings_in_days):
        trace.append(f"earn_guard: 실적 {earnings_in_days:.0f}일 내 → 신규 진입 차단")
        return {"verdict": "BUY_BLOCKED", "trace": trace}
    if not sign_agree(quant_dir, llm_dir):
        trace.append("sign_agree 불일치 → 신규 진입 차단")
        return {"verdict": "BUY_BLOCKED", "trace": trace}
    if float(gaps.get("delta_hype", 0.0)) > 0.4:
        trace.append(f"FBPA 과열(delta_hype={gaps.get('delta_hype')}) → 추격 차단")
        return {"verdict": "BUY_BLOCKED", "trace": trace}
    if not hysteresis_entry_ok(float(audit.get("min_expected_net", 0.0))):
        trace.append("히스테리시스 게이트: 최악 기대순익 <= 비용 2배 → 진입 차단")
        return {"verdict": "BUY_BLOCKED", "trace": trace}
    if llm_dir > 0:
        trace.append("전 게이트 통과 → 진입 허용")
        return {"verdict": "BUY_OK", "trace": trace}
    trace.append("LLM 방향이 buy가 아님 → 진입 보류")
    return {"verdict": "BUY_BLOCKED", "trace": trace}


async def audit_candidate(
    client,
    symbol: str,
    quant: dict,
    *,
    held: bool = False,
    pnl_pct: float | None = None,
    earnings_in_days: float | None = None,
    k: int = 3,
    temperature: float = 0.7,
    deadline: float | None = None,
) -> dict:
    """K회 샘플링 감사: 다수결 방향 + 최악치(min) 기대순익 + FBPA 괴리를 묶는다.

    deadline(time.monotonic 기준)이 주어지면 첫 샘플 이후 남은 예산이 없을 때 추가
    샘플링을 건너뛰고 이미 받은 카드로 판정한다 (최소 1회는 항상 시도).
    """
    messages = build_audit_prompt(
        symbol, quant, held=held, pnl_pct=pnl_pct, earnings_in_days=earnings_in_days
    )
    cards: list[dict] = []
    for index in range(max(1, k)):
        if index > 0 and deadline is not None and time.monotonic() >= deadline:
            break
        try:
            cards.append(await client.chat_json(messages, temperature=temperature))
        except Exception:
            continue
    if not cards:
        return {"abstain": True, "direction": "abstain", "cards": []}

    counts: dict[str, int] = {}
    for card in cards:
        counts[card["direction"]] = counts.get(card["direction"], 0) + 1
    direction = max(counts, key=lambda d: counts[d])
    representative = next(c for c in cards if c["direction"] == direction)
    gaps = fbpa_gaps(
        representative["fact_score"],
        representative["belief_score"],
        quant.get("rs_20d_pct"),
    )
    return {
        "abstain": False,
        "direction": direction,
        "confidence": representative["confidence"],
        "fact_score": representative["fact_score"],
        "belief_score": representative["belief_score"],
        "min_expected_net": min(c["min_expected_net"] for c in cards),
        "gaps": gaps,
        "risks": representative["risks"],
        "cards": cards,
    }


def apply_hybrid_scores(scores: list[dict], audits: dict[str, dict]) -> list[dict]:
    """감사 결과를 하이브리드 섀도용 스코어 사본에 반영한다 (원본 불변)."""
    adjusted: list[dict] = []
    for score in scores:
        item = dict(score)
        audit = audits.get(item["symbol"])
        if audit and not audit.get("abstain"):
            verdict = audit.get("ir_verdict")
            if verdict == "BUY_BLOCKED":
                item["prob"] = 0.0
                item["exp_ret"] = -1.0
                item["hybrid_blocked"] = "BUY_BLOCKED"
            elif verdict == "SELL_OK":
                item["prob"] = 0.0
                item["exp_ret"] = -0.05
                item["weak_streak"] = 3
                item["hybrid_blocked"] = "SELL_OK"
        adjusted.append(item)
    return adjusted


def llm_gate_enabled() -> bool:
    return os.environ.get("LIVE_PAPER_LLM_GATE", "").strip() == "1"
