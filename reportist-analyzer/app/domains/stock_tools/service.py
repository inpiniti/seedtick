"""StockToolsService: 종목 해석·시황·재료·일중 수급·기술적 수준·리스크 도구 서비스.

모든 외부 네트워크 호출은 메서드 내부의 짧은 수명 ``httpx.AsyncClient`` 또는 기존
ChartService/DataPackBuilder 헬퍼를 통해 수행하며, 실패해도 라우트까지 예외를 전파하지 않는다.
"""

import asyncio
import logging
import re
from collections import Counter
from datetime import datetime, timedelta
from typing import Any

import httpx

from app.domains.report.datapack_builder import (
    UA,
    Y1,
    DataPackBuilder,
    _parse_naver_money,
    _parse_naver_num,
)
from app.domains.screener.chart_service import ChartService, normalize_yahoo_ticker
from app.domains.stock_tools.models import (
    CatalystsResponse,
    HotMoversResponse,
    IndexQuote,
    IntradayResponse,
    MarketRegimeResponse,
    MoverCandidate,
    NewsItem,
    RiskResponse,
    SymbolResolution,
    TechnicalsResponse,
    TopPick,
)

logger = logging.getLogger("stock_tools")

# 자주 쓰는 한글 종목명 →code/ticker (네트워크 없이 즉시 해석 가능한 범위)
_KOREAN_ALIASES: dict[str, str] = {
    "하이닉스": "000660",
    "sk하이닉스": "000660",
    "에스케이하이닉스": "000660",
    "삼성전자": "005930",
    "삼성전자우": "005935",
    "현대차": "005380",
    "네이버": "035420",
    "카카오": "035720",
    "lg에너지솔루션": "373220",
    "테슬라": "TSLA",
    "엔비디아": "NVDA",
    "애플": "AAPL",
    "마이크로소프트": "MSFT",
    "구글": "GOOGL",
    "알파벳": "GOOGL",
    "아마존": "AMZN",
    "메타": "META",
}

_INDEX_SYMBOLS: dict[str, list[tuple[str, str]]] = {
    "KR": [("^KS11", "코스피"), ("^KQ11", "코스닥")],
    "US": [("^GSPC", "S&P500"), ("^IXIC", "나스닥"), ("^DJI", "다우존스")],
}

# 스크리너 응답이 없을 때 사용하는 작고 결정적인 시드 유니버스
_US_MOVER_SEEDS = ["NVDA", "TSLA", "AAPL", "MSFT", "AMD", "AMZN", "META", "GOOGL"]

_KR_MOVER_UNIVERSE: list[tuple[str, str]] = [
    ("000660", "SK하이닉스"),
    ("005930", "삼성전자"),
    ("005935", "삼성전자우"),
    ("005380", "현대차"),
    ("035420", "NAVER"),
    ("035720", "카카오"),
    ("373220", "LG에너지솔루션"),
    ("000270", "기아"),
    ("012330", "현대모비스"),
    ("068270", "셀트리온"),
    ("051910", "LG화학"),
    ("006400", "삼성SDI"),
]

_KEYWORD_STOPWORDS = {
    "the", "a", "an", "of", "in", "on", "for", "to", "with", "and", "is", "are",
    "will", "by", "from", "at", "as", "its", "it", "this", "that", "be", "has",
    "have", "new", "news", "after", "before", "vs", "관련", "기자", "주식", "증시",
    "종목", "장중", "오늘", "내일", "올해", "지난해", "대비", "전년", "최대", "신규",
    "산업", "회사", "주가", "상승", "하락", "보합", "시장", "투자", "증권", "리포트",
}

_RISK_KEYWORDS = ("유상증자", "전환사채", "CB", "관리종목", "감사", "횡령", "적자", "실적 shock")


def _as_float(value: Any) -> float | None:
    """Yahoo 숫자 배열/메타의 결측치·문자열을 안전하게 float로 변환."""
    if value is None:
        return None
    try:
        return float(value)
    except (TypeError, ValueError):
        return None


def _text(value: Any, limit: int = 160) -> str:
    return str(value).strip()[:limit] if value is not None else ""


def _is_kr_code(value: str) -> bool:
    return value.isdigit() and len(value) == 6


