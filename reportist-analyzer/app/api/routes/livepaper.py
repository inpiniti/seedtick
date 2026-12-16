"""실전 데이터 섀도 모의투자 상태/수동 실행 API. 실제 주문은 내지 않는다."""
from __future__ import annotations

import asyncio
import os

from fastapi import APIRouter, Header, HTTPException

from app.domains.livepaper.service import livepaper_service
from app.domains.timing.errors import AiModelUnavailableError

router = APIRouter(prefix="/api/livepaper", tags=["livepaper"])


@router.get("/status", summary="섀도 모의투자 상태 조회")
async def livepaper_status() -> dict:
    return livepaper_service.status()


@router.post("/run", summary="섀도 모의투자 1회 수동 실행(백그라운드)")
async def livepaper_run(x_livepaper_token: str | None = Header(default=None)) -> dict:
    token = os.environ.get("LIVE_PAPER_TOKEN", "").strip()
    if token and x_livepaper_token != token:
        raise HTTPException(status_code=401, detail="토큰이 올바르지 않아요.")
    try:
        livepaper_service._model_available()  # 사전 점검: 없으면 즉시 503
        from app.domains.timing import ai_player

        ai_player.ensure_available()
    except AiModelUnavailableError as exc:
        raise HTTPException(status_code=503, detail=exc.message) from exc
    if livepaper_service._running:
        return {"status": "skipped", "reason": "already_running"}
    asyncio.create_task(livepaper_service.run_once(manual=True))
    return {"status": "started"}
