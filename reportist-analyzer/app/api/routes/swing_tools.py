"""AI Swing Committee 23개 결정론적 도구 및 일일 배치 스냅샷 API 라우트."""

from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Query

from app.api.deps import require_admin
from app.domains.stock_tools.swing_models import (
    AgentAccuracyResponse,
    BatchSnapshotResponse,
    ChartPatternsResponse,
    DistributionFtdResponse,
    EventCatalystsResponse,
    FundamentalGrowthResponse,
    GuruConsensusResponse,
    HoldingHealthResponse,
    IndexStageResponse,
    MaAndCandlesResponse,
    MacroCalendarResponse,
    MacroRegimeResponse,
    MarketBreadthResponse,
    PerformanceMetricsResponse,
    PortfolioStateResponse,
    PositionSizingRequest,
    PositionSizingResponse,
    RecentDecisionsResponse,
    SectorRotationResponse,
    SentimentVolatilityResponse,
    SwingLevelsResponse,
    SwingScanResponse,
    SwingToolDefinition,
    SwingToolManifestResponse,
    TradeJournalResponse,
    TradeRiskRewardRequest,
    TradeRiskRewardResponse,
    VolumeSupplyResponse,
)
from app.domains.stock_tools.swing_service import SwingToolsService

router = APIRouter(prefix="/api/tools/swing", tags=["swing-tools"])

_SWING_TOOLS_MANIFEST: tuple[tuple[str, str, str, str, str], ...] = (
    ("get_index_stage", "/api/tools/swing/market/stage", "GET", "market", "지수 추세 및 주가 4단계 조회"),
    ("get_distribution_and_ftd", "/api/tools/swing/market/distribution", "GET", "market", "25거래일 분배일 및 팔로스루 데이(FTD) 탐지"),
    ("get_market_breadth", "/api/tools/swing/market/breadth", "GET", "market", "유니버스 이평 상회율·신고가/신저가 시장폭 조회"),
    ("get_macro_regime", "/api/tools/swing/market/macro", "GET", "market", "미국채 금리·달러인덱스·USD/KRW·크레딧 스프레드 조회"),
    ("get_macro_calendar", "/api/tools/swing/market/calendar", "GET", "market", "향후 FOMC·NFP·CPI·PCE 거시 일정 조회"),
    ("get_sentiment_volatility", "/api/tools/swing/market/sentiment", "GET", "market", "VIX·기간구조·공포탐욕 합성 심리 지수 조회"),
    ("get_sector_rotation", "/api/tools/swing/sectors", "GET", "discovery", "11개 섹터 ETF 상대강도 및 주도 섹터 순위 조회"),
    ("scan_swing_candidates", "/api/tools/swing/scan", "GET", "discovery", "트렌드 템플릿·고유모멘텀 기반 스윙 후보 스캔"),
    ("get_chart_patterns", "/api/tools/swing/stock/{symbol}/patterns", "GET", "review", "VCP·컵위드핸들·플랫베이스 패턴 및 피벗 조회"),
    ("get_ma_and_candles", "/api/tools/swing/stock/{symbol}/ma-candles", "GET", "review", "일봉/주봉 이평 배열·수렴도·최근 캔들 맥점 조회"),
    ("get_swing_levels", "/api/tools/swing/stock/{symbol}/levels", "GET", "review", "20/60일 박스·ATR·기준봉·지지/저항선 조회"),
    ("get_volume_supply", "/api/tools/swing/stock/{symbol}/volume", "GET", "review", "거래량 마름·포켓 피봇·매집/분배 비율 조회"),
    ("get_fundamental_growth", "/api/tools/swing/stock/{symbol}/fundamentals", "GET", "review", "분기 EPS/매출 YoY 성장률·ROE·부채비율 조회"),
    ("get_guru_consensus", "/api/tools/swing/stock/{symbol}/guru", "GET", "review", "Seedtick 13인 거장 리포트 및 DataRoma 합의 조회"),
    ("get_event_catalysts", "/api/tools/swing/stock/{symbol}/events", "GET", "review", "어닝 캘린더 블랙아웃·최신 뉴스·악재 키워드 조회"),
    ("calc_trade_risk_reward", "/api/tools/swing/calc/risk-reward", "POST", "risk", "-8% 상한 손절가·추격 금지·손익비(R:R) 계산"),
    ("get_portfolio_state", "/api/tools/swing/portfolio/state", "GET", "risk", "Supabase 동기화된 계좌 잔고·보유 종목 스냅샷 조회"),
    ("calc_position_sizing", "/api/tools/swing/calc/sizing", "POST", "risk", "계절 밴드 클램핑·섹터/종목 상한 기반 포지션 사이징"),
    ("get_holding_health", "/api/tools/swing/holding/{symbol}/health", "GET", "risk", "보유 종목 MFE/MAE·이평 이탈·클라이맥스 점검"),
    ("get_recent_decisions", "/api/tools/swing/history/decisions", "GET", "decision", "최근 N일 SwingPlan 계절 판정 및 번복 횟수 조회"),
    ("get_performance_metrics", "/api/tools/swing/history/performance", "GET", "decision", "최근 기간 수익률·승률·평균 R배수·벤치마크 비교"),
    ("get_trade_journal", "/api/tools/swing/journal/trades", "GET", "decision", "청산/보유 매매 일지 및 R배수 복기 데이터 조회"),
    ("get_agent_accuracy_report", "/api/tools/swing/journal/agent-accuracy", "GET", "decision", "동물별 우호/경계 적중 통계 조회"),
)


