"""타이밍 연습 API 라우트.

모의 매수·매도만 사용하며 브로커/주문 발주는 일체 없다 (docs/rules/safety-rules.md).
비즈니스 로직은 TimingService에만 둔다.
"""
from fastapi import APIRouter, HTTPException

from app.domains.timing.models import (
    BenchmarkResponse,
    DecisionRequest,
    RoundCreated,
    RoundRequest,
    ViewResponse,
)
from app.domains.timing.service import timing_service

router = APIRouter(prefix="/api/timing", tags=["timing"])


@router.get(
    "/benchmark",
    response_model=BenchmarkResponse,
    summary="S&P 500 10년 상승률 (최종 승패 기준)",
)
async def get_benchmark() -> BenchmarkResponse:
    try:
        return await timing_service.benchmark()
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"벤치마크를 불러오지 못했어요: {exc}") from exc


@router.post("/rounds", response_model=RoundCreated, summary="타이밍 연습 라운드 시작 (과거 봉만 제공)")
async def create_round(request: RoundRequest | None = None) -> RoundCreated:
    try:
        interval = request.interval if request else "5m"
        mode = request.mode if request else "1s"
        capital_krw = request.capital_krw if request else None
        return await timing_service.create_round(
            interval=interval, capital_krw=capital_krw, mode=mode
        )
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"라운드를 만들지 못했어요: {exc}") from exc


@router.post(
    "/rounds/{round_id}/advance",
    response_model=ViewResponse,
    summary="수동 모드에서 다음 봉 직접 진행",
)
async def advance_round(round_id: str) -> ViewResponse:
    try:
        return timing_service.advance(round_id)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.get("/rounds/{round_id}/view", response_model=ViewResponse, summary="서버 시계 기준 새 봉 조회")
async def view_round(round_id: str) -> ViewResponse:
    try:
        return timing_service.view(round_id)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post(
    "/rounds/{round_id}/decision",
    response_model=ViewResponse,
    summary="매수·매도·패스 결정 (매도·패스 시에만 해답 공개)",
)
async def decide_round(round_id: str, request: DecisionRequest) -> ViewResponse:
    try:
        return timing_service.decide(round_id, request.action)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc
