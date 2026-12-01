"""Stock Tools API 응답 모델 (Pydantic v2)."""

from typing import Any

from pydantic import BaseModel, Field


class ToolDefinition(BaseModel):
    """MCP 매니페스트에 노출되는 개별 도구 정의."""

    name: str
    endpoint: str
    description: str
    parameters: dict[str, Any] = Field(default_factory=dict)


class ToolManifestResponse(BaseModel):
    """도구 목록 응답."""

    version: str = "1.0"
    tools: list[ToolDefinition] = Field(default_factory=list)


class SymbolResolution(BaseModel):
    """종목명/코드 → Yahoo 심볼 해석 결과."""

    query: str
    symbol: str  # 000660.KS / NVDA
    market: str  # KR | US
    name: str
    current_price: float | None = None
    change_rate: float | None = None
    available: bool = True
    note: str = ""


class IndexQuote(BaseModel):
    """시장 지수 시세."""

    symbol: str
    name: str
    price: float | None = None
    change_rate: float | None = None


class MarketRegimeResponse(BaseModel):
    """국내/해외 시장 시황 요약."""

    market: str
    indices: list[IndexQuote] = Field(default_factory=list)
    tone: str = "보합"  # 상승 / 하락 / 보합
    summary: str = ""
    available: bool = True


class NewsItem(BaseModel):
    """종목 관련 뉴스 아이템."""

    title: str
    publisher: str = ""
    published_at: str = ""
    link: str = ""
    excerpt: str = ""


class CatalystsResponse(BaseModel):
    """뉴스 기반 상승 재료/키워드 응답."""

    symbol: str
    news: list[NewsItem] = Field(default_factory=list)
    keywords: list[str] = Field(default_factory=list)
    freshness: str = ""
    available: bool = True


class IntradayResponse(BaseModel):
    """일중(5m) 갭·ORB·수급·캔들 응답."""

    symbol: str
    interval: str = "5m"
    gap_pct: float | None = None
    orb: dict[str, Any] = Field(default_factory=dict)  # high/low/broken...
    rvol: float | None = None
    turnover: float | None = None
    upper_wick_ratio: float | None = None
    flow: dict[str, Any] = Field(default_factory=dict)  # foreign/institution net etc.
    candles: list[dict[str, Any]] = Field(default_factory=list)
    available: bool = True
    note: str = ""


class TechnicalsResponse(BaseModel):
    """이평선 정렬·지지/저항·RR 등 기술적 수준 응답."""

    symbol: str
    base_candle: bool = False
    ma_alignment: str = ""
    vwap: float | None = None
    supports: list[float] = Field(default_factory=list)
    resistances: list[float] = Field(default_factory=list)
    rr: float | None = None
    last_close: float | None = None
    available: bool = True


class RiskResponse(BaseModel):
    """시총·부채·현금·실적 발표·뉴스 경고 등 리스크 응답."""

    symbol: str
    market_cap: float | None = None
    operating_income: str = ""
    debt: float | None = None
    cash: float | None = None
    next_earnings: str = ""
    warnings: list[str] = Field(default_factory=list)
    available: bool = True


class MoverCandidate(BaseModel):
    """주도주 후보 종목의 등락·거래대금·재료 점수."""

    symbol: str
    name: str
    change_rate: float | None = None
    turnover: float | None = None
    has_news: bool = False
    score: float = 0.0
    reason: str = ""


class TopPick(BaseModel):
    """종합 점수 1위 주도주."""

    symbol: str
    name: str
    market: str
    change_rate: float | None = None
    reason: str = ""


class HotMoversResponse(BaseModel):
    """시장별 주도주 탐색 응답."""

    market: str
    candidates: list[MoverCandidate] = Field(default_factory=list)
    topPick: TopPick | None = None
    available: bool = True
    summary: str = ""
