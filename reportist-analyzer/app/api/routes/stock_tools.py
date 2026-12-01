"""Stock Tools API Route — MCP 스타일 종목 분석 도구 엔드포인트."""

from fastapi import APIRouter, HTTPException, Query

from app.domains.stock_tools.models import (
    CatalystsResponse,
    HotMoversResponse,
    IntradayResponse,
    MarketRegimeResponse,
    RiskResponse,
    SymbolResolution,
    TechnicalsResponse,
    ToolDefinition,
    ToolManifestResponse,
)
from app.domains.stock_tools.service import StockToolsService

router = APIRouter(prefix="/api/tools", tags=["stock-tools"])


def _manifest() -> ToolManifestResponse:
    return ToolManifestResponse(
        tools=[
            ToolDefinition(
                name="resolve_symbol",
                endpoint="/api/tools/stock/resolve",
                description="종목명·종목코드·티커를 Yahoo 심볼과 시장(KR/US)로 해석합니다.",
                parameters={
                    "type": "object",
                    "properties": {
                        "q": {"type": "string", "description": "종목명, 6자리 코드 또는 티커"}
                    },
                    "required": ["q"],
                },
            ),
            ToolDefinition(
                name="get_market_regime",
                endpoint="/api/tools/market/regime",
                description="국내/해외 주요 지수 등락률로 시장 흐름(상승·하락·보합)을 요약합니다.",
                parameters={
                    "type": "object",
                    "properties": {
                        "market": {"type": "string", "enum": ["KR", "US"], "default": "KR"}
                    },
                },
            ),
            ToolDefinition(
                name="get_hot_movers",
                endpoint="/api/tools/market/hot-movers",
                description="등락률·거래대금·뉴스 재료를 종합해 시장별 주도주 후보와 1순위를 알려줍니다.",
                parameters={
                    "type": "object",
                    "properties": {
                        "market": {"type": "string", "enum": ["KR", "US"], "default": "KR"}
                    },
                },
            ),
            ToolDefinition(
                name="get_catalysts",
                endpoint="/api/tools/stock/{symbol}/catalysts",
                description="최신 뉴스 5건과 주요 키워드로 상승 재료와 신선도를 알려줍니다.",
                parameters={
                    "type": "object",
                    "properties": {"symbol": {"type": "string", "description": "종목 심볼"}},
                    "required": ["symbol"],
                },
            ),
            ToolDefinition(
                name="get_intraday_flow",
                endpoint="/api/tools/stock/{symbol}/intraday",
                description="5분봉 기반 갭, 오픈 레인지(ORB), 거래량·상단 꼬리·외인/기관 수급을 제공합니다.",
                parameters={
                    "type": "object",
                    "properties": {"symbol": {"type": "string", "description": "종목 심볼"}},
                    "required": ["symbol"],
                },
            ),
            ToolDefinition(
                name="get_technical_levels",
                endpoint="/api/tools/stock/{symbol}/technicals",
                description="이동평균 정렬, 지지·저항선, 손익비(RR), 장대양봉 여부를 계산합니다.",
                parameters={
                    "type": "object",
                    "properties": {"symbol": {"type": "string", "description": "종목 심볼"}},
                    "required": ["symbol"],
                },
            ),
            ToolDefinition(
                name="get_fundamental_risks",
                endpoint="/api/tools/stock/{symbol}/risk",
                description="시총·부채·현금·영업이익과 뉴스상 리스크 키워드를 정리합니다.",
                parameters={
                    "type": "object",
                    "properties": {"symbol": {"type": "string", "description": "종목 심볼"}},
                    "required": ["symbol"],
                },
            ),
        ]
    )


def _check_symbol(symbol: str) -> str:
    clean = (symbol or "").strip()
    if not clean:
        raise HTTPException(status_code=400, detail="유효한 종목 심볼이 필요합니다.")
    return clean


@router.get("/manifest", response_model=ToolManifestResponse, summary="사용 가능한 주식 도구 매니페스트 조회")
async def get_tool_manifest():
    return _manifest()


@router.get("/stock/resolve", response_model=SymbolResolution, summary="종목명·코드·티커를 심볼로 해석")
async def resolve_symbol(q: str = Query(..., min_length=1, description="종목명, 6자리 코드 또는 티커")):
    if not q.strip():
        raise HTTPException(status_code=400, detail="검색어를 입력해 주세요.")
    try:
        return await StockToolsService().resolve(q)
    except Exception as e:
        raise HTTPException(status_code=502, detail=f"종목 해석 실패: {e}") from e


@router.get(
    "/market/hot-movers",
    response_model=HotMoversResponse,
    summary="시장별 주도주(급등·거래대금·재료) 탐색",
)
async def get_hot_movers(
    market: str = Query("KR", pattern="^(KR|US)$", description="시장 구분 (KR | US)"),
):
    try:
        return await StockToolsService().hot_movers(market)
    except Exception as e:
        raise HTTPException(status_code=502, detail=f"주도주 조회 실패: {e}") from e


@router.get("/market/regime", response_model=MarketRegimeResponse, summary="국내·해외 시장 시황 요약 조회")
async def get_market_regime(
    market: str = Query("KR", pattern="^(KR|US)$", description="시장 구분 (KR | US)"),
):
    try:
        return await StockToolsService().market_regime(market)
    except Exception as e:
        raise HTTPException(status_code=502, detail=f"시황 조회 실패: {e}") from e


@router.get(
    "/stock/{symbol}/catalysts",
    response_model=CatalystsResponse,
    summary="종목 뉴스 재료·키워드 조회",
)
async def get_catalysts(symbol: str):
    target = _check_symbol(symbol)
    try:
        return await StockToolsService().catalysts(target)
    except Exception as e:
        raise HTTPException(status_code=502, detail=f"[{target}] 재료 조회 실패: {e}") from e


@router.get(
    "/stock/{symbol}/intraday",
    response_model=IntradayResponse,
    summary="종목 일중 갭·ORB·수급 조회",
)
async def get_intraday(symbol: str):
    target = _check_symbol(symbol)
    try:
        return await StockToolsService().intraday(target)
    except Exception as e:
        raise HTTPException(status_code=502, detail=f"[{target}] 일중 조회 실패: {e}") from e


@router.get(
    "/stock/{symbol}/technicals",
    response_model=TechnicalsResponse,
    summary="종목 이동평균·지지저항·손익비 조회",
)
async def get_technicals(symbol: str):
    target = _check_symbol(symbol)
    try:
        return await StockToolsService().technicals(target)
    except Exception as e:
        raise HTTPException(status_code=502, detail=f"[{target}] 기술적 지표 조회 실패: {e}") from e


@router.get("/stock/{symbol}/risk", response_model=RiskResponse, summary="종목 펀더멘털 리스크 조회")
async def get_risk(symbol: str):
    target = _check_symbol(symbol)
    try:
        return await StockToolsService().risks(target)
    except Exception as e:
        raise HTTPException(status_code=502, detail=f"[{target}] 리스크 조회 실패: {e}") from e
