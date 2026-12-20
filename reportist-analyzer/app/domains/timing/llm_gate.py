"""타이밍 게임용 LLM 감사 게이트 (livepaper Phase 3 게이트의 게임판).

퀀트(OLD31+R2G)가 매 틱 판정하되, BUY/SELL 후보가 나온 봉에서만 게이트웨이 LLM
감사와 타이밍 전용 결정론 IR(거부권 veto: LLM sell·FBPA 과열·최악 기대순익)을 거쳐
최종 실행 여부를 정한다. livepaper처럼 LLM의 buy 확인을 요구하지 않는다.

봉 주기(1~5초)에 맞춘 제약:
- 감사 모델은 기본으로 게이트웨이 /v1/models를 하루 한 번 조회해 최고 성능 모델을 자동 선택한다
  (TIMING_LLM_MODEL을 넣으면 그 모델로 고정, 조회 실패 시 마지막 선택/폴백 모델 유지).
- 감사 호출은 결정 후보에서만 K회 샘플링(기본 K=3, TIMING_LLM_K로 조정), 타임아웃
  TIMING_LLM_TIMEOUT_SECONDS(기본 60초, 상한 60초). 남은 예산이 부족하면 샘플 수를 줄인다.
- 보유 중이고 퀀트가 아직 WAIT이지만 약신호가 연속(PROACTIVE_WEAK_STREAK)일 때도
  선제 점검한다. IR이 SELL_OK를 낼 때만 매도로 올리고, 나머지(HOLD·기권)는 WAIT 유지.
- 타임아웃·실패·기권이면 퀀트 단독 판정을 그대로 따른다 (ABSTAIN).
- 같은 커서 반복 폴링은 (round, cursor, entry) 키 감사 캐시를 재사용한다.
- 게임은 종목·날짜 비공개가 전제라 프롬프트에 실제 심볼/날짜를 넣지 않고
  퀀트 지표·구간 시퀀스만 익명 종목으로 전달한다. 실적 가드는 블라인드라 중립(None)으로 둔다.
- 손절(-8%)·익절(+25%)·60봉 만료·흐름 꺾임 이익 보호 하드 매도는 LLM이 막지 않는다.

기본 OFF(env TIMING_LLM_GATE=1 일 때만). 게이트웨이 미설정 시에도 퀀트만으로 동작한다.
"""
from __future__ import annotations

import asyncio
import logging
import os
import re
import time

import httpx

from app.config.settings import settings
from app.domains.livepaper.llm_gate import (
    ROUNDTRIP_COST,
    GatewayAuditClient,
    audit_candidate,
)
from app.domains.timing import ai_player

logger = logging.getLogger(__name__)

ANON_SYMBOL = "비공개 종목"
DEFAULT_TIMEOUT_SECONDS = 60.0
# 감사 1건당 샘플 수 상한 (기본 K=3은 settings.TIMING_LLM_K).
# K=3 다수결 + 최악 기대순익 히스테리시스(논문 IR)를 복원한다.
MAX_SAMPLES = 5
# 결정론 IR 판정까지 남겨둘 시간 비율 (남은 예산이 부족하면 추가 샘플을 건너뛴다).
SAMPLE_DEADLINE_RATIO = 0.7
# 보유 중 퀀트가 WAIT이어도 선제 점검하는 약신호 연속 봉 수.
PROACTIVE_WEAK_STREAK = 2
# 타이밍 게임은 퀀트(OLD31+R2G)가 주도하고 LLM은 거부권만 갖는다 (livepaper의
# "LLM buy 필수" 게이트를 쓰면 퀀트 매수의 대부분이 막혀 AI 플레이어가 논다).
VETO_OVERHEAT_HYPE = 0.4
VETO_MIN_EXPECTED_NET = -ROUNDTRIP_COST
# /v1/models 조회 실패 시 쓰는 마지막 보루 (실측 동작 확인된 모델).
FALLBACK_AUDIT_MODEL = "opencode/muse-ember-1.1-free"
MODEL_CACHE_TTL_SECONDS = 24 * 60 * 60
_MODEL_FETCH_TIMEOUT_SECONDS = 5.0