def _check_symbol(symbol: str) -> str:
    clean = (symbol or "").strip()
    if not clean:
        raise HTTPException(status_code=400, detail="유효한 종목 심볼이 필요합니다.")
    return clean


def _parse_focus_sectors(values: list[str] | None) -> list[str]:
    if not values:
        return []
    out: list[str] = []
    for raw in values:
        for part in raw.split(","):
            trimmed = part.strip()
            if trimmed:
                out.append(trimmed)
    return out


@router.get(
    "/manifest",
    response_model=SwingToolManifestResponse,
    summary="AI 스윙 위원회 23개 결정론적 도구 매니페스트 조회",
)
async def get_swing_tool_manifest() -> SwingToolManifestResponse:
    return SwingToolManifestResponse(
        tools=[
            SwingToolDefinition(
                name=name,
                endpoint=endpoint,
                method=method,  # type: ignore[arg-type]
                desk=desk,  # type: ignore[arg-type]
                description=desc,
            )
            for name, endpoint, method, desk, desc in _SWING_TOOLS_MANIFEST
        ]
    )


# ── Desk A: 시장 국면 (6종) ────────────────────────────────────────
@router.get("/market/stage", response_model=IndexStageResponse, summary="지수 4단계 추세 조회")
async def get_index_stage(
    market: str = Query("US", pattern="^(KR|US)$", description="시장 구분 (US | KR)"),
) -> IndexStageResponse:
    return await SwingToolsService().get_index_stage(market)


@router.get(
    "/market/distribution",
    response_model=DistributionFtdResponse,
    summary="25거래일 분배일 및 팔로스루 데이 탐지",
)
async def get_distribution_and_ftd(
    market: str = Query("US", pattern="^(KR|US)$", description="시장 구분 (US | KR)"),
) -> DistributionFtdResponse:
    return await SwingToolsService().get_distribution_and_ftd(market)


@router.get("/market/breadth", response_model=MarketBreadthResponse, summary="시장폭(Breadth) 조회")
async def get_market_breadth(
    market: str = Query("US", pattern="^(KR|US)$", description="시장 구분 (US | KR)"),
) -> MarketBreadthResponse:
    return await SwingToolsService().get_market_breadth(market)


@router.get("/market/macro", response_model=MacroRegimeResponse, summary="거시 금리·달러·환율·신용 스프레드 조회")
async def get_macro_regime() -> MacroRegimeResponse:
    return await SwingToolsService().get_macro_regime()


@router.get("/market/calendar", response_model=MacroCalendarResponse, summary="향후 거시 이벤트 일정 조회")
async def get_macro_calendar(
    days: int = Query(10, ge=1, le=90, description="조회 기간(일)"),
) -> MacroCalendarResponse:
    return await SwingToolsService().get_macro_calendar(days)