def _naver_totals(naver_data: dict | None) -> dict[str, str]:
    """네이버 integration 응답의 totalInfos를 code→value dict로 변환."""
    totals: dict[str, str] = {}
    if not isinstance(naver_data, dict):
        return totals
    for item in naver_data.get("totalInfos") or []:
        if isinstance(item, dict) and item.get("code"):
            totals[str(item["code"])] = str(item.get("value") or "")
    return totals


def _risk_warnings(titles: list[str]) -> list[str]:
    """뉴스 제목에서 위험 키워드를 추출 (대소문자 무시, 중복 제거)."""
    joined = " ".join(titles)
    lowered = joined.lower()
    warnings: list[str] = []
    for keyword in _RISK_KEYWORDS:
        if keyword == "CB":
            hit = re.search(r"\bcb\b", lowered) is not None
        elif keyword == "실적 shock":
            hit = ("실적 shock" in lowered or "실적쇼크" in lowered or "어닝 쇼크" in lowered)
        else:
            hit = keyword in joined
        if hit and keyword not in warnings:
            warnings.append(keyword)
    return warnings


def _extract_keywords(titles: list[str]) -> list[str]:
    """제목에서 한글/영문 주요 토큰 빈도를 세어 상위 5개를 반환."""
    counts: Counter[str] = Counter()
    for title in titles:
        for token in re.findall(r"[가-힣]{2,6}", title):
            if token not in _KEYWORD_STOPWORDS:
                counts[token] += 1
        for token in re.findall(r"[A-Za-z][A-Za-z0-9\-]*", title):
            cleaned = token.strip("-")
            low = cleaned.lower()
            if low in _KEYWORD_STOPWORDS or len(cleaned) < 2:
                continue
            if cleaned.isupper() or (cleaned[0].isupper() and len(cleaned) >= 3):
                counts[cleaned] += 1
    return [word for word, _ in counts.most_common(5)]