# (round, cursor, entry_idx) -> 감사 결과 dict. ai_player 캐시와 같은 상한 정책.
_audit_cache: dict[str, dict] = {}
_model_cache: dict = {"model": None, "fetched_at": 0.0}
# 감사 진행 중인 라운드 집합. 프론트 파이프라이닝으로 같은 라운드 감사가 겹치면
# 무료 모델 동시 호출 제한에 걸려 줄줄이 실패하므로 라운드당 동시 1개로 제한한다.
_inflight_rounds: set[str] = set()


def reset_cache_for_tests() -> None:
    _audit_cache.clear()
    _inflight_rounds.clear()
    _model_cache["model"] = None
    _model_cache["fetched_at"] = 0.0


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


def audit_samples() -> int:
    """감사 1건당 LLM 샘플 수. 프로세스 env(TIMING_LLM_K)가 있으면 우선하고, 없으면 settings."""
    raw = os.environ.get("TIMING_LLM_K", "").strip()
    if raw:
        try:
            number = int(raw)
        except ValueError:
            number = int(settings.TIMING_LLM_K)
    else:
        number = int(settings.TIMING_LLM_K)
    return max(1, min(MAX_SAMPLES, number))


def pinned_model() -> str | None:
    """감사 모델 고정값(TIMING_LLM_MODEL). 프로세스 env가 있으면 우선한다.

    값이 비어 있으면 None을 돌려주고, 호출부는 하루 단위 자동 선택으로 넘어간다.
    """
    raw = os.environ.get("TIMING_LLM_MODEL")
    value = raw.strip() if raw is not None else str(settings.TIMING_LLM_MODEL).strip()
    return value or None


_RPD_QUOTA_RE = re.compile(r"([\d,]+)\s*RPD", re.IGNORECASE)
_EXCLUDED_MODEL_TOKENS = ("toolcall", "tool-call", "guardrail", "content-safety", "tts", "transcribe", "whisper")


def _daily_quota(description: object) -> int | None:
    """모델 설명의 일일 무료 쿼터(RPD)를 뽑는다. 없으면 None."""
    if not isinstance(description, str):
        return None
    match = _RPD_QUOTA_RE.search(description)
    if not match:
        return None
    try:
        return int(match.group(1).replace(",", ""))
    except ValueError:
        return None


def _is_audit_candidate(model: object) -> bool:
    """감사(JSON 판독) 후보로 쓸 수 있는 텍스트 모델인가."""
    if not isinstance(model, dict):
        return False
    model_id = model.get("id")
    if not isinstance(model_id, str) or not model_id.strip():
        return False
    if model.get("isSpeechGenerationModel") or model.get("isTranscriptionModel") or model.get("isImageGenerationModel"):
        return False
    outputs = model.get("outputModalities") or []
    if outputs and "text" not in outputs:
        return False
    inputs = model.get("inputModalities") or ["text"]
    if any(str(x).lower() not in {"text", "image", "video", "application/pdf"} for x in inputs):
        return False
    lowered = model_id.lower()
    if any(token in lowered for token in _EXCLUDED_MODEL_TOKENS):
        return False
    quota = _daily_quota(model.get("description"))
    if quota is not None and quota < 1000:
        return False
    context = model.get("contextLength") or 0
    return not (0 < context < 8192)


def select_best_model(models: list) -> str | None:
    """모델 목록에서 감사에 쓸 최고 성능 모델 id를 고른다 (순수 함수).

    우선순위: 지능지수 → 구조화 출력 지원 → 컨텍스트 크기 → 최신성.
    지능지수가 있는 모델이 하나도 없으면 전체 후보에서 같은 기준으로 고르고,
    구조화 출력 지원 모델이 있으면 그 안에서만 고른다.
    """
    candidates = [m for m in (models or []) if _is_audit_candidate(m)]
    if not candidates:
        return None
    indexed = [m for m in candidates if m.get("intelligenceIndex") is not None]
    pool = indexed or candidates
    structured = [m for m in pool if m.get("supportsStructuredOutput") is True]
    if structured:
        pool = structured

    def rank(m: dict) -> tuple:
        return (
            m.get("intelligenceIndex") or -1,
            m.get("supportsStructuredOutput") is True,
            m.get("contextLength") or 0,
            m.get("created") or 0,
        )

    return str(max(pool, key=rank)["id"])