@router.get(
    "/market/sentiment",
    response_model=SentimentVolatilityResponse,
    summary="VIX·기간구조·공포탐욕 심리 조회",
)
async def get_sentiment_volatility(
    market: str = Query("US", pattern="^(KR|US)$", description="시장 구분 (US | KR)"),
) -> SentimentVolatilityResponse:
    return await SwingToolsService().get_sentiment_volatility(market)


# ── Desk B: 섹터·후보 발굴 (2종) ───────────────────────────────────
@router.get("/sectors", response_model=SectorRotationResponse, summary="11개 섹터 ETF 순환 강도 조회")
async def get_sector_rotation(
    market: str = Query("US", pattern="^(KR|US)$", description="시장 구분 (US | KR)"),
) -> SectorRotationResponse:
    return await SwingToolsService().get_sector_rotation(market)


@router.get("/scan", response_model=SwingScanResponse, summary="스윙 후보 종목 횡단면 스캔")
async def scan_swing_candidates(
    market: str = Query("US", pattern="^(KR|US)$", description="시장 구분 (US | KR)"),
    season: str = Query(
        "THAW",
        pattern="^(ICE_AGE|THAW|BOOM|PULLBACK)$",
        description="시장 4계절 (ICE_AGE | THAW | BOOM | PULLBACK)",
    ),
    focus_sectors: Annotated[list[str] | None, Query(description="집중 섹터 목록")] = None,
    limit: int = Query(12, ge=1, le=50, description="반환 후보 최대 개수"),
) -> SwingScanResponse:
    return await SwingToolsService().scan_swing_candidates(
        market=market,
        season=season,
        focus_sectors=_parse_focus_sectors(focus_sectors),
        limit=limit,
    )


# ── Desk C: 종목 정밀 심사 (7종) ───────────────────────────────────
@router.get(
    "/stock/{symbol}/patterns",
    response_model=ChartPatternsResponse,
    summary="종목 VCP/컵위드핸들/플랫베이스 차트 패턴 탐지",
)
async def get_chart_patterns(symbol: str) -> ChartPatternsResponse:
    return await SwingToolsService().get_chart_patterns(_check_symbol(symbol))


@router.get(
    "/stock/{symbol}/ma-candles",
    response_model=MaAndCandlesResponse,
    summary="종목 일봉·주봉 이동평균 배열 및 최근 캔들 신호 조회",
)
async def get_ma_and_candles(symbol: str) -> MaAndCandlesResponse:
    return await SwingToolsService().get_ma_and_candles(_check_symbol(symbol))


@router.get(
    "/stock/{symbol}/levels",
    response_model=SwingLevelsResponse,
    summary="종목 박스권·ATR·기준봉·지지/저항선 조회",
)
async def get_swing_levels(symbol: str) -> SwingLevelsResponse:
    return await SwingToolsService().get_swing_levels(_check_symbol(symbol))


@router.get(
    "/stock/{symbol}/volume",
    response_model=VolumeSupplyResponse,
    summary="종목 거래량 마름·포켓 피봇·매집/분배 수급 조회",
)
async def get_volume_supply(symbol: str) -> VolumeSupplyResponse:
    return await SwingToolsService().get_volume_supply(_check_symbol(symbol))


@router.get(
    "/stock/{symbol}/fundamentals",
    response_model=FundamentalGrowthResponse,
    summary="종목 분기 EPS/매출 성장률 및 재무 건전성 조회",
)
async def get_fundamental_growth(symbol: str) -> FundamentalGrowthResponse:
    return await SwingToolsService().get_fundamental_growth(_check_symbol(symbol))


@router.get(
    "/stock/{symbol}/guru",
    response_model=GuruConsensusResponse,
    summary="Seedtick 13인 거장 및 DataRoma 보유 합의 조회",
)
async def get_guru_consensus(symbol: str) -> GuruConsensusResponse:
    return await SwingToolsService().get_guru_consensus(_check_symbol(symbol))


@router.get(
    "/stock/{symbol}/events",
    response_model=EventCatalystsResponse,
    summary="종목 어닝 블랙아웃·뉴스·악재 공시 키워드 조회",
)
async def get_event_catalysts(symbol: str) -> EventCatalystsResponse:
    return await SwingToolsService().get_event_catalysts(_check_symbol(symbol))


