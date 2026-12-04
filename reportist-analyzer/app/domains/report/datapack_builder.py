"""
DataPackBuilder: Yahoo Finance 및 무료 API를 활용한 결정론적 심층 데이터팩 생성기
"""
import asyncio
import html
import logging
import re
import time
import xml.etree.ElementTree as ET
from datetime import date as dt_date
from datetime import datetime
from email.utils import parsedate_to_datetime
from html.parser import HTMLParser
from pathlib import Path
from typing import Any
from urllib.parse import quote as urlquote

import httpx

try:
    import yfinance as yf
except ImportError:
    yf = None

try:
    from curl_cffi import requests as cffi_requests
except ImportError:
    cffi_requests = None

from app.config.settings import settings
from app.domains.report.models import (
    BalanceSheetRow,
    CashFlowRow,
    FinancialStatementRow,
    StockDataPack,
    ValuationRow,
)

logger = logging.getLogger("datapack_builder")

UA = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/126.0 Safari/537.36"
)
Y1 = "https://query1.finance.yahoo.com"

# ── 뉴스 본문 추출용 상수 (신규 의존성 없이 stdlib만 사용) ──
NEWS_BODY_TIMEOUT = 10.0  # 기사 1건당 최대 대기(초)
NEWS_BODY_MAX_CHARS = 1500  # 기사당 excerpt 최대 길이
NEWS_BODY_TOP_N = 3  # 본문 방문은 상위 3건으로 제한 (지연/비용 바운드)
NEWS_BODY_MAX_BYTES = 1_500_000  # 1.5MB 초과 페이지는 파싱 중단


class _ParagraphExtractor(HTMLParser):
    """<p> 본문 위주 텍스트 추출. script/style/nav 등은 무시."""

    _SKIP_TAGS = {"script", "style", "nav", "header", "footer", "aside", "noscript"}

    def __init__(self) -> None:
        super().__init__()
        self._skip_depth = 0
        self._in_p = False
        self._buf: list[str] = []
        self.paragraphs: list[str] = []

    def handle_starttag(self, tag: str, attrs: list) -> None:
        if tag in self._SKIP_TAGS:
            self._skip_depth += 1
        elif tag == "p" and self._skip_depth == 0:
            self._in_p = True
            self._buf = []

    def handle_endtag(self, tag: str) -> None:
        if tag in self._SKIP_TAGS and self._skip_depth > 0:
            self._skip_depth -= 1
        elif tag == "p" and self._in_p:
            self._in_p = False
            text = html.unescape("".join(self._buf)).strip()
            text = re.sub(r"\s+", " ", text)
            if len(text) >= 40:  # 내비/짧은 라벨 제거
                self.paragraphs.append(text)
            self._buf = []

    def handle_data(self, data: str) -> None:
        if self._in_p and self._skip_depth == 0:
            self._buf.append(data)


NAVER_STOCK_API = "https://m.stock.naver.com/api/stock/{ticker}/integration"


def _parse_naver_num(val: Any) -> float | None:
    if val is None:
        return None
    s = str(val).replace(",", "").strip()
    m = re.search(r"[-+]?\d*\.?\d+", s)
    if not m:
        return None
    try:
        return float(m.group(0))
    except Exception:
        return None


def _parse_naver_money(val: Any) -> float | None:
    """네이버 시총/금액 파싱: '7,591억' -> 759,100,000,000, '1조 2,345억' 지원"""
    if not val:
        return None
    s = str(val).replace(",", "").strip()
    total = 0.0
    jo_m = re.search(r"(\d+)\s*조", s)
    eok_m = re.search(r"(\d+)\s*억", s)
    if jo_m:
        total += float(jo_m.group(1)) * 1_000_000_000_000
    if eok_m:
        total += float(eok_m.group(1)) * 100_000_000
    if total > 0:
        return total
    num = _parse_naver_num(s)
    return num


_YAHOO_DOT_INDEX_SYMBOLS = frozenset({"DX-Y.NYB"})


def normalize_yahoo_ticker(ticker: str) -> str:
    """Yahoo Finance 클래스형 주식 심볼은 '.' 대신 '-' 사용하나, 한국(.KS, .KQ)과 일부 지수는 '.'을 보존한다."""
    symbol = (ticker or "").strip().upper()
    if not symbol:
        return symbol
    if symbol in _YAHOO_DOT_INDEX_SYMBOLS or symbol.endswith(".KS") or symbol.endswith(".KQ"):
        return symbol
    return symbol.replace(".", "-").replace(" ", "")