class StockToolsService:
    """MCP 스타일 종목 도구 서비스 (네트워크 실패 시에도 항상 응답 모델 반환)."""

    def __init__(self) -> None:
        # 클라이언트는 메서드별 async with로 짧게 생성한다 (장기 커넥션 없음).
        pass

    @staticmethod
    def _parse_chart(raw: dict | None) -> tuple[list[dict[str, Any]], dict[str, Any]]:
        """Yahoo chart 원본 JSON → (캔들 dict 리스트, meta)."""
        result = ((raw or {}).get("chart", {}).get("result") or [{}])[0]
        meta = result.get("meta") or {}
        timestamps = result.get("timestamp") or []
        quote = (((result.get("indicators") or {}).get("quote")) or [{}])[0]
        opens = quote.get("open") or []
        highs = quote.get("high") or []
        lows = quote.get("low") or []
        closes = quote.get("close") or []
        volumes = quote.get("volume") or []

        candles: list[dict[str, Any]] = []
        for i, ts in enumerate(timestamps):
            o = _as_float(opens[i]) if i < len(opens) else None
            h = _as_float(highs[i]) if i < len(highs) else None
            low = _as_float(lows[i]) if i < len(lows) else None
            c = _as_float(closes[i]) if i < len(closes) else None
            if o is None or h is None or low is None or c is None:
                continue
            try:
                time_str = datetime.fromtimestamp(float(ts)).strftime("%Y-%m-%d %H:%M")
            except (TypeError, ValueError, OSError):
                time_str = str(ts)
            candles.append({
                "time": time_str,
                "open": o,
                "high": h,
                "low": low,
                "close": c,
                "volume": int(_as_float(volumes[i]) or 0) if i < len(volumes) else 0,
            })
        return candles, meta

    # ── 1. 종목 해석 ────────────────────────────────────────────────
    async def resolve(self, query: str) -> SymbolResolution:
        raw_query = (query or "").strip()
        if not raw_query:
            return SymbolResolution(
                query=raw_query,
                symbol="",
                market="",
                name="",
                available=False,
                note="검색어를 입력해 주세요.",
            )

        term = _KOREAN_ALIASES.get(raw_query, raw_query)
        try:
            if _is_kr_code(term):
                return await self._resolve_kr(raw_query, term)
            if term.isascii():
                return SymbolResolution(
                    query=raw_query,
                    symbol=normalize_yahoo_ticker(term.upper()),
                    market="US",
                    name=raw_query,
                )
            return await self._resolve_search(raw_query, term)
        except Exception as e:
            logger.warning(f"[stock-tools] resolve 실패(query={raw_query}): {e}")
            if _is_kr_code(term):
                return SymbolResolution(
                    query=raw_query,
                    symbol=f"{term}.KS",
                    market="KR",
                    name=raw_query,
                    available=False,
                    note="종목 해석 중 오류가 발생했습니다.",
                )
            if term.isascii():
                return SymbolResolution(
                    query=raw_query,
                    symbol=normalize_yahoo_ticker(term.upper()),
                    market="US",
                    name=raw_query,
                    available=False,
                    note="종목 해석 중 오류가 발생했습니다.",
                )
            return SymbolResolution(
                query=raw_query,
                symbol="",
                market="",
                name=raw_query,
                available=False,
                note="종목을 찾지 못했습니다. 다른 검색어를 입력해 주세요.",
            )

    async def _resolve_kr(self, query: str, code: str) -> SymbolResolution:
        symbol = f"{code}.KS"
        name = query
        price: float | None = None
        change: float | None = None
        naver_data: dict | None = None

        try:
            async with httpx.AsyncClient(timeout=8.0, headers={"User-Agent": UA}) as client:
                builder = DataPackBuilder()
                naver_data = await builder._fetch_naver_stock(client, code)
                if naver_data:
                    name = str(naver_data.get("stockName") or query).strip() or query
                    totals = _naver_totals(naver_data)
                    raw_price = (
                        totals.get("currentPrice")
                        or totals.get("price")
                        or naver_data.get("currentPrice")
                    )
                    price = _parse_naver_num(raw_price)
                    change = _parse_naver_num(
                        totals.get("fluctuationsRatio") or totals.get("changeRate")
                    )
                symbol = await builder._resolve_symbol(client, code, naver_data=naver_data)
        except Exception as e:
            logger.warning(f"[stock-tools] 네이버 종목 해석 실패({code}): {e}")

        if price is None or change is None:
            try:
                raw = await ChartService().fetch_raw_yahoo_chart(symbol, "1d", "1d")
                result = (raw.get("chart", {}).get("result") or [{}])[0]
                meta = result.get("meta") or {}
                if price is None:
                    price = _as_float(meta.get("regularMarketPrice"))
                prev = _as_float(meta.get("chartPreviousClose") or meta.get("previousClose"))
                if change is None and price is not None and prev:
                    change = round((price - prev) / prev * 100, 2)
            except Exception as e:
                logger.warning(f"[stock-tools] Yahoo 시세 보완 실패({symbol}): {e}")

        return SymbolResolution(
            query=query,
            symbol=symbol,
            market="KR",
            name=name,
            current_price=price,
            change_rate=change,
        )

    async def _resolve_search(self, query: str, term: str) -> SymbolResolution:
        try:
            async with httpx.AsyncClient(timeout=8.0, headers={"User-Agent": UA}) as client:
                res = await client.get(
                    f"{Y1}/v1/finance/search",
                    params={"q": term, "quotesCount": 8, "newsCount": 0},
                    headers={"User-Agent": UA},
                )
                if res.status_code == 200:
                    for quote in res.json().get("quotes") or []:
                        symbol = str(quote.get("symbol") or "").strip()
                        if not symbol:
                            continue
                        quote_type = str(quote.get("quoteType") or "").upper()
                        if quote_type and quote_type != "EQUITY":
                            continue
                        market = (
                            "KR"
                            if symbol.endswith((".KS", ".KQ")) or _is_kr_code(symbol)
                            else "US"
                        )
                        name = str(
                            quote.get("shortname") or quote.get("longname") or query
                        ).strip()
                        return SymbolResolution(query=query, symbol=symbol, market=market, name=name)
        except Exception as e:
            logger.warning(f"[stock-tools] Yahoo 검색 실패(term={term}): {e}")
        return SymbolResolution(
            query=query,
            symbol="",
            market="",
            name=query,
            available=False,
            note="종목을 찾지 못했습니다. 다른 검색어를 입력해 주세요.",
        )

    # ── 2. 시장 시황 ────────────────────────────────────────────────
    async def market_regime(self, market: str) -> MarketRegimeResponse:
        market_name = (market or "KR").upper()
        symbols = _INDEX_SYMBOLS.get(market_name, _INDEX_SYMBOLS["KR"])

        async def _one(symbol: str, name: str) -> tuple[IndexQuote, bool]:
            try:
                raw = await ChartService().fetch_raw_yahoo_chart(symbol, "5d", "1d")
                candles, _meta = self._parse_chart(raw)
                closes = [c["close"] for c in candles if c["close"] is not None]
                price = closes[-1] if closes else None
                change = None
                if len(closes) >= 2 and closes[-2]:
                    change = round((closes[-1] - closes[-2]) / closes[-2] * 100, 2)
                return IndexQuote(symbol=symbol, name=name, price=price, change_rate=change), True
            except Exception as e:
                logger.warning(f"[stock-tools] 지수 조회 실패({symbol}): {e}")
                return IndexQuote(symbol=symbol, name=name), False

        outcomes = await asyncio.gather(*[_one(s, n) for s, n in symbols])
        indices = [quote for quote, _ in outcomes]
        if not any(ok for _, ok in outcomes):
            return MarketRegimeResponse(
                market=market_name,
                indices=[],
                summary="시황 데이터를 가져오지 못했습니다.",
                available=False,
            )

        rates = [(idx.name, idx.change_rate) for idx in indices if idx.change_rate is not None]
        up = sum(1 for _, rate in rates if rate > 0)
        down = sum(1 for _, rate in rates if rate < 0)
        tone = "상승" if up > down and up > 0 else "하락" if down > up and down > 0 else "보합"
        label = "상승장" if tone == "상승" else "하락장" if tone == "하락" else "혼조장"
        parts = [
            f"{name} {rate:+.1f}%" if rate is not None else f"{name} N/A"
            for name, rate in rates
        ]
        summary = f"{', '.join(parts)} — {label}" if parts else "시황 데이터가 제한적입니다."
        return MarketRegimeResponse(market=market_name, indices=indices, tone=tone, summary=summary)

    # ── 3. 뉴스 재료 ────────────────────────────────────────────────
    async def catalysts(self, symbol: str) -> CatalystsResponse:
        resolved = await self.resolve(symbol)
        target = resolved.symbol or symbol
        news: list[NewsItem] = []
        try:
            async with httpx.AsyncClient(timeout=8.0, headers={"User-Agent": UA}) as client:
                raw = await DataPackBuilder()._fetch_news(
                    client,
                    symbol,
                    yahoo_symbol=resolved.symbol or None,
                    company_name=resolved.name or None,
                )
            seen: set[str] = set()
            for item in raw or []:
                if not isinstance(item, dict):
                    continue
                title = _text(item.get("title"), 160)
                link = _text(item.get("link"), 300)
                key = (link or title).lower()
                if not key or key in seen:
                    continue
                seen.add(key)
                news.append(
                    NewsItem(
                        title=title,
                        publisher=_text(item.get("publisher"), 80),
                        published_at=_text(item.get("published_at"), 40),
                        link=link,
                        excerpt=_text(item.get("excerpt"), 160),
                    )
                )
                if len(news) >= 5:
                    break
        except Exception as e:
            logger.warning(f"[stock-tools] 뉴스 수집 실패({target}): {e}")

        today = datetime.now().strftime("%Y-%m-%d")
        week_ago = (datetime.now() - timedelta(days=7)).strftime("%Y-%m-%d")
        dates = [
            match.group(0)
            for item in news
            if (match := re.search(r"\d{4}-\d{2}-\d{2}", item.published_at))
        ]
        if today in dates:
            freshness = "당일"
        elif any(week_ago <= d <= today for d in dates):
            freshness = "최근 1주일"
        elif dates:
            freshness = "오래된 재료"
        else:
            freshness = "재료 없음"

        return CatalystsResponse(
            symbol=target,
            news=news,
            keywords=_extract_keywords([item.title for item in news]),
            freshness=freshness,
            available=resolved.available,
        )

    # ── 4. 일중 갭/ORB/수급 ─────────────────────────────────────────
    async def intraday(self, symbol: str) -> IntradayResponse:
        resolved = await self.resolve(symbol)
        target = resolved.symbol or symbol
        raw: dict | None = None
        for range_period in ("1d", "5d"):
            try:
                raw = await ChartService().fetch_raw_yahoo_chart(target, range_period, "5m")
                if raw and (raw.get("chart", {}).get("result") or []):
                    break
            except Exception as e:
                logger.warning(f"[stock-tools] 일중 차트 조회 실패({target}, {range_period}): {e}")
                raw = None

        if not raw or not (raw.get("chart", {}).get("result") or []):
            return IntradayResponse(
                symbol=target,
                available=False,
                note="일중 차트 데이터를 가져오지 못했습니다.",
            )

        candles, meta = self._parse_chart(raw)
        candles = candles[-80:]
        if not candles:
            return IntradayResponse(
                symbol=target,
                available=False,
                note="유효한 일중 캔들이 없습니다.",
            )

        prev_close = _as_float(meta.get("chartPreviousClose") or meta.get("previousClose"))
        gap_pct = None
        if prev_close and prev_close > 0:
            gap_pct = round((candles[0]["open"] - prev_close) / prev_close * 100, 2)

        orb_bars = candles[:12]
        later = candles[12:]
        orb_high = max(bar["high"] for bar in orb_bars)
        orb_low = min(bar["low"] for bar in orb_bars)
        orb = {
            "high": round(orb_high, 2),
            "low": round(orb_low, 2),
            "range_pct": (
                round((orb_high - orb_low) / orb_low * 100, 2) if orb_low > 0 else None
            ),
            "broken_high": any(bar["high"] > orb_high for bar in later),
            "broken_low": any(bar["low"] < orb_low for bar in later),
        }

        turnover = round(sum(bar["close"] * bar["volume"] for bar in candles), 2)
        avg_volume = sum(bar["volume"] for bar in candles) / len(candles)
        rvol = round(candles[-1]["volume"] / avg_volume, 2) if avg_volume > 0 else None
        wick_ratios: list[float] = []
        for bar in candles:
            span = bar["high"] - bar["low"]
            if span > 0:
                wick_ratios.append((bar["high"] - max(bar["open"], bar["close"])) / span)

        flow: dict[str, Any]
        if target.endswith((".KS", ".KQ")):
            try:
                async with httpx.AsyncClient(timeout=8.0, headers={"User-Agent": UA}) as client:
                    naver_data = await DataPackBuilder()._fetch_naver_stock(client, target)
                totals = _naver_totals(naver_data)
                flow = {
                    "foreign_rate": totals.get("foreignRate") or "",
                    "foreign_volume": _parse_naver_num(totals.get("foreignVolume")),
                    "institution_volume": _parse_naver_num(totals.get("institutionVolume")),
                }
            except Exception as e:
                logger.warning(f"[stock-tools] 수급 조회 실패({target}): {e}")
                flow = {"note": "수급 데이터를 가져오지 못했습니다."}
        else:
            flow = {"note": "해외 종목은 외인/기관 수급 미제공"}

        return IntradayResponse(
            symbol=target,
            gap_pct=gap_pct,
            orb=orb,
            rvol=rvol,
            turnover=turnover,
            upper_wick_ratio=round(sum(wick_ratios) / len(wick_ratios), 4)
            if wick_ratios
            else None,
            flow=flow,
            candles=candles,
        )

    # ── 5. 기술적 수준 ──────────────────────────────────────────────
    async def technicals(self, symbol: str) -> TechnicalsResponse:
        resolved = await self.resolve(symbol)
        target = resolved.symbol or symbol
        candles: list[dict[str, Any]] = []
        meta: dict[str, Any] = {}

        try:
            chart = await ChartService().get_stock_chart(target, "3mo", "1d")
            candles = [
                {
                    "time": item.time,
                    "open": float(item.open),
                    "high": float(item.high),
                    "low": float(item.low),
                    "close": float(item.close),
                    "volume": int(item.volume or 0),
                }
                for item in chart.candles
            ]
        except Exception as e:
            logger.warning(f"[stock-tools] 일봉 조회 실패({target}), 원본 폴백: {e}")
            try:
                raw = await ChartService().fetch_raw_yahoo_chart(target, "3mo", "1d")
                candles, meta = self._parse_chart(raw)
            except Exception as fallback_error:
                logger.warning(f"[stock-tools] 원본 차트 폴백 실패({target}): {fallback_error}")

        if not candles:
            return TechnicalsResponse(symbol=target, available=False)

        closes = [bar["close"] for bar in candles]
        highs = [bar["high"] for bar in candles]
        lows = [bar["low"] for bar in candles]
        last_close = closes[-1]

        def _ma(period: int) -> float | None:
            if len(closes) < period:
                return None
            return sum(closes[-period:]) / period

        ma5, ma20, ma60 = _ma(5), _ma(20), _ma(60)
        if ma5 is not None and ma20 is not None and ma60 is not None:
            if ma5 > ma20 > ma60:
                ma_alignment = "정배열"
            elif ma5 < ma20 < ma60:
                ma_alignment = "역배열"
            else:
                ma_alignment = "혼재"
        else:
            ma_alignment = "혼재"

        recent = candles[-40:]
        avg_body = sum(abs(bar["close"] - bar["open"]) for bar in recent) / len(recent)
        avg_volume = sum(bar["volume"] for bar in recent) / len(recent)
        base_candle = any(
            bar["close"] > bar["open"]
            and (bar["close"] - bar["open"]) >= 2 * avg_body
            and bar["volume"] >= 1.8 * avg_volume
            for bar in recent
        )

        supports = sorted(
            {
                round(value, 2)
                for value in (min(lows[-20:]), ma20, ma60)
                if value is not None and value < last_close
            },
            reverse=True,
        )
        high52 = _as_float(meta.get("fiftyTwoWeekHigh"))
        resistance_candidates: list[float] = [max(highs[-20:])]
        if high52 is not None and high52 > last_close:
            resistance_candidates.append(high52)
        resistances = sorted(
            {round(value, 2) for value in resistance_candidates if value > last_close}
        )

        rr = None
        if supports and resistances:
            risk = last_close - max(supports)
            reward = min(resistances) - last_close
            if risk > 0 and reward > 0:
                rr = round(reward / risk, 2)

        return TechnicalsResponse(
            symbol=target,
            base_candle=base_candle,
            ma_alignment=ma_alignment,
            supports=supports,
            resistances=resistances,
            rr=rr,
            last_close=round(last_close, 2),
        )

    # ── 6. 펀더멘털 리스크 ──────────────────────────────────────────
    async def risks(self, symbol: str) -> RiskResponse:
        resolved = await self.resolve(symbol)
        target = resolved.symbol or symbol
        is_kr = target.endswith((".KS", ".KQ")) or _is_kr_code(target)
        titles: list[str] = []
        naver_data: dict | None = None

        try:
            async with httpx.AsyncClient(timeout=8.0, headers={"User-Agent": UA}) as client:
                news_items = await DataPackBuilder()._fetch_news(
                    client,
                    symbol,
                    yahoo_symbol=resolved.symbol or None,
                    company_name=resolved.name or None,
                )
                for item in news_items or []:
                    if isinstance(item, dict) and item.get("title"):
                        titles.append(_text(item["title"], 300))
                if is_kr:
                    naver_data = await DataPackBuilder()._fetch_naver_stock(client, target)
        except Exception as e:
            logger.warning(f"[stock-tools] 리스크 수집 실패({target}): {e}")

        response = RiskResponse(
            symbol=target,
            warnings=_risk_warnings(titles),
            available=resolved.available,
            operating_income="정보 없음",
            next_earnings="정보 없음",
        )

        if is_kr:
            totals = _naver_totals(naver_data)
            response.market_cap = _parse_naver_money(totals.get("marketValue"))
            response.operating_income = (
                totals.get("operatingIncome") or totals.get("operatingProfit") or "정보 없음"
            )
            response.debt = _parse_naver_money(totals.get("totalDebt") or totals.get("debt"))
            response.cash = _parse_naver_money(totals.get("cash") or totals.get("cashEquivalents"))
            return response

        try:
            raw = await ChartService().fetch_raw_yahoo_chart(target, "1d", "1d")
            result = (raw.get("chart", {}).get("result") or [{}])[0]
            meta = result.get("meta") or {}
            response.market_cap = _as_float(meta.get("marketCap"))
        except Exception as e:
            logger.warning(f"[stock-tools] 해외 시총 조회 실패({target}): {e}")

        try:
            from app.domains.stock_tools.swing_macro import (
                extract_yfinance_earnings_and_fundamentals,
            )

            extra = await asyncio.to_thread(extract_yfinance_earnings_and_fundamentals, target)
            if extra.get("next_earnings_date"):
                response.next_earnings = str(extra["next_earnings_date"])
            if extra.get("operating_margin_pct") is not None:
                response.operating_income = f"영업이익률 {extra['operating_margin_pct']:.1f}%"
        except Exception as e:
            logger.debug(f"[stock-tools] 해외 실적일 조회 실패({target}): {e}")

        return response

    # ── 7. 주도주 탐색 ────────────────────────────────────────────────
    async def hot_movers(self, market: str) -> HotMoversResponse:
        """등락·거래대금·뉴스 재료를 종합해 시장별 주도주 후보를 추린다."""
        market_name = (market or "KR").strip().upper()
        if market_name not in ("KR", "US"):
            market_name = "KR"

        def _unavailable() -> HotMoversResponse:
            return HotMoversResponse(
                market=market_name,
                candidates=[],
                topPick=None,
                available=False,
                summary="주도주 데이터를 가져오지 못했습니다.",
            )

        try:
            if market_name == "US":
                rows = await self._fetch_us_mover_rows()
                if rows:
                    candidates = [
                        item
                        for row in rows
                        if (item := self._mover_from_screener_row(row)) is not None
                    ]
                else:
                    candidates = await self._fetch_seed_movers(_US_MOVER_SEEDS)
            else:
                candidates = await self._fetch_kr_movers()
        except Exception as e:
            logger.warning(f"[stock-tools] 주도주 수집 실패(market={market_name}): {e}")
            return _unavailable()

        # 스크리너의 day_gainers/most_actives 목록이 겹칠 수 있어 심볼 기준으로 중복 제거.
        seen: set[str] = set()
        unique: list[MoverCandidate] = []
        for item in candidates:
            if item.symbol in seen:
                continue
            seen.add(item.symbol)
            unique.append(item)
        candidates = unique

        if not candidates:
            return _unavailable()

        # 뉴스 조회는 등락·거래대금 상위 6개에만 짧게 병렬로 수행한다.
        leaders = sorted(
            candidates,
            key=lambda item: (abs(item.change_rate or 0.0), item.turnover or 0.0),
            reverse=True,
        )[:6]
        news_flags = await asyncio.gather(
            *(self._has_recent_news(item.symbol) for item in leaders),
            return_exceptions=True,
        )
        for item, flag in zip(leaders, news_flags, strict=True):
            item.has_news = flag is True

        max_turnover = max((item.turnover or 0.0) for item in candidates)
        for item in candidates:
            turnover_score = (
                min((item.turnover or 0.0) / max_turnover * 5.0, 5.0)
                if max_turnover > 0
                else 0.0
            )
            item.score = round(
                abs(item.change_rate or 0.0) + (3.0 if item.has_news else 0.0) + turnover_score,
                2,
            )
            item.reason = _mover_reason(item)

        candidates.sort(key=lambda item: item.score, reverse=True)
        top = candidates[0]
        return HotMoversResponse(
            market=market_name,
            candidates=candidates[:6],
            topPick=TopPick(
                symbol=top.symbol,
                name=top.name,
                market=market_name,
                change_rate=top.change_rate,
                reason=top.reason,
            ),
            summary=f"오늘 거래대금·등락·재료를 종합해 {top.name}을 1순위로 뽑았어요.",
        )

    async def _fetch_us_mover_rows(self) -> list[dict[str, Any]]:
        """Yahoo 사전 정의 스크리너(급등주/거래량 상위) 원본 행을 가져온다."""
        try:
            async with httpx.AsyncClient(timeout=8.0, headers={"User-Agent": UA}) as client:
                res = await client.get(
                    f"{Y1}/v1/finance/screener/predefined/saved",
                    params={"scrIds": "day_gainers,most_actives", "count": 12},
                    headers={"User-Agent": UA},
                )
            if res.status_code != 200:
                return []
            payload = res.json()
        except Exception as e:
            logger.warning(f"[stock-tools] 미국 주도주 스크리너 실패: {e}")
            return []

        result = ((payload.get("finance") or {}).get("result") or [{}])[0]
        rows = result.get("rows") or []
        return [row for row in rows if isinstance(row, dict)]

    @staticmethod
    def _mover_from_screener_row(row: dict[str, Any]) -> MoverCandidate | None:
        symbol = str(row.get("symbol") or "").strip()
        if not symbol:
            return None
        name = str(row.get("shortName") or row.get("longName") or symbol).strip()
        volume = _as_float(row.get("regularMarketVolume"))
        price = _as_float(row.get("regularMarketPrice"))
        turnover = round(volume * price, 2) if volume is not None and price is not None else volume
        return MoverCandidate(
            symbol=symbol,
            name=name,
            change_rate=_as_float(row.get("percentchange")),
            turnover=turnover,
        )

    async def _fetch_seed_movers(self, symbols: list[str]) -> list[MoverCandidate]:
        """스크리너 실패 시 소규모 시드 유니버스를 5일 봉으로 직접 평가한다."""
        sem = asyncio.Semaphore(4)

        async def _one(symbol: str) -> MoverCandidate | None:
            async with sem:
                try:
                    raw = await ChartService().fetch_raw_yahoo_chart(symbol, "5d", "1d")
                except Exception as e:
                    logger.warning(f"[stock-tools] 주도주 시드 차트 실패({symbol}): {e}")
                    return None
            candles, _meta = self._parse_chart(raw)
            return self._mover_from_candles(symbol, symbol, candles)

        outcomes = await asyncio.gather(*(_one(symbol) for symbol in symbols))
        return [item for item in outcomes if item is not None]

    async def _fetch_kr_movers(self) -> list[MoverCandidate]:
        """국내 대표 유니버스 12종목의 5일 봉을 동시성 4로 조회한다."""
        sem = asyncio.Semaphore(4)

        async def _one(code: str, name: str) -> MoverCandidate | None:
            async with sem:
                try:
                    raw = await ChartService().fetch_raw_yahoo_chart(code, "5d", "1d")
                except Exception as e:
                    logger.warning(f"[stock-tools] 국내 주도주 차트 실패({code}): {e}")
                    return None
            candles, _meta = self._parse_chart(raw)
            return self._mover_from_candles(f"{code}.KS", name, candles)

        outcomes = await asyncio.gather(*(_one(code, name) for code, name in _KR_MOVER_UNIVERSE))
        return [item for item in outcomes if item is not None]

    @staticmethod
    def _mover_from_candles(
        symbol: str, name: str, candles: list[dict[str, Any]]
    ) -> MoverCandidate | None:
        valid = [bar for bar in candles if bar.get("close") is not None]
        if len(valid) < 2 or not valid[-2]["close"]:
            return None
        prev_close, last_close = valid[-2]["close"], valid[-1]["close"]
        change = round((last_close - prev_close) / prev_close * 100, 2)
        turnover = round(last_close * valid[-1]["volume"], 2) if valid[-1].get("volume") else None
        return MoverCandidate(symbol=symbol, name=name, change_rate=change, turnover=turnover)

    async def _has_recent_news(self, symbol: str) -> bool:
        """뉴스 존재 여부만 저비용으로 확인한다 (실패하면 False)."""
        if not symbol:
            return False
        try:
            async with httpx.AsyncClient(timeout=3.0, headers={"User-Agent": UA}) as client:
                news = await DataPackBuilder()._fetch_yahoo_news(client, symbol)
            return bool(news)
        except Exception as e:
            logger.warning(f"[stock-tools] 주도주 뉴스 확인 실패({symbol}): {e}")
            return False


def _mover_reason(candidate: MoverCandidate) -> str:
    """등락·재료·거래대금을 한 문장으로 요약."""
    rate = candidate.change_rate or 0.0
    direction = "상승" if rate > 0 else "하락" if rate < 0 else "보합"
    phrase = f"당일 {rate:+.1f}% {direction}"
    if candidate.has_news:
        phrase += "에 뉴스 재료가 붙었어요"
    if candidate.turnover:
        phrase += ", 거래대금도 활발해요"
    return phrase + "."