async def _fetch_gateway_models() -> list:
    """게이트웨이 공개 모델 목록(/v1/models)을 가져온다. 실패 시 예외를 던진다."""
    raw = str(settings.AI_GATEWAY_URL or "").rstrip("/")
    if raw.endswith("/v1/chat/completions"):
        raw = raw[: -len("/v1/chat/completions")].rstrip("/")
    if not raw:
        return []
    headers = {"Accept": "application/json"}
    if settings.AI_GATEWAY_SECRET:
        headers["Authorization"] = f"Bearer {settings.AI_GATEWAY_SECRET}"
    async with httpx.AsyncClient(timeout=_MODEL_FETCH_TIMEOUT_SECONDS) as client:
        resp = await client.get(f"{raw}/v1/models", headers=headers)
        resp.raise_for_status()
        data = resp.json()
    if isinstance(data, dict):
        items = data.get("data") or []
        return items if isinstance(items, list) else []
    return data if isinstance(data, list) else []


async def select_audit_model() -> str:
    """이번 감사에 쓸 모델 id. 고정값이 있으면 그것, 없으면 하루 단위 자동 선택.

    조회 실패 시 마지막 선택(캐시)을 유지하고, 캐시도 없으면 폴백 모델을 쓴다.
    """
    pinned = pinned_model()
    if pinned:
        return pinned
    now = time.monotonic()
    cached = _model_cache.get("model")
    if cached and now - float(_model_cache.get("fetched_at") or 0.0) < MODEL_CACHE_TTL_SECONDS:
        return str(cached)
    chosen: str | None = None
    try:
        chosen = select_best_model(await _fetch_gateway_models())
    except Exception:
        logger.warning("[timing-llm-gate] 모델 목록 조회 실패, 캐시/폴백 모델을 유지합니다")
    _model_cache["fetched_at"] = now
    if chosen:
        _model_cache["model"] = chosen
        logger.info("[timing-llm-gate] 감사 모델 자동 선택: %s", chosen)
        return chosen
    if cached:
        return str(cached)
    return FALLBACK_AUDIT_MODEL