# ── Desk D: 리스크·운용 (4종) ──────────────────────────────────────
@router.post(
    "/calc/risk-reward",
    response_model=TradeRiskRewardResponse,
    summary="진입가 기반 손절선(-8% 상한)·추격 한도·손익비 계산",
)
async def calc_trade_risk_reward(req: TradeRiskRewardRequest) -> TradeRiskRewardResponse:
    return SwingToolsService().calc_trade_risk_reward(req)


@router.get(
    "/portfolio/state",
    response_model=PortfolioStateResponse,
    summary="Supabase 동기화된 계좌 잔고·보유 종목 스냅샷 조회",
)
async def get_portfolio_state(
    account_id: str = Query("default", description="계좌 식별자"),
) -> PortfolioStateResponse:
    return await SwingToolsService().get_portfolio_state(account_id)


@router.post(
    "/calc/sizing",
    response_model=PositionSizingResponse,
    summary="계절별 비중 밴드 및 역변동성 포지션 사이징 계산",
)
async def calc_position_sizing(req: PositionSizingRequest) -> PositionSizingResponse:
    return SwingToolsService().calc_position_sizing(req)


@router.get(
    "/holding/{symbol}/health",
    response_model=HoldingHealthResponse,
    summary="보유 종목 MFE/MAE·이평 이탈·트레일링 스톱 점검",
)
async def get_holding_health(
    symbol: str,
    entry_price: float = Query(..., gt=0, description="평균 매수 단가"),
    entry_date: str = Query("", description="진입 일자 (YYYY-MM-DD)"),
) -> HoldingHealthResponse:
    return await SwingToolsService().get_holding_health(
        _check_symbol(symbol), entry_price=entry_price, entry_date=entry_date
    )


# ── Desk E: 심의 이력·복기 (4종) ───────────────────────────────────
@router.get(
    "/history/decisions",
    response_model=RecentDecisionsResponse,
    summary="최근 N일 SwingPlan 계절 판정 및 번복 이력 조회",
)
async def get_recent_decisions(
    days: int = Query(10, ge=1, le=180, description="조회 기간(일)"),
) -> RecentDecisionsResponse:
    return await SwingToolsService().get_recent_decisions(days)


@router.get(
    "/history/performance",
    response_model=PerformanceMetricsResponse,
    summary="최근 기간 실전/섀도 성과 지표 및 벤치마크 비교",
)
async def get_performance_metrics(
    days: int = Query(30, ge=1, le=365, description="조회 기간(일)"),
) -> PerformanceMetricsResponse:
    return await SwingToolsService().get_performance_metrics(days)


@router.get(
    "/journal/trades",
    response_model=TradeJournalResponse,
    summary="청산/보유 매매 일지 조회",
)
async def get_trade_journal(
    days: int = Query(14, ge=1, le=365, description="조회 기간(일)"),
) -> TradeJournalResponse:
    return await SwingToolsService().get_trade_journal(days)


@router.get(
    "/journal/agent-accuracy",
    response_model=AgentAccuracyResponse,
    summary="동물별 심의 판정 통계 조회",
)
async def get_agent_accuracy_report(
    days: int = Query(30, ge=1, le=365, description="조회 기간(일)"),
) -> AgentAccuracyResponse:
    return await SwingToolsService().get_agent_accuracy_report(days)


# ── 일일 배치 스냅샷 실행 (관리자 전용) ────────────────────────────
@router.post(
    "/batch/snapshot",
    response_model=BatchSnapshotResponse,
    summary="일일 시장폭·섹터·후보 배치 스냅샷 계산 및 Supabase 저장 (관리자 전용)",
)
async def run_swing_snapshot_batch(
    _admin: Annotated[dict, Depends(require_admin)],
    market: str = Query("US", pattern="^(KR|US)$", description="시장 구분 (US | KR)"),
    max_symbols: int = Query(90, ge=5, le=200, description="배치 대상 최대 종목 수"),
) -> BatchSnapshotResponse:
    return await SwingToolsService().run_daily_snapshot_batch(
        market=market, max_symbols=max_symbols
    )