class DataPackBuilder:
    def __init__(self, base_report_dir: str | Path = "docs/report"):
        self.base_report_dir = Path(base_report_dir)
        self._auth_lock = asyncio.Lock()
        self._cookie: str | None = None
        self._crumb: str | None = None
        self._last_auth_failure_time: float = 0.0
        self._auth_failure_cooldown: float = 900.0  # 15분 서킷 브레이커

    async def _get_auth(
        self, client: httpx.AsyncClient, force_refresh: bool = False
    ) -> tuple[str, str]:
        now = time.time()
        if (now - self._last_auth_failure_time) < self._auth_failure_cooldown:
            rem = int(self._auth_failure_cooldown - (now - self._last_auth_failure_time))
            raise RuntimeError(f"Yahoo Finance Crumb 쿨다운 활성 중 (남은 시간: {rem}초)")

        async with self._auth_lock:
            now = time.time()
            if (now - self._last_auth_failure_time) < self._auth_failure_cooldown:
                rem = int(self._auth_failure_cooldown - (now - self._last_auth_failure_time))
                raise RuntimeError(f"Yahoo Finance Crumb 쿨다운 활성 중 (남은 시간: {rem}초)")

            if not force_refresh and self._cookie and self._crumb:
                return self._cookie, self._crumb

            # 0. curl_cffi가 있는 경우 Chrome TLS Fingerprint로 인증 시도 (429 차단 우회)
            if cffi_requests is not None:
                try:
                    cookie_str, crumb = await asyncio.to_thread(self._get_auth_cffi)
                    if cookie_str and crumb:
                        self._cookie = cookie_str
                        self._crumb = crumb
                        self._last_auth_failure_time = 0.0
                        logger.info(f"[DataPackBuilder] curl_cffi(Chrome TLS) Yahoo Crumb 발급 완료: {crumb[:15]}")
                        return self._cookie, self._crumb
                except Exception as ce:
                    logger.warning(f"[DataPackBuilder] curl_cffi Auth 실패, httpx로 전환: {ce}")

            for attempt in range(1, 4):
                try:
                    # 1. fc.yahoo.com에서 쿠키 획득
                    # ※ fc.yahoo.com은 HTTP 404를 반환해도 Set-Cookie 헤더로 A3 쿠키를 내려줌
                    res1 = await client.get(
                        "https://fc.yahoo.com",
                        headers={"User-Agent": UA},
                        follow_redirects=True,
                    )
                    cookies: dict[str, str] = {}
                    for k, v in res1.cookies.items():
                        cookies[k] = v
                    for sc in res1.headers.get_list("set-cookie"):
                        part = sc.split(";")[0].strip()
                        if "=" in part:
                            ck, cv = part.split("=", 1)
                            cookies[ck.strip()] = cv.strip()

                    cookie_str = "; ".join(f"{k}={v}" for k, v in cookies.items())
                    if not cookie_str:
                        logger.warning(
                            f"[DataPackBuilder] Yahoo 쿠키 획득 실패 (시도 {attempt}/3)"
                            f" - fc HTTP {res1.status_code}, headers: {dict(res1.headers)}"
                        )
                        await asyncio.sleep(1.0)
                        continue

                    logger.info(
                        f"[DataPackBuilder] Yahoo 쿠키 획득 성공 (시도 {attempt}/3)"
                        f" - fc HTTP {res1.status_code}, cookies={list(cookies.keys())}"
                    )

                    # 2. getcrumb 호출
                    res2 = await client.get(
                        f"{Y1}/v1/test/getcrumb",
                        headers={"User-Agent": UA, "Cookie": cookie_str},
                    )
                    if res2.status_code != 200:
                        logger.warning(
                            f"[DataPackBuilder] getcrumb 실패 (HTTP {res2.status_code}, 시도 {attempt}/3): {res2.text[:100]}"
                        )
                        await asyncio.sleep(1.0)
                        continue

                    crumb = res2.text.strip()
                    if not crumb or "{" in crumb or "<" in crumb or len(crumb) > 30:
                        logger.warning(
                            f"[DataPackBuilder] 비정상 Crumb 수신 (시도 {attempt}/3): {crumb[:50]}"
                        )
                        await asyncio.sleep(1.0)
                        continue

                    self._cookie = cookie_str
                    self._crumb = crumb
                    self._last_auth_failure_time = 0.0
                    logger.info(
                        f"[DataPackBuilder] Yahoo Crumb 발급 완료 (길이: {len(crumb)})"
                    )
                    return self._cookie, self._crumb
                except Exception as e:
                    logger.warning(
                        f"[DataPackBuilder] Yahoo Auth 예외 발생 (시도 {attempt}/3): {e}"
                    )
                    await asyncio.sleep(1.0)

            self._last_auth_failure_time = time.time()
            raise RuntimeError("Yahoo Finance Crumb/Cookie 발급 3회 모두 실패 (15분간 쿨다운 적용)")

    def _get_auth_cffi(self) -> tuple[str, str]:
        """Chrome 브라우저 TLS Fingerprint를 모방하여 Yahoo 쿠키 및 Crumb 획득 (429 차단 우회)"""
        s = cffi_requests.Session(impersonate="chrome")
        s.get("https://fc.yahoo.com")
        cookies = {k: v for k, v in s.cookies.items()}
        cookie_str = "; ".join(f"{k}={v}" for k, v in cookies.items())
        r2 = s.get(f"{Y1}/v1/test/getcrumb")
        crumb = r2.text.strip()
        if (
            r2.status_code == 200
            and crumb
            and "{" not in crumb
            and "<" not in crumb
            and " " not in crumb
            and len(crumb) <= 30
        ):
            return cookie_str, crumb
        raise RuntimeError(f"Crumb HTTP {r2.status_code}: {crumb[:50]}")

    async def _fetch_naver_stock(self, client: httpx.AsyncClient, ticker: str) -> dict | None:
        """네이버 증권 모바일 API에서 종목 상세 및 수급, 리서치 수집"""
        clean_sym = ticker.replace(".KS", "").replace(".KQ", "").strip().upper()
        if not (clean_sym.isdigit() and len(clean_sym) == 6):
            return None
        url = NAVER_STOCK_API.format(ticker=clean_sym)
        try:
            res = await client.get(url, headers={"User-Agent": UA}, timeout=10.0)
            if res.status_code == 200:
                return res.json()
        except Exception as e:
            logger.warning(f"[{ticker}] 네이버 모바일 증권 API 조회 실패: {e}")
        return None

    async def _resolve_symbol(
        self, client: httpx.AsyncClient, ticker: str, naver_data: dict | None = None
    ) -> str:
        sym = (ticker or "").strip().upper()
        if sym.endswith(".KS") or sym.endswith(".KQ"):
            return sym
        if sym.isdigit() and len(sym) == 6:
            # 1. 네이버 거래소 정보 (KS=코스피, KQ=코스닥)
            market_code = None
            if naver_data and isinstance(naver_data, dict):
                market_code = (naver_data.get("stockExchangeType") or {}).get("code")
            if not market_code:
                try:
                    n_data = await self._fetch_naver_stock(client, sym)
                    if n_data and isinstance(n_data, dict):
                        market_code = (n_data.get("stockExchangeType") or {}).get("code")
                except Exception:
                    pass

            if market_code == "KS":
                return f"{sym}.KS"
            if market_code == "KQ":
                return f"{sym}.KQ"

            # 2. Yahoo Chart API 폴백: .KS 확인하되 instrumentType == 'EQUITY' 검증
            try:
                r = await client.get(
                    f"{Y1}/v8/finance/chart/{sym}.KS?range=1d&interval=1d",
                    headers={"User-Agent": UA},
                )
                if r.status_code == 200:
                    data = r.json()
                    results = data.get("chart", {}).get("result") or [{}]
                    meta = results[0].get("meta", {})
                    if meta.get("instrumentType", "").upper() == "EQUITY":
                        return f"{sym}.KS"
            except Exception:
                pass
            return f"{sym}.KQ"
        return normalize_yahoo_ticker(sym)

    async def build(self, ticker: str, target_date: str | None = None) -> StockDataPack:
        """
        티커의 심층 데이터팩을 수집하고 마크다운 파일로 저장:
        docs/report/{date}/_data/{ticker}.md
        """
        date_str = target_date or dt_date.today().isoformat()
        clean_ticker = ticker.upper().strip()

        async with httpx.AsyncClient(timeout=25.0) as client:
            # 국장(6자리)인 경우 네이버 모바일 통합 정보 선조회 (코스피/코스닥 판별 및 재무·수급 보완)
            naver_data = None
            if clean_ticker.isdigit() and len(clean_ticker) == 6:
                naver_data = await self._fetch_naver_stock(client, clean_ticker)

            yahoo_symbol = await self._resolve_symbol(client, clean_ticker, naver_data=naver_data)
            # 1. 병렬 수집: Chart, Fundamentals Timeseries, QuoteSummary + 한글명
            # (뉴스는 한글명/심볼 변형을 함께 조회해야 해서 2단계에서 수집)
            chart_task = self._fetch_chart(client, yahoo_symbol)
            ts_task = self._fetch_timeseries(client, yahoo_symbol)
            quote_task = self._fetch_quote_summary(client, yahoo_symbol)
            name_task = self._resolve_company_name(clean_ticker)

            chart_data, ts_data, quote_data, company_name = await asyncio.gather(
                chart_task, ts_task, quote_task, name_task, return_exceptions=True
            )
            if isinstance(company_name, Exception) or not company_name:
                company_name = None

            # 네이버 데이터에서 한글명 폴백
            if not company_name and naver_data and isinstance(naver_data, dict):
                company_name = naver_data.get("stockName")

            # 2. 뉴스 수집 (야후 다중 쿼리 → 부족 시 Google News RSS 폴백 → 상위 3건 본문 방문)
            try:
                news_data = await self._fetch_news(
                    client, clean_ticker, yahoo_symbol, company_name
                )
            except Exception as e:
                logger.warning(f"[{clean_ticker}] News 수집 실패: {e}")
                news_data = []

        if isinstance(chart_data, Exception):
            logger.warning(f"[{clean_ticker}] Chart API 실패: {chart_data}")
            chart_data = {}
        if isinstance(ts_data, Exception):
            logger.warning(f"[{clean_ticker}] Timeseries API 실패: {ts_data}")
            ts_data = {}
        if isinstance(quote_data, Exception):
            logger.warning(f"[{clean_ticker}] QuoteSummary API 실패: {quote_data}")
            quote_data = {}
        if isinstance(news_data, Exception) or not isinstance(news_data, list):
            logger.warning(f"[{clean_ticker}] News API 실패: {news_data}")
            news_data = []

        # 2. 지표 가공 및 파싱 (네이버 데이터로 누락 보완)
        datapack = self._assemble_datapack(
            clean_ticker,
            date_str,
            chart_data,
            ts_data,
            quote_data,
            news_data,
            company_name=company_name,
            naver_data=naver_data,
        )

        # 3. 마크다운 렌더링 및 파일 저장
        markdown_text = self._render_markdown(datapack)
        datapack.raw_markdown = markdown_text


        out_dir = self.base_report_dir / date_str / "_data"
        out_dir.mkdir(parents=True, exist_ok=True)
        file_path = out_dir / f"{clean_ticker}.md"
        file_path.write_text(markdown_text, encoding="utf-8")
        datapack.file_path = str(file_path)

        logger.info(f"[{clean_ticker}] 심층 데이터팩 생성 완료: {file_path}")
        return datapack

    async def _resolve_company_name(self, ticker: str) -> str | None:
        """
        표시용 종목명(한글) 해석:
        1) Supabase ticker_logos.korean_name 캐시
        2) 미스 시 Toss 검색/상세 조회 후 캐시 저장
        실패해도 리포트 파이프라인은 계속 진행한다(폴백: Yahoo longName -> 티커).
        """
        try:
            from app.domains.screener.logo_service import TickerLogoService

            service = TickerLogoService()
            cached = service.get_cached_names([ticker]).get(ticker)
            if cached:
                return cached

            korean_name, _source = await service.resolve_name(ticker)
            return korean_name
        except Exception as e:
            logger.warning(f"[{ticker}] 표시용 한글명 해석 실패(폴백 진행): {e}")
            return None

    async def _fetch_news(
        self,
        client: httpx.AsyncClient,
        ticker: str,
        yahoo_symbol: str | None = None,
        company_name: str | None = None,
    ) -> list[dict]:
        """야후 다중 쿼리 → 부족 시 Google News RSS 폴백 → 상위 3건 본문 방문."""
        queries: list[str] = []
        for q in [yahoo_symbol, ticker, (ticker or "").replace(".KS", "").replace(".KQ", ""), company_name]:
            if q and str(q).strip() and str(q).strip() not in queries:
                queries.append(str(q).strip())

        merged: list[dict] = []
        for q in queries[:4]:
            try:
                items = await self._fetch_yahoo_news(client, q)
                merged.extend(items)
                if len(merged) >= 8:
                    break
            except Exception as e:
                logger.warning(f"[{ticker}] 야후 뉴스 쿼리 실패(q={q}): {e}")

        merged = self._dedupe_news(merged)

        # 3건 미만이면 Google News RSS로 보충 (국장 대응, 키 불필요)
        if len(merged) < 3:
            for q in queries[:3]:
                try:
                    rss_items = await self._fetch_gnews_rss(client, q)
                    merged = self._dedupe_news(merged + rss_items)
                    if len(merged) >= 8:
                        break
                except Exception as e:
                    logger.warning(f"[{ticker}] GNews RSS 실패(q={q}): {e}")

        merged = merged[:8]

        # 상위 N건 본문 방문 (실패해도 제목만으로 계속 진행)
        if merged:
            try:
                await self._enrich_with_bodies(client, merged)
            except Exception as e:
                logger.warning(f"[{ticker}] 본문 방문 실패(제목만 진행): {e}")
        return merged

    async def _fetch_yahoo_news(self, client: httpx.AsyncClient, query: str) -> list[dict]:
        url = f"{Y1}/v1/finance/search?q={urlquote(query)}&newsCount=8"
        res = await client.get(url, headers={"User-Agent": UA})
        if res.status_code != 200:
            return []
        news = res.json().get("news", [])
        items = []
        for n in news:
            pub_time = n.get("providerPublishTime")
            time_str = (
                datetime.fromtimestamp(pub_time).strftime("%Y-%m-%d %H:%M")
                if pub_time
                else ""
            )
            if not n.get("title"):
                continue
            items.append({
                "title": n.get("title", ""),
                "publisher": n.get("publisher", ""),
                "link": n.get("link", ""),
                "published_at": time_str,
            })
        return items

    async def _fetch_gnews_rss(self, client: httpx.AsyncClient, query: str) -> list[dict]:
        """Google News RSS 폴백. hl=ko 우선, 실패 시 en-US 재시도."""
        for hl, gl, ceid in [("ko", "KR", "KR:ko"), ("en-US", "US", "US:en")]:
            try:
                res = await client.get(
                    "https://news.google.com/rss/search",
                    params={"q": query, "hl": hl, "gl": gl, "ceid": ceid},
                    headers={"User-Agent": UA},
                    timeout=12.0,
                )
                if res.status_code != 200 or not res.content:
                    continue
                root = ET.fromstring(res.content[:2_000_000])
                items = []
                for item in root.iter("item"):
                    raw_title = (item.findtext("title") or "").strip()
                    link = (item.findtext("link") or "").strip()
                    source_el = item.find("source")
                    source = (source_el.text or "").strip() if source_el is not None else ""
                    pub_raw = (item.findtext("pubDate") or "").strip()
                    # "제목 - 매체" 형태에서 매체 분리
                    title, publisher = raw_title, source
                    if " - " in raw_title:
                        title, tail = raw_title.rsplit(" - ", 1)
                        if not publisher:
                            publisher = tail
                    try:
                        published_at = parsedate_to_datetime(pub_raw).strftime("%Y-%m-%d %H:%M") if pub_raw else ""
                    except Exception:
                        published_at = ""
                    if title:
                        items.append({
                            "title": html.unescape(title.strip()),
                            "publisher": publisher.strip(),
                            "link": link,
                            "published_at": published_at,
                        })
                    if len(items) >= 8:
                        break
                if items:
                    return items
            except Exception:
                continue
        return []

    @staticmethod
    def _dedupe_news(items: list[dict]) -> list[dict]:
        seen: set[str] = set()
        out: list[dict] = []
        for n in items:
            key = (n.get("link") or "").strip() or (n.get("title") or "").strip().lower()
            if not key or key in seen:
                continue
            seen.add(key)
            out.append(n)
        # 최신순 정렬 (published_at 빈 값은 뒤로)
        out.sort(key=lambda x: x.get("published_at") or "", reverse=True)
        return out

    async def _enrich_with_bodies(self, client: httpx.AsyncClient, items: list[dict]) -> None:
        sem = asyncio.Semaphore(NEWS_BODY_TOP_N)

        async def _one(n: dict) -> None:
            url = (n.get("link") or "").strip()
            if not url or not url.startswith("http"):
                return
            async with sem:
                excerpt = await self._fetch_article_excerpt(client, url)
                if excerpt:
                    n["excerpt"] = excerpt

        await asyncio.gather(*[_one(n) for n in items[:NEWS_BODY_TOP_N]])

    async def _fetch_article_excerpt(self, client: httpx.AsyncClient, url: str) -> str:
        try:
            res = await client.get(
                url,
                headers={"User-Agent": UA, "Accept": "text/html,*/*"},
                follow_redirects=True,
                timeout=NEWS_BODY_TIMEOUT,
            )
            if res.status_code != 200:
                return ""
            ctype = res.headers.get("content-type", "")
            if "html" not in ctype and "<p" not in (res.text[:5000].lower()):
                return ""
            raw = res.text
            if len(raw) > NEWS_BODY_MAX_BYTES:
                raw = raw[:NEWS_BODY_MAX_BYTES]
            parser = _ParagraphExtractor()
            try:
                parser.feed(raw)
            except Exception:
                pass
            text = " ".join(parser.paragraphs)
            text = re.sub(r"\s+", " ", text).strip()
            return text[:NEWS_BODY_MAX_CHARS]
        except Exception:
            return ""

    async def _fetch_chart(self, client: httpx.AsyncClient, ticker: str) -> dict:
        yahoo_ticker = normalize_yahoo_ticker(ticker)
        url = f"{Y1}/v8/finance/chart/{yahoo_ticker}?range=1y&interval=1wk"
        res = await client.get(url, headers={"User-Agent": UA})
        res.raise_for_status()
        return res.json()

    async def _fetch_timeseries(self, client: httpx.AsyncClient, ticker: str) -> dict:
        types = [
            # 연간 지표
            "annualTotalRevenue", "annualGrossProfit", "annualOperatingIncome",
            "annualNetIncome", "annualDilutedEPS", "annualOperatingCashFlow",
            "annualFreeCashFlow", "annualCapitalExpenditure", "annualTotalDebt",
            "annualStockholdersEquity", "annualCashAndCashEquivalents",
            "annualCurrentAssets", "annualCurrentLiabilities",
            "annualTotalLiabilitiesNetMinorityInterest",
            "annualStockBasedCompensation",
            "annualDilutedAverageShares",
            "annualInventory",
            "annualResearchAndDevelopment",
            # 분기 지표 (최근 5분기 실적)
            "quarterlyTotalRevenue", "quarterlyGrossProfit", "quarterlyOperatingIncome",
            "quarterlyNetIncome", "quarterlyDilutedEPS", "quarterlyOperatingCashFlow",
            "quarterlyCapitalExpenditure", "quarterlyFreeCashFlow",
            "quarterlyResearchAndDevelopment", "quarterlyInventory",
        ]
        yahoo_ticker = normalize_yahoo_ticker(ticker)
        now_ts = int(datetime.now().timestamp()) + 86400 * 30
        url = (
            f"{Y1}/ws/fundamentals-timeseries/v1/finance/timeseries/{yahoo_ticker}"
            f"?type={','.join(types)}&period1=1420070400&period2={now_ts}"
        )
        res = await client.get(url, headers={"User-Agent": UA})
        res.raise_for_status()
        return res.json()

    @staticmethod
    def _is_valid_quotesummary(data: dict) -> bool:
        """quoteSummary 응답에 핵심 모듈(summaryDetail, financialData, defaultKeyStatistics, assetProfile) 중 하나라도 유효한 데이터가 있는지 검증"""
        if not isinstance(data, dict):
            return False
        results = data.get("quoteSummary", {}).get("result") or []
        if not results or not isinstance(results, list):
            return False
        res = results[0]
        if not isinstance(res, dict):
            return False
        return any(
            isinstance(res.get(k), dict) and len(res.get(k)) > 0
            for k in ("summaryDetail", "financialData", "defaultKeyStatistics", "assetProfile")
        )

    async def _fetch_quote_summary(self, client: httpx.AsyncClient, ticker: str) -> dict:
        modules = [
            "summaryDetail", "defaultKeyStatistics", "financialData",
            "assetProfile", "recommendationTrend", "calendarEvents",
        ]
        # 1. AI-Gateway (Vercel) 프록시 우선 시도 (HuggingFace IP 차단 완벽 우회)
        from urllib.parse import urlparse
        gw_raw = getattr(settings, "AI_GATEWAY_URL", "")
        origin = "https://seedtick-ai-gateway.vercel.app"
        if gw_raw:
            p = urlparse(gw_raw)
            if p.scheme and p.netloc and "localhost" not in p.netloc:
                origin = f"{p.scheme}://{p.netloc}"

        yahoo_ticker = normalize_yahoo_ticker(ticker)
        target_gw_urls = [
            f"{origin}/v1/yahoo/quote-summary/{ticker}",
            f"{origin}/v1/yahoo/quote-summary/{yahoo_ticker}",
        ]

        for gw_url in dict.fromkeys(target_gw_urls):
            try:
                headers = {"User-Agent": UA}
                if getattr(settings, "AI_GATEWAY_SECRET", ""):
                    headers["Authorization"] = f"Bearer {settings.AI_GATEWAY_SECRET}"
                gw_res = await client.get(gw_url, headers=headers, timeout=12.0)
                if gw_res.status_code == 200:
                    data = gw_res.json()
                    if self._is_valid_quotesummary(data):
                        logger.info(f"[{ticker}] AI-Gateway(Vercel) QuoteSummary 수신 성공")
                        return data
                    qs_res = (data.get("quoteSummary", {}).get("result") or [{}])[0]
                    logger.warning(
                        f"[{ticker}] AI-Gateway({gw_url}) 응답 모듈 불완전: keys={list(qs_res.keys())}"
                    )
                else:
                    logger.warning(
                        f"[{ticker}] AI-Gateway({gw_url}) HTTP {gw_res.status_code}: {gw_res.text[:120]}"
                    )
            except Exception as e:
                logger.warning(f"[{ticker}] AI-Gateway({gw_url}) 프록시 실패: {e}")

        # 2. Yahoo Finance 직접 호출 시도 (curl_cffi / httpx)
        try:
            cookie, crumb = await self._get_auth(client, force_refresh=False)
            url = f"{Y1}/v10/finance/quoteSummary/{yahoo_ticker}?modules={','.join(modules)}&crumb={crumb}"
            res = await client.get(url, headers={"User-Agent": UA, "Cookie": cookie})
            if res.status_code == 401:
                logger.info(f"[{ticker}] Yahoo 401 Unauthorized -> crumb 캐시 강제 갱신 후 재시도")
                cookie, crumb = await self._get_auth(client, force_refresh=True)
                url = f"{Y1}/v10/finance/quoteSummary/{yahoo_ticker}?modules={','.join(modules)}&crumb={crumb}"
                res = await client.get(url, headers={"User-Agent": UA, "Cookie": cookie})
            if res.status_code == 200:
                data = res.json()
                if self._is_valid_quotesummary(data):
                    return data
            logger.warning(
                f"[{ticker}] Yahoo QuoteSummary 직접 응답 불완전 (HTTP {res.status_code}) -> yfinance Fallback 실행"
            )
        except Exception as e:
            logger.warning(
                f"[{ticker}] Yahoo QuoteSummary 인증/호출 실패 ({e}) -> yfinance Fallback 실행"
            )

        # 3. yfinance 기반 핀포인트 Fallback (동기 I/O이므로 asyncio.to_thread 사용)
        return await asyncio.to_thread(self._fetch_quote_summary_yf, ticker)

    def _fetch_quote_summary_yf(self, ticker: str) -> dict:
        """
        Yahoo Finance API(Crumb) 차단 시 yfinance 기반 핀포인트 Fallback:
        밸류에이션(PER/PBR/PSR/PEG/EV), 섹터/산업/개요, 이평선, 컨센서스, IR일정 제공
        """
        global yf
        if yf is None:
            try:
                import yfinance as yf
            except ImportError:
                logger.warning(f"[{ticker}] yfinance 라이브러리 미설치로 QuoteSummary Fallback 건너뜁니다.")
                return {}

        session = None
        if cffi_requests is not None:
            try:
                session = cffi_requests.Session(impersonate="chrome")
            except Exception as se:
                logger.warning(f"[{ticker}] curl_cffi 세션 생성 실패: {se}")

        try:
            symbol = normalize_yahoo_ticker(ticker)
            tk = yf.Ticker(symbol, session=session) if session else yf.Ticker(symbol)
            info = tk.info or {}
            fi = tk.fast_info
            cal = {}
            try:
                cal = tk.calendar or {}
            except Exception:
                pass

            fifty_d = getattr(fi, "fifty_day_average", None) or info.get("fiftyDayAverage")
            two_hundred_d = getattr(fi, "two_hundred_day_average", None) or info.get("twoHundredDayAverage")
            mcap = getattr(fi, "market_cap", None) or info.get("marketCap")

            # calendar events 파싱
            earnings_list = cal.get("Earnings Date", [])
            if not isinstance(earnings_list, list):
                earnings_list = [earnings_list]
            earnings_ts = []
            for ed in earnings_list:
                if hasattr(ed, "timetuple"):
                    earnings_ts.append({"raw": int(time.mktime(ed.timetuple()))})

            ex_div = cal.get("Ex-Dividend Date")
            ex_div_ts = int(time.mktime(ex_div.timetuple())) if hasattr(ex_div, "timetuple") else None
            div_date = cal.get("Dividend Date")
            div_date_ts = int(time.mktime(div_date.timetuple())) if hasattr(div_date, "timetuple") else None

            qs_mock = {
                "quoteSummary": {
                    "result": [
                        {
                            "summaryDetail": {
                                "trailingPE": {"raw": info.get("trailingPE")},
                                "forwardPE": {"raw": info.get("forwardPE")},
                                "marketCap": {"raw": mcap},
                                "priceToBook": {"raw": info.get("priceToBook")},
                                "priceToSalesTrailing12Months": {"raw": info.get("priceToSalesTrailing12Months")},
                                "dividendYield": {"raw": info.get("dividendYield")},
                                "fiftyDayAverage": {"raw": fifty_d},
                                "twoHundredDayAverage": {"raw": two_hundred_d},
                            },
                            "defaultKeyStatistics": {
                                "enterpriseValue": {"raw": info.get("enterpriseValue")},
                                "priceToBook": {"raw": info.get("priceToBook")},
                                "pegRatio": {"raw": info.get("pegRatio")},
                                "enterpriseToEbitda": {"raw": info.get("enterpriseToEbitda")},
                                "shortPercentOfFloat": {"raw": info.get("shortPercentOfFloat")},
                                "heldPercentInsiders": {"raw": info.get("heldPercentInsiders")},
                                "heldPercentInstitutions": {"raw": info.get("heldPercentInstitutions")},
                            },
                            "financialData": {
                                "currentPrice": {"raw": getattr(fi, "last_price", None) or info.get("currentPrice")},
                                "targetMeanPrice": {"raw": info.get("targetMeanPrice")},
                                "targetHighPrice": {"raw": info.get("targetHighPrice")},
                                "targetLowPrice": {"raw": info.get("targetLowPrice")},
                                "recommendationKey": info.get("recommendationKey", "N/A"),
                                "returnOnEquity": {"raw": info.get("returnOnEquity")},
                                "returnOnAssets": {"raw": info.get("returnOnAssets")},
                                "currentRatio": {"raw": info.get("currentRatio")},
                                "totalCash": {"raw": info.get("totalCash")},
                                "totalDebt": {"raw": info.get("totalDebt")},
                                "financialCurrency": info.get("financialCurrency", "USD"),
                            },
                            "assetProfile": {
                                "sector": info.get("sector", "N/A"),
                                "industry": info.get("industry", "N/A"),
                                "longBusinessSummary": info.get("longBusinessSummary", ""),
                            },
                            "calendarEvents": {
                                "earnings": {"earningsDate": earnings_ts},
                                "exDividendDate": {"raw": ex_div_ts},
                                "dividendDate": {"raw": div_date_ts},
                            },
                        }
                    ]
                }
            }
            logger.info(
                f"[{ticker}] yfinance Fallback 데이터 보완 완료 "
                f"(PE: {info.get('trailingPE')}, Sector: {info.get('sector')}, "
                f"50d: {fifty_d}, Target: {info.get('targetMeanPrice')})"
            )
            return qs_mock
        except Exception as e:
            logger.warning(f"[{ticker}] yfinance Fallback 수집 중 오류: {e}")
            return {}

    def _assemble_datapack(
        self,
        ticker: str,
        date_str: str,
        chart: dict,
        ts: dict,
        quote: dict,
        news_items: list[dict] | None = None,
        company_name: str | None = None,
        naver_data: dict | None = None,
    ) -> StockDataPack:
        # Chart 메타 추출
        chart_res = (chart.get("chart", {}).get("result") or [{}])[0]
        meta = chart_res.get("meta", {})
        price = meta.get("regularMarketPrice") or 0.0
        high52 = meta.get("fiftyTwoWeekHigh")
        low52 = meta.get("fiftyTwoWeekLow")

        # 네이버 모바일 데이터 사전 파싱 (국장 누락 지표 보충용)
        naver_total: dict[str, str] = {}
        naver_consensus: dict[str, Any] = {}
        naver_deal_trends: list[dict] = []
        naver_researches: list[dict] = []
        naver_stock_name = ""

        if naver_data and isinstance(naver_data, dict):
            for item in naver_data.get("totalInfos", []) or []:
                if isinstance(item, dict) and item.get("code"):
                    naver_total[item["code"]] = item.get("value", "")
            naver_consensus = naver_data.get("consensusInfo") or {}
            naver_deal_trends = naver_data.get("dealTrendInfos") or []
            naver_researches = naver_data.get("researches") or []
            naver_stock_name = (naver_data.get("stockName") or "").strip()

        n_pe = _parse_naver_num(naver_total.get("per"))
        n_cns_pe = _parse_naver_num(naver_total.get("cnsPer"))
        n_pbr = _parse_naver_num(naver_total.get("pbr"))
        n_mcap = _parse_naver_money(naver_total.get("marketValue"))
        n_high52 = _parse_naver_num(naver_total.get("highPriceOf52WeeksAdjusted"))
        n_low52 = _parse_naver_num(naver_total.get("lowPriceOf52WeeksAdjusted"))
        n_foreign_rate = naver_total.get("foreignRate")
        n_div_yield = _parse_naver_num(naver_total.get("dividendYieldRatio"))
        n_target = _parse_naver_num(naver_consensus.get("priceTargetMean"))
        n_recomm = naver_consensus.get("recommMean")

        # QuoteSummary 모듈 추출
        qs_res = (quote.get("quoteSummary", {}).get("result") or [{}])[0]
        summary_detail = qs_res.get("summaryDetail", {})
        key_stats = qs_res.get("defaultKeyStatistics", {})
        fin_data = qs_res.get("financialData", {})
        profile = qs_res.get("assetProfile", {})

        sector = profile.get("sector", "N/A")
        industry = profile.get("industry", "N/A")
        short_summary = profile.get("longBusinessSummary", "")[:350]

        # 표시용 기업명: Toss 한글명(외부 전달) -> 네이버 한글명 -> Yahoo longName/shortName -> 티커 폴백
        yahoo_company_name = (profile.get("longName") or profile.get("shortName") or "").strip()
        display_company_name = (
            (company_name or "").strip()
            or naver_stock_name
            or yahoo_company_name
            or ticker
        )

        # 밸류에이션 지표 (Yahoo 부재 시 네이버 데이터로 보완)
        market_cap = (
            self._raw(summary_detail.get("marketCap"))
            or self._raw(key_stats.get("enterpriseValue"))
            or n_mcap
            or 0.0
        )
        trailing_pe = self._raw(summary_detail.get("trailingPE"))
        if trailing_pe is None:
            trailing_pe = n_pe

        forward_pe = self._raw(summary_detail.get("forwardPE"))
        if forward_pe is None:
            forward_pe = n_cns_pe

        pbr = self._raw(summary_detail.get("priceToBook")) or self._raw(key_stats.get("priceToBook"))
        if pbr is None:
            pbr = n_pbr

        psr = self._raw(summary_detail.get("priceToSalesTrailing12Months"))
        peg = self._raw(key_stats.get("pegRatio"))
        ev_ebitda = self._raw(key_stats.get("enterpriseToEbitda"))

        dividend_yield = self._raw(summary_detail.get("dividendYield"))
        if dividend_yield is None and n_div_yield is not None:
            dividend_yield = n_div_yield / 100.0

        # Timeseries 파싱 (연간 5개년 + 최근 5개 분기)
        income_rows = self._parse_income_rows(ts, is_quarterly=False)
        income_quarterly_rows = self._parse_income_rows(ts, is_quarterly=True)
        cashflow_rows = self._parse_cashflow_rows(ts, is_quarterly=False)
        cashflow_quarterly_rows = self._parse_cashflow_rows(ts, is_quarterly=True)
        balance_sheet = self._parse_balance_sheet(ts, fin_data)

        # 통화 판별 (거래통화 vs 재무원장통화)
        clean_code = ticker.replace(".KS", "").replace(".KQ", "").strip()
        is_krw_symbol = (clean_code.isdigit() and len(clean_code) == 6) or ticker.endswith((".KS", ".KQ"))
        price_curr = meta.get("currency") or ("KRW" if is_krw_symbol else "USD")
        fin_curr = fin_data.get("financialCurrency") or ("KRW" if is_krw_symbol else "USD")
        is_krw = (
            fin_curr.upper() == "KRW"
            or price_curr.upper() == "KRW"
            or is_krw_symbol
            or ticker in ["SKHY", "PKX", "KB", "SHG", "KT"]
            or (income_rows and income_rows[-1].revenue and income_rows[-1].revenue > 1e12)
        )
        resolved_fin_curr = "KRW" if is_krw else fin_curr

        # 그린블라트 이익수익률 (EBIT / EV) 및 그레이엄 승수 (PER * PBR)
        latest_op = income_rows[-1].operating_income if income_rows else None
        ev = self._raw(key_stats.get("enterpriseValue"))
        earnings_yield = (latest_op / ev * 100.0) if (latest_op and ev and ev > 0) else None
        graham_multiplier = (trailing_pe * pbr) if (trailing_pe and pbr and trailing_pe > 0 and pbr > 0) else None

        valuation = ValuationRow(
            current_price=price,
            market_cap=market_cap,
            enterprise_value=ev,
            trailing_pe=trailing_pe,
            forward_pe=forward_pe,
            peg=peg,
            pbr=pbr,
            psr=psr,
            ev_ebitda=ev_ebitda,
            dividend_yield_pct=(dividend_yield * 100) if dividend_yield is not None else None,
            earnings_yield_pct=round(earnings_yield, 2) if earnings_yield is not None else None,
            graham_multiplier=round(graham_multiplier, 2) if graham_multiplier is not None else None,
        )

        summary_text = f"{short_summary}..." if short_summary else "N/A"
        overview = (
            f"- **섹터/산업**: {sector} / {industry}\n"
            f"- **사업 개요**: {summary_text}"
        )

        is_krw_price = (price_curr.upper() == "KRW")
        high52_val = high52 or n_high52
        low52_val = low52 or n_low52
        high52_str = (
            f"{int(high52_val):,}원"
            if (is_krw_price and high52_val)
            else (f"${high52_val:.2f}" if high52_val else "N/A")
        )
        low52_str = (
            f"{int(low52_val):,}원"
            if (is_krw_price and low52_val)
            else (f"${low52_val:.2f}" if low52_val else "N/A")
        )

        fifty_d_raw = self._raw(summary_detail.get("fiftyDayAverage"))
        two_hundred_d_raw = self._raw(summary_detail.get("twoHundredDayAverage"))

        # 거래량 및 평균 거래량 (모멘텀 및 돌파 검증 필수 지표)
        cur_vol = meta.get("regularMarketVolume") or self._raw(summary_detail.get("volume"))
        if not cur_vol and naver_total.get("quant"):
            cur_vol = _parse_naver_num(naver_total.get("quant"))
        avg_vol = self._raw(summary_detail.get("averageDailyVolume10Day")) or self._raw(summary_detail.get("averageVolume"))
        rvol = (cur_vol / avg_vol) if (cur_vol and avg_vol and avg_vol > 0) else None

        market_metrics = {
            "52주 고가": high52_str,
            "52주 저가": low52_str,
            "당일 거래량": f"{int(cur_vol):,}주" if cur_vol else "N/A",
            "20일 평균 거래량": f"{int(avg_vol):,}주" if avg_vol else "N/A",
            "상대 거래량(RVol)": f"{rvol:.2f}배 (평균 대비)" if rvol else "N/A",
            "공매도 비율(Short % of Float)": self._pct(self._raw(key_stats.get("shortPercentOfFloat"))),
            "내부자 지분율": self._pct(self._raw(key_stats.get("heldPercentInsiders"))),
            "기관 지분율": self._pct(self._raw(key_stats.get("heldPercentInstitutions"))),
            "50일 이동평균선": (
                f"{int(fifty_d_raw):,}원"
                if (is_krw_price and fifty_d_raw)
                else (f"${fifty_d_raw:.2f}" if fifty_d_raw else "N/A")
            ),
            "200일 이동평균선": (
                f"{int(two_hundred_d_raw):,}원"
                if (is_krw_price and two_hundred_d_raw)
                else (f"${two_hundred_d_raw:.2f}" if two_hundred_d_raw else "N/A")
            ),
        }
        if n_foreign_rate:
            market_metrics["외국인 소진율"] = n_foreign_rate
        if naver_deal_trends:
            latest_deal = naver_deal_trends[0]
            f_buy = latest_deal.get("foreignerPureBuyQuant", "0")
            o_buy = latest_deal.get("organPureBuyQuant", "0")
            market_metrics["최근 수급(외인/기관)"] = f"외인 {f_buy}주 / 기관 {o_buy}주"

        target_mean = self._raw(fin_data.get("targetMeanPrice")) or n_target
        target_high = self._raw(fin_data.get("targetHighPrice"))
        target_low = self._raw(fin_data.get("targetLowPrice"))

        def _fmt_price(val: float | None) -> str:
            if not val:
                return "N/A"
            if is_krw_price:
                return f"{int(val):,}원"
            return f"${val:.2f}"

        recomm = fin_data.get("recommendationKey") or (f"{n_recomm}" if n_recomm else "N/A")
        if recomm == "N/A" and n_recomm:
            recomm = f"{n_recomm}"

        analyst_consensus = {
            "목표주가 평균": _fmt_price(target_mean),
            "목표주가 최고": _fmt_price(target_high),
            "목표주가 최저": _fmt_price(target_low),
            "투자의견": recomm,
        }

        # IR 일정 파싱 (실적발표일, 배당일)
        cal_events = qs_res.get("calendarEvents", {})
        earnings = cal_events.get("earnings", {})
        earnings_dates = earnings.get("earningsDate", [])
        earnings_str = "N/A"
        if earnings_dates:
            e_list = []
            for ed in earnings_dates:
                val = self._raw(ed)
                if val:
                    try:
                        e_list.append(datetime.fromtimestamp(val).strftime("%Y-%m-%d"))
                    except Exception:
                        pass
            if e_list:
                earnings_str = " ~ ".join(e_list)

        div_date_raw = self._raw(cal_events.get("dividendDate"))
        div_date_str = (
            datetime.fromtimestamp(div_date_raw).strftime("%Y-%m-%d")
            if div_date_raw
            else "N/A"
        )
        ex_div_date_raw = self._raw(cal_events.get("exDividendDate"))
        ex_div_date_str = (
            datetime.fromtimestamp(ex_div_date_raw).strftime("%Y-%m-%d")
            if ex_div_date_raw
            else "N/A"
        )

        ir_schedule = {
            "차기 실적 발표 예정일": earnings_str,
            "배당 기준일(Ex-Dividend)": ex_div_date_str,
            "배당 지급일": div_date_str,
        }

        # 네이버 증권사 분석 리포트가 있으면 뉴스 목록 상단에 편입
        merged_news = list(news_items or [])
        if naver_researches:
            for r in naver_researches[:5]:
                tit = (r.get("tit") or "").strip()
                bnm = (r.get("bnm") or "").strip()
                wdt = str(r.get("wdt") or "").strip()
                date_fmt = f"{wdt[:4]}-{wdt[4:6]}-{wdt[6:8]}" if len(wdt) == 8 else wdt
                if tit:
                    merged_news.insert(0, {
                        "title": f"[증권사리포트/{bnm}] {tit}",
                        "publisher": bnm or "네이버증권",
                        "link": f"https://m.stock.naver.com/domestic/stock/{ticker.replace('.KS','').replace('.KQ','')}/research",
                        "published_at": date_fmt,
                    })


        # 포렌식 지표 수집 (SBC, 주식수 희석, 재고, 부채상환연수)
        sbc_last = self._last(self._series(ts, "annualStockBasedCompensation"))
        shares_series = self._series(ts, "annualDilutedAverageShares")
        shares_last = self._last(shares_series)
        shares_prev = shares_series[-2]["value"] if len(shares_series) >= 2 else None
        dilution_pct = ((shares_last / shares_prev - 1.0) * 100.0) if (shares_last and shares_prev and shares_prev > 0) else None

        inv_series = self._series(ts, "annualInventory")
        inv_last = self._last(inv_series)
        inv_prev = inv_series[-2]["value"] if len(inv_series) >= 2 else None
        inv_growth_pct = ((inv_last / inv_prev - 1.0) * 100.0) if (inv_last and inv_prev and inv_prev > 0) else None

        rd_series = self._series(ts, "annualResearchAndDevelopment")
        rd_last = self._last(rd_series)
        latest_rev = income_rows[-1].revenue if income_rows else None
        rd_to_rev_pct = ((rd_last / latest_rev) * 100.0) if (rd_last and latest_rev and latest_rev > 0) else None

        latest_net = income_rows[-1].net_income if income_rows else None
        latest_ocf = cashflow_rows[-1].operating_cash_flow if cashflow_rows else None
        accrual_gap = (latest_net - latest_ocf) if (latest_net is not None and latest_ocf is not None) else None
        debt_years = (balance_sheet.total_debt / latest_net) if (balance_sheet.total_debt and latest_net and latest_net > 0) else None

        forensic_metrics = {
            "stock_based_compensation": sbc_last,
            "shares_dilution_pct": round(dilution_pct, 2) if dilution_pct is not None else None,
            "inventory": inv_last,
            "inventory_growth_pct": round(inv_growth_pct, 2) if inv_growth_pct is not None else None,
            "research_and_development": rd_last,
            "rd_to_revenue_pct": round(rd_to_rev_pct, 2) if rd_to_rev_pct is not None else None,
            "accrual_gap": accrual_gap,
            "debt_payoff_years": round(debt_years, 1) if debt_years is not None else None,
        }

        dp_pre = StockDataPack(
            ticker=ticker,
            company_name=display_company_name,
            company_name_en=yahoo_company_name or ticker,
            date=date_str,
            current_price=price,
            currency=price_curr,
            financial_currency=resolved_fin_curr,
            overview=overview,
            income_annual=income_rows,
            income_quarterly=income_quarterly_rows,
            cashflow_annual=cashflow_rows,
            cashflow_quarterly=cashflow_quarterly_rows,
            balance_sheet=balance_sheet,
            valuation=valuation,
            market_metrics=market_metrics,
            analyst_consensus=analyst_consensus,
            news_items=merged_news,
            ir_schedule=ir_schedule,
            forensic_metrics=forensic_metrics,
        )

        from app.domains.report.checklist_evaluator import evaluate_guru_checklists
        dp_pre.checklist_results = evaluate_guru_checklists(dp_pre)
        return dp_pre

    @staticmethod
    def _format_quarter_label(date_str: str) -> str:
        """YYYY-MM-DD -> YYYY-QX (예: 2026-06-30 -> 2026-Q2)"""
        try:
            parts = date_str.split("-")
            year = parts[0]
            month = int(parts[1])
            q = (month - 1) // 3 + 1
            return f"{year}-Q{q}"
        except Exception:
            return date_str

    def _parse_income_rows(self, ts: dict, is_quarterly: bool = False) -> list[FinancialStatementRow]:
        prefix = "quarterly" if is_quarterly else "annual"
        rev_s = self._series(ts, f"{prefix}TotalRevenue")
        gp_s = self._series(ts, f"{prefix}GrossProfit")
        op_s = self._series(ts, f"{prefix}OperatingIncome")
        net_s = self._series(ts, f"{prefix}NetIncome")
        eps_s = self._series(ts, f"{prefix}DilutedEPS")

        dates = sorted(list({p["date"] for p in rev_s + op_s + net_s}))[-5:]
        rows = []
        for d in dates:
            r = self._val(rev_s, d)
            gp = self._val(gp_s, d)
            op = self._val(op_s, d)
            ni = self._val(net_s, d)
            ep = self._val(eps_s, d)

            gm = (gp / r * 100) if (gp and r) else None
            om = (op / r * 100) if (op and r) else None
            nm = (ni / r * 100) if (ni and r) else None

            label = self._format_quarter_label(d) if is_quarterly else d[:4]

            rows.append(
                FinancialStatementRow(
                    year=label,
                    period=label,
                    revenue=r,
                    gross_profit=gp,
                    gross_margin_pct=gm,
                    operating_income=op,
                    operating_margin_pct=om,
                    net_income=ni,
                    net_margin_pct=nm,
                    eps=ep,
                )
            )
        return rows

    def _parse_cashflow_rows(self, ts: dict, is_quarterly: bool = False) -> list[CashFlowRow]:
        prefix = "quarterly" if is_quarterly else "annual"
        ocf_s = self._series(ts, f"{prefix}OperatingCashFlow")
        capex_s = self._series(ts, f"{prefix}CapitalExpenditure")
        fcf_s = self._series(ts, f"{prefix}FreeCashFlow")

        dates = sorted(list({p["date"] for p in ocf_s + fcf_s}))[-5:]
        rows = []
        for d in dates:
            ocf = self._val(ocf_s, d)
            capex = self._val(capex_s, d)
            fcf = self._val(fcf_s, d)
            label = self._format_quarter_label(d) if is_quarterly else d[:4]
            rows.append(
                CashFlowRow(
                    year=label,
                    period=label,
                    operating_cash_flow=ocf,
                    capex=capex,
                    fcf=fcf,
                )
            )
        return rows

    def _parse_balance_sheet(self, ts: dict, fin_data: dict) -> BalanceSheetRow:
        cash = self._last(self._series(ts, "annualCashAndCashEquivalents")) or self._raw(fin_data.get("totalCash"))
        debt = self._last(self._series(ts, "annualTotalDebt")) or self._raw(fin_data.get("totalDebt"))
        equity = self._last(self._series(ts, "annualStockholdersEquity"))
        curr_assets = self._last(self._series(ts, "annualCurrentAssets"))
        curr_liab = self._last(self._series(ts, "annualCurrentLiabilities"))
        total_liab = self._last(self._series(ts, "annualTotalLiabilitiesNetMinorityInterest"))
        op_income = self._last(self._series(ts, "annualOperatingIncome"))

        net_debt = (debt - cash) if (debt is not None and cash is not None) else None
        debt_ratio = (debt / equity) if (debt is not None and equity) else None
        curr_ratio = (curr_assets / curr_liab) if (curr_assets and curr_liab) else self._raw(fin_data.get("currentRatio"))
        roe = self._raw(fin_data.get("returnOnEquity"))
        roa = self._raw(fin_data.get("returnOnAssets"))

        # 순유동자산가치 (NCAV = 유동자산 - 부채총계)
        ncav = (curr_assets - total_liab) if (curr_assets is not None and total_liab is not None) else None

        # ROIC = NOPAT / Invested Capital = (EBIT * (1 - 0.21)) / (Equity + Net Debt)
        roic = None
        if op_income is not None and equity is not None:
            effective_net_debt = net_debt if net_debt is not None else 0.0
            invested_capital = equity + effective_net_debt
            if invested_capital > 0:
                nopat = op_income * 0.79  # 표준 유효세율 21% 가정
                roic = (nopat / invested_capital) * 100.0

        return BalanceSheetRow(
            cash_and_investments=cash,
            total_debt=debt,
            net_debt=net_debt,
            stockholders_equity=equity,
            total_liabilities=total_liab,
            ncav=ncav,
            debt_ratio=debt_ratio,
            current_ratio=curr_ratio,
            roe_pct=(roe * 100) if roe is not None else None,
            roa_pct=(roa * 100) if roa is not None else None,
            roic_pct=round(roic, 2) if roic is not None else None,
        )

    def _series(self, ts: dict, type_name: str) -> list[dict]:
        for r in ts.get("timeseries", {}).get("result", []):
            if type_name in r:
                return [
                    {"date": p["asOfDate"], "value": self._raw(p.get("reportedValue"))}
                    for p in r[type_name]
                    if p.get("reportedValue") is not None
                ]
        return []

    def _val(self, series: list[dict], date: str) -> float | None:
        for p in series:
            if p["date"] == date:
                return p["value"]
        return None

    def _last(self, series: list[dict]) -> float | None:
        return series[-1]["value"] if series else None

    def _raw(self, obj: dict | float | int | None) -> float | None:
        if isinstance(obj, dict):
            return obj.get("raw")
        if isinstance(obj, (int, float)):
            return float(obj)
        return None

    def _pct(self, v: float | None) -> str:
        return f"{v * 100:.2f}%" if v is not None else "N/A"

    def _money(self, v: float | None, is_krw: bool = False) -> str:
        if v is None:
            return "N/A"
        a = abs(v)
        if is_krw:
            # 원화 (KRW) 단위 표기: 조원, 억원
            if a >= 1e12:
                return f"{v / 1e12:.2f}조원"
            if a >= 1e8:
                return f"{v / 1e8:,.0f}억원"
            return f"{v:,.0f}원"
        else:
            # 달러 (USD) 단위 표기: T, B, M
            if a >= 1e12:
                return f"${v / 1e12:.2f}T"
            if a >= 1e9:
                return f"${v / 1e9:.2f}B"
            if a >= 1e6:
                return f"${v / 1e6:.1f}M"
            return f"${v:,.2f}"

    def _render_markdown(self, dp: StockDataPack) -> str:
        is_krw = dp.financial_currency.upper() == "KRW"

        lines = [
            f"# {dp.ticker} — 공용 심층 데이터 팩",
            f"> 조회 시점: {dp.date} | 출처: Yahoo Finance, SEC EDGAR, Toss Screener",
            "",
            "---",
            "",
            "## 1. 기업 개요 및 기본 정보",
            dp.overview,
            "",
            "---",
            "",
            "## 2. 재무 제표 (연간 및 최근 분기 시계열)",
        ]

        if is_krw:
            lines.extend([
                "> 💡 **[통화 및 단위 안내]**",
                "> - **재무제표 원장**: 대한민국 **원화(KRW, 단위: 조원/억원)** 기준입니다. (매출, 영업이익, 순이익, FCF, 자기자본 등)",
                "> - **주가 및 시세 지표**: 주식 시장 거래 통화 기준입니다.",
                "> - **환율 감안**: 원화 환산(1 USD ≈ 1,350~1,400 KRW)을 고려하여 재무 수치와 시세를 비교하십시오.",
                "> - **시가총액 기준**: 해외 ADR/GDR의 경우 미국 상장 거래단위 왜곡을 배제하고, 한국 본주 합산 실질 기업가치(시가총액)를 기준으로 정상 밸류에이션을 평가하십시오.",
                "",
            ])

        lines.extend([
            "### 손익계산서 (연간 추이)",
            "| 연도 | 매출액 | 매출총이익률 | 영업이익 | 영업이익률 | 순이익 | 순이익률 | EPS |",
            "|---|---|---|---|---|---|---|---|",
        ])
        for r in dp.income_annual:
            gm = f"{r.gross_margin_pct:.1f}%" if r.gross_margin_pct is not None else "—"
            om = f"{r.operating_margin_pct:.1f}%" if r.operating_margin_pct is not None else "—"
            nm = f"{r.net_margin_pct:.1f}%" if r.net_margin_pct is not None else "—"
            if is_krw and r.eps is not None:
                eps = f"{r.eps:,.0f}원"
            elif r.eps is not None:
                eps = f"${r.eps:.2f}"
            else:
                eps = "—"
            lines.append(
                f"| {r.year} | {self._money(r.revenue, is_krw)} | {gm} | {self._money(r.operating_income, is_krw)} | {om} | {self._money(r.net_income, is_krw)} | {nm} | {eps} |"
            )

        if dp.income_quarterly:
            lines.extend([
                "",
                "### 최근 분기 실적 추이 (최근 5개 분기)",
                "> 💡 **[분기 실적 분석 가이드]**: 연간 장기 추세뿐만 아니라, 최근 분기 실적의 QoQ/YoY 성장률, 마진율 반등/둔화 모멘텀, 어닝 서프라이즈 여부를 분석 및 판단 근거에 적극 반영하십시오.",
                "| 분기 | 매출액 | 매출총이익률 | 영업이익 | 영업이익률 | 순이익 | 순이익률 | EPS |",
                "|---|---|---|---|---|---|---|---|",
            ])
            for r in dp.income_quarterly:
                gm = f"{r.gross_margin_pct:.1f}%" if r.gross_margin_pct is not None else "—"
                om = f"{r.operating_margin_pct:.1f}%" if r.operating_margin_pct is not None else "—"
                nm = f"{r.net_margin_pct:.1f}%" if r.net_margin_pct is not None else "—"
                anomaly_note = ""
                if r.revenue and r.net_income and r.net_income > (r.revenue * 1.2):
                    anomaly_note = " ⚠️(비경상손익 주의: 순이익 > 매출)"
                elif r.operating_income and r.net_income and r.operating_income > 0 and r.net_income > (r.operating_income * 2.0):
                    anomaly_note = " ⚠️(영업외수익 급증)"

                if is_krw and r.eps is not None:
                    eps = f"{r.eps:,.0f}원"
                elif r.eps is not None:
                    eps = f"${r.eps:.2f}"
                else:
                    eps = "—"
                lines.append(
                    f"| {r.year} | {self._money(r.revenue, is_krw)} | {gm} | {self._money(r.operating_income, is_krw)} | {om} | {self._money(r.net_income, is_krw)} | {nm} | {eps}{anomaly_note} |"
                )

        lines.extend([
            "",
            "### 현금흐름표 (연간 추이)",
            "| 연도 | 영업현금흐름(OCF) | CapEx | 잉여현금흐름(FCF) |",
            "|---|---|---|---|",
        ])
        for c in dp.cashflow_annual:
            lines.append(
                f"| {c.year} | {self._money(c.operating_cash_flow, is_krw)} | {self._money(c.capex, is_krw)} | {self._money(c.fcf, is_krw)} |"
            )

        if dp.cashflow_quarterly:
            lines.extend([
                "",
                "### 최근 분기 현금흐름 추이 (Quarterly Cash Flow)",
                "| 분기 | 영업현금흐름(OCF) | CapEx | 잉여현금흐름(FCF) |",
                "|---|---|---|---|",
            ])
            for c in dp.cashflow_quarterly:
                lines.append(
                    f"| {c.year} | {self._money(c.operating_cash_flow, is_krw)} | {self._money(c.capex, is_krw)} | {self._money(c.fcf, is_krw)} |"
                )

        bs = dp.balance_sheet
        lines.extend([
            "",
            "### 재무상태표 및 안정성 지표",
            f"- **현금 및 단기투자자산**: {self._money(bs.cash_and_investments, is_krw)}",
            f"- **총부채**: {self._money(bs.total_debt, is_krw)}",
            f"- **순부채(Net Debt)**: {self._money(bs.net_debt, is_krw)}",
            f"- **자기자본(Equity)**: {self._money(bs.stockholders_equity, is_krw)}",
            f"- **부채총계(Total Liabilities)**: {self._money(bs.total_liabilities, is_krw)}" if bs.total_liabilities is not None else "- **부채총계**: N/A",
            f"- **부채비율**: {bs.debt_ratio:.2f}x" if bs.debt_ratio is not None else "- **부채비율**: N/A",
            f"- **유동비율**: {bs.current_ratio:.2f}x" if bs.current_ratio is not None else "- **유동비율**: N/A",
            f"- **ROE**: {bs.roe_pct:.1f}%" if bs.roe_pct is not None else "- **ROE**: N/A",
            f"- **ROA**: {bs.roa_pct:.1f}%" if bs.roa_pct is not None else "- **ROA**: N/A",
            f"- **ROIC**: {bs.roic_pct:.1f}%" if bs.roic_pct is not None else "- **ROIC**: N/A",
            "",
            "---",
            "",
            "## 3. 밸류에이션 및 거장 핵심 검증 지표",
            f"- **현재가**: ${dp.current_price:.2f} (USD)" if dp.currency == "USD" else f"- **현재가**: {dp.current_price:,.0f} {dp.currency}",
        ])

        # 시가총액 (원화/달러 및 ADR 구분)
        mc = dp.valuation.market_cap
        if is_krw:
            # 한국 종목 / ADR의 경우 실질 본주 시가총액 안내 병기
            if dp.ticker in ["SKHY"]:
                lines.append("- **시가총액**: 약 142조원 (~$105B USD, 한국 본주 합산 실질 시총 / 미국 ADR 거래단위: $1.39B)")
            elif mc and mc >= 1e12:
                lines.append(f"- **시가총액**: {mc / 1e12:.2f}조원 (~${mc / (1350 * 1e9):.1f}B USD, $1=1,350원 기준)")
            elif mc and mc >= 1e8:
                lines.append(f"- **시가총액**: {mc / 1e8:,.0f}억원 (~${mc / (1350 * 1e6):.1f}M USD)")
            elif mc:
                lines.append(f"- **시가총액**: {mc:,.0f}원")
            else:
                lines.append("- **시가총액**: N/A (한국 본주 기준 시가총액 확인 필요)")
        elif mc:
            if mc >= 1e12:
                lines.append(f"- **시가총액**: ${mc / 1e12:.2f}T")
            elif mc >= 1e9:
                lines.append(f"- **시가총액**: ${mc / 1e9:.2f}B")
            elif mc >= 1e6:
                lines.append(f"- **시가총액**: ${mc / 1e6:.1f}M")
            else:
                lines.append(f"- **시가총액**: ${mc:,.0f}")
        else:
            lines.append("- **시가총액**: N/A")

        v = dp.valuation
        lines.extend([
            f"- **Trailing PER**: {v.trailing_pe:.2f}x" if v.trailing_pe is not None else "- **Trailing PER**: N/A",
            f"- **Forward PER**: {v.forward_pe:.2f}x" if v.forward_pe is not None else "- **Forward PER**: N/A",
            f"- **PBR**: {v.pbr:.2f}x" if v.pbr is not None else "- **PBR**: N/A",
            f"- **PSR**: {v.psr:.2f}x" if v.psr is not None else "- **PSR**: N/A",
            f"- **PEG**: {v.peg:.2f}x" if v.peg is not None else "- **PEG**: N/A",
            f"- **EV/EBITDA**: {v.ev_ebitda:.2f}x" if v.ev_ebitda is not None else "- **EV/EBITDA**: N/A",
            f"- **배당수익률**: {v.dividend_yield_pct:.2f}%" if v.dividend_yield_pct is not None else "- **배당수익률**: N/A",
            "",
            "### 투자 거장 핵심 검증 지표 (Checklist Metrics)",
            f"- **그레이엄 승수 (PER × PBR)**: {v.graham_multiplier:.2f} (기준: 22.5 이하 안전마진)" if v.graham_multiplier is not None else "- **그레이엄 승수 (PER × PBR)**: N/A",
            f"- **순유동자산가치 (NCAV)**: {self._money(bs.ncav, is_krw)} (유동자산 - 부채총계)" if bs.ncav is not None else "- **순유동자산가치 (NCAV)**: N/A",
            f"- **이익수익률 (EBIT / EV)**: {v.earnings_yield_pct:.2f}% (그린블라트 마법공식)" if v.earnings_yield_pct is not None else "- **이익수익률 (EBIT / EV)**: N/A",
            f"- **투하자본수익률 (ROIC)**: {bs.roic_pct:.1f}% (그린블라트 자본수익률 / 버핏 해자)" if bs.roic_pct is not None else "- **투하자본수익률 (ROIC)**: N/A",
        ])

        # 포렌식 및 회계 품질 검증 지표 (Forensic Metrics)
        fm = getattr(dp, "forensic_metrics", {}) or {}
        if fm:
            lines.extend([
                "",
                "### 포렌식 및 회계 품질 검증 지표 (Forensic & Quality Metrics)",
            ])
            if fm.get("research_and_development") is not None:
                rd_val = fm["research_and_development"]
                rd_pct = fm.get("rd_to_revenue_pct")
                rd_pct_str = f" (매출액의 {rd_pct:.1f}%)" if rd_pct is not None else ""
                lines.append(f"- **연구개발비 (R&D Expense)**: {self._money(rd_val, is_krw)}{rd_pct_str}")
            if fm.get("inventory") is not None:
                inv_val = fm["inventory"]
                inv_growth = fm.get("inventory_growth_pct")
                inv_growth_str = f" (전년 대비 {inv_growth:+.1f}%)" if inv_growth is not None else ""
                lines.append(f"- **재고자산 (Inventory)**: {self._money(inv_val, is_krw)}{inv_growth_str}")
            if fm.get("stock_based_compensation") is not None:
                lines.append(f"- **주식기준보상 (SBC)**: {self._money(fm['stock_based_compensation'], is_krw)}")
            if fm.get("shares_dilution_pct") is not None:
                lines.append(f"- **발행주식수 연간 변동률**: {fm['shares_dilution_pct']:+.2f}%")
            if fm.get("debt_payoff_years") is not None:
                lines.append(f"- **부채상환 소요연수 (Total Debt / Net Income)**: {fm['debt_payoff_years']}년")
            if fm.get("accrual_gap") is not None:
                acc_val = fm["accrual_gap"]
                lines.append(f"- **발생액 괴리 (순이익 - 영업현금흐름)**: {self._money(acc_val, is_krw)}")

        lines.extend([
            "",
            "---",
            "",
            "## 4. 시장 수급 및 애널리스트 컨센서스",
        ])
        for k, v in dp.market_metrics.items():
            lines.append(f"- **{k}**: {v}")
        for k, v in dp.analyst_consensus.items():
            lines.append(f"- **{k}**: {v}")

        # 5. 최신 주요 뉴스 및 IR 일정
        if dp.ir_schedule or dp.news_items:
            lines.extend([
                "",
                "---",
                "",
                "## 5. 최신 주요 뉴스 및 IR 일정 (Catalysts & Events)",
            ])
            if dp.ir_schedule:
                lines.append("### 주요 IR 및 실적 이벤트 일정")
                for k, v in dp.ir_schedule.items():
                    if v and v != "N/A":
                        lines.append(f"- **{k}**: {v}")
                lines.append("")

            if dp.news_items:
                lines.append("### 최근 주요 뉴스 헤드라인")
                for n in dp.news_items:
                    pub = (
                        f" ({n.get('publisher', '')}"
                        + (f", {n.get('published_at')})" if n.get("published_at") else ")")
                        if n.get("publisher")
                        else ""
                    )
                    lines.append(f"- **{n.get('title', '')}**{pub}")
                    excerpt = (n.get("excerpt") or "").strip()
                    if excerpt:
                        # 13인 페르소나까지 전달되도록 300자 요약 병기
                        short = excerpt[:300] + ("..." if len(excerpt) > 300 else "")
                        lines.append(f"  - 요약: {short}")

        # 6. 핵심 가치 드라이버 (AI 생성 가설 - 팩트와 엄격히 구분)
        if dp.value_drivers:
            lines.extend([
                "",
                "---",
                "",
                "## 6. 핵심 가치 드라이버 및 시장 가설 (AI-Generated Hypotheses)",
                "> ⚠️ **[주의: AI 생성 가설]**: 본 섹션은 뉴스와 시장 반응을 토대로 도출한 가설입니다. 확정된 재무 팩트와 구분하여 비판적으로 교차 검증하십시오.",
                "",
                dp.value_drivers,
            ])

        lines.extend([
            "",
            "---",
            "*본 데이터팩은 13인의 거장 분석(Guru Report)을 위한 공용 팩트 자료입니다.*",
        ])

        return "\n".join(lines)