def is_hard_sell(pnl_pct: float | None, held_bars: int, *, profit_protect: bool = False) -> bool:
    """손절·익절·만료·흐름 꺾임 이익 보호 하드 매도 여부 (policy_action의 hard_sell과 동일 조건)."""
    return (
        profit_protect
        or (pnl_pct is not None and pnl_pct <= ai_player.STOP_LOSS_PCT)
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


def proactive_sell_due(
    *,
    holding: bool,
    weak_streak: int,
    held_bars: int,
    pnl_pct: float | None,
) -> bool:
    """보유 중, 퀀트가 아직 WAIT이지만 약신호가 연속일 때 선제 LLM 점검을 할지 정한다.

    최소 보유 봉을 넘겼고 하드 매도(손절·익절·만료)가 아닐 때만 대상이다.
    """
    if not holding:
        return False
    if int(weak_streak) < PROACTIVE_WEAK_STREAK:
        return False
    if int(held_bars) < ai_player.MIN_HOLD_BARS:
        return False
    return not is_hard_sell(pnl_pct, held_bars)


def apply_proactive_verdict(action: str, verdict: str) -> str:
    """선제 점검 결과가 SELL_OK일 때만 WAIT를 SELL로 올린다 (HOLD·기권·차단은 WAIT 유지)."""
    if action == "WAIT" and verdict == "SELL_OK":
        return "SELL"
    return action


def _direction_sign(direction: str) -> int:
    return {"buy": 1, "sell": -1}.get(direction, 0)


def timing_ir_decide(quant: dict, audit: dict | None, *, held: bool) -> dict:
    """타이밍 게임용 결정론 IR (거부권 전용). 반환: {verdict, trace[]}.

    livepaper `ir_decide`는 LLM buy 확인 + 최악 기대순익 > 비용 2배를 요구하지만,
    타이밍 게임에서는 퀀트가 매수 후보를 냈을 때 LLM은 다음 사유로만 거부권을 쓴다:
    - LLM 방향이 sell
    - FBPA 과열 (delta_hype > 0.4)
    - 최악 기대순익 <= -왕복비용
    LLM hold/abstain·중립은 퀀트 매수를 허용한다. 보유 중 매도는 퀀트가 매도 후보를
    냈을 때만 SELL_OK(펀더멘털 훼손 확인)나 HOLD(패닉 매도 차단)를 판정한다.
    """
    trace: list[str] = []
    if audit is None or audit.get("abstain"):
        trace.append("LLM 감사 기권/실패 → 퀀트 단독 판정 유지")
        return {"verdict": "ABSTAIN", "trace": trace}

    llm_dir = _direction_sign(str(audit.get("direction", "")))
    gaps = audit.get("gaps") or {}
    if held:
        if llm_dir < 0 and float(audit.get("fact_score", 0.0)) < 0.4:
            trace.append("보유 종목 펀더멘털 훼손 확인 (fact_score<0.4) → 매도 허용")
            return {"verdict": "SELL_OK", "trace": trace}
        if llm_dir < 0:
            trace.append("LLM 매도 의견이나 팩트 훼손 미확인 → 패닉 매도 차단 (Credo)")
            return {"verdict": "HOLD", "trace": trace}
        trace.append("LLM 매도 의견 없음 → 매도 차단 (HOLD)")
        return {"verdict": "HOLD", "trace": trace}

    # 신규 진입 거부권 체인: 하나라도 걸리면 퀀트 BUY를 막는다.
    if llm_dir < 0:
        trace.append("LLM 매도 의견 → 신규 진입 거부 (veto)")
        return {"verdict": "BUY_BLOCKED", "trace": trace}
    delta_hype = float(gaps.get("delta_hype", 0.0))
    if delta_hype > VETO_OVERHEAT_HYPE:
        trace.append(f"FBPA 과열(delta_hype={delta_hype}) → 추격 차단 (veto)")
        return {"verdict": "BUY_BLOCKED", "trace": trace}
    min_expected_net = float(audit.get("min_expected_net", 0.0))
    if min_expected_net <= VETO_MIN_EXPECTED_NET:
        trace.append(
            f"최악 기대순익({min_expected_net:.4f}) <= -왕복비용({-VETO_MIN_EXPECTED_NET:.4f}) → 진입 거부 (veto)"
        )
        return {"verdict": "BUY_BLOCKED", "trace": trace}
    trace.append("LLM 거부권 없음 → 퀀트 진입 허용")
    return {"verdict": "BUY_OK", "trace": trace}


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

    `buy_threshold`는 호출부 호환용으로 남긴다 (거부권 전용 IR은 임계값 비교를 하지 않는다).
    반환: {"verdict", "trace", "direction", "abstain"}. 실패·타임아웃·기권은 ABSTAIN.
    """
    cached = _audit_cache.get(cache_key)
    if cached is not None:
        return dict(cached)
    round_id = cache_key.split(":", 1)[0]
    if round_id in _inflight_rounds:
        # 같은 라운드 감사가 이미 도는 중. 겹쳐 부르지 말고 퀀트 판정을 그대로 쓴다 (캐시하지 않음).
        return _abstain(["동일 라운드 감사 진행 중 → 퀀트 단독 판정 유지"])
    _inflight_rounds.add(round_id)
    budget = timeout_seconds()
    started = time.monotonic()
    try:
        client = GatewayAuditClient(timeout=budget, model=await select_audit_model())
        audit = await asyncio.wait_for(
            audit_candidate(
                client,
                ANON_SYMBOL,
                quant,
                held=held,
                pnl_pct=pnl_pct,
                earnings_in_days=None,
                k=audit_samples(),
                deadline=started + budget * SAMPLE_DEADLINE_RATIO,
            ),
            timeout=budget,
        )
        ir = timing_ir_decide(
            quant,
            audit,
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
    finally:
        _inflight_rounds.discard(round_id)
    # 실패·타임아웃 기권은 캐시하지 않는다. 같은 커서를 다시 폴링하면 그때 재시도한다.
    if not result.get("abstain"):
        if len(_audit_cache) > 64:
            _audit_cache.clear()
        _audit_cache[cache_key] = dict(result)
    return result
