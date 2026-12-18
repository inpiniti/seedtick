"""타이밍 게임용 LLM 감사 게이트 (livepaper Phase 3 게이트의 게임판).

퀀트(OLD31+R2G)가 매 틱 판정하되, BUY/SELL 후보가 나온 봉에서만 게이트웨이 LLM
감사와 결정론 IR(FBPA 괴리·Credo·sign_agree)을 거쳐 최종 실행 여부를 정한다.

봉 주기(1~5초)에 맞춘 제약:
- 감사 모델은 TIMING_LLM_MODEL로 고정한다 (기본 opencode/muse-ember-1.1-free, 빈 값이면 게이트웨이 deep-judge 자동 라우팅).
- 감사 호출은 결정 후보에서만 1회(k=1), 타임아웃 TIMING_LLM_TIMEOUT_SECONDS(기본 60초, 상한 60초).
  실측(HF 게이트웨이 deep-judge) 성공 응답이 15~17초, 실패 시 게이트웨이 중단이 약 19초라
  4초로는 전부 기권됐다. 후보 봉에서만 호출하므로 자동 모드의 짧은 지연은 감수한다.
- 타임아웃·실패·기권이면 퀀트 단독 판정을 그대로 따른다 (ABSTAIN).
- 같은 커서 반복 폴링은 (round, cursor, entry) 키 감사 캐시를 재사용한다.
- 게임은 종목·날짜 비공개가 전제라 프롬프트에 실제 심볼/날짜를 넣지 않고
  퀀트 지표만 익명 종목으로 전달한다. 실적 가드는 블라인드라 중립(None)으로 둔다.
- 손절(-8%)·익절(+25%)·60봉 만료 하드 매도는 LLM이 막지 않는다.

기본 OFF(env TIMING_LLM_GATE=1 일 때만). 게이트웨이 미설정 시에도 퀀트만으로 동작한다.
"""
from __future__ import annotations

import asyncio
import logging
import os

from app.config.settings import settings
from app.domains.livepaper.llm_gate import GatewayAuditClient, audit_candidate, ir_decide
from app.domains.timing import ai_player

logger = logging.getLogger(__name__)

ANON_SYMBOL = "비공개 종목"
DEFAULT_TIMEOUT_SECONDS = 60.0

# (round, cursor, entry_idx) -> 감사 결과 dict. ai_player 캐시와 같은 상한 정책.
_audit_cache: dict[str, dict] = {}


def reset_cache_for_tests() -> None:
    _audit_cache.clear()


def enabled() -> bool:
    # 프로세스 env(HF Space Variables)가 있으면 우선하고, 없으면 .env/.env.local 설정값(settings)을 본다.
    raw = os.environ.get("TIMING_LLM_GATE")
    if raw is not None:
        return raw.strip() == "1"
    return str(settings.TIMING_LLM_GATE).strip() == "1"


def timeout_seconds() -> float:
    raw = os.environ.get("TIMING_LLM_TIMEOUT_SECONDS", "").strip()
    if raw:
        try:
            value = float(raw)
        except ValueError:
            value = DEFAULT_TIMEOUT_SECONDS
    else:
        value = float(settings.TIMING_LLM_TIMEOUT_SECONDS)
    return min(60.0, max(0.5, value))


def audit_model() -> str | None:
    """감사 모델 고정값. 프로세스 env가 있으면 우선하고, 빈 값이면 자동 라우팅(None)."""
    raw = os.environ.get("TIMING_LLM_MODEL")
    value = raw.strip() if raw is not None else str(settings.TIMING_LLM_MODEL).strip()
    return value or None


def is_hard_sell(pnl_pct: float | None, held_bars: int) -> bool:
    """손절·익절·만료 하드 매도 여부 (policy_action의 hard_sell과 동일 조건)."""
    return (
        (pnl_pct is not None and pnl_pct <= ai_player.STOP_LOSS_PCT)
        or (pnl_pct is not None and pnl_pct >= ai_player.TAKE_PROFIT_PCT)
        or held_bars >= ai_player.MAX_HOLD_BARS
    )


def apply_verdict(action: str, verdict: str, hard_sell: bool = False) -> str:
    """IR 판정으로 퀀트 행동을 강등할지 정한다 (순수 함수).

    BUY_BLOCKED면 매수를 WAIT로, 보유 중 HOLD(패닉 매도 차단)면 매도를 WAIT로 내린다.
    하드 매도는 판정과 무관하게 그대로 실행한다.
    """
    if action == "SELL" and hard_sell:
        return action
    if action == "BUY" and verdict == "BUY_BLOCKED":
        return "WAIT"
    if action == "SELL" and verdict == "HOLD":
        return "WAIT"
    return action


def _abstain(trace: list[str]) -> dict:
    return {"verdict": "ABSTAIN", "trace": trace, "direction": "abstain", "abstain": True}


async def audit_decision(
    *,
    quant: dict,
    held: bool,
    pnl_pct: float | None,
    buy_threshold: float,
    cache_key: str,
) -> dict:
    """결정 후보 1건에 대해 LLM 감사+IR을 실행한다. 절대 예외를 던지지 않는다.

    반환: {"verdict", "trace", "direction", "abstain"}. 실패·타임아웃·기권은 ABSTAIN.
    """
    cached = _audit_cache.get(cache_key)
    if cached is not None:
        return dict(cached)
    budget = timeout_seconds()
    try:
        client = GatewayAuditClient(timeout=budget, model=audit_model())
        audit = await asyncio.wait_for(
            audit_candidate(
                client,
                ANON_SYMBOL,
                quant,
                held=held,
                pnl_pct=pnl_pct,
                earnings_in_days=None,
                k=1,
            ),
            timeout=budget,
        )
        ir = ir_decide(
            quant,
            audit,
            buy_threshold=buy_threshold,
            earnings_in_days=None,
            held=held,
        )
        result = {
            "verdict": str(ir.get("verdict", "ABSTAIN")),
            "trace": [str(x) for x in (ir.get("trace") or [])][:4],
            "direction": audit.get("direction"),
            "abstain": bool(audit.get("abstain")),
        }
    except TimeoutError:
        logger.warning("[timing-llm-gate] 감사 %.1f초 초과, 퀀트 단독으로 계속합니다", budget)
        result = _abstain(["LLM 감사 타임아웃 → 퀀트 단독 판정 유지"])
    except Exception:
        logger.exception("[timing-llm-gate] 감사 실패, 퀀트 단독으로 계속합니다")
        result = _abstain(["LLM 감사 실패 → 퀀트 단독 판정 유지"])
    if len(_audit_cache) > 64:
        _audit_cache.clear()
    _audit_cache[cache_key] = dict(result)
    return result
