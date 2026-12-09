"""
Supabase 저장소: guru_votes 테이블 및 리포트 메타데이터 동기화
"""
import logging
from datetime import UTC, datetime, timedelta

from supabase import Client, create_client

from app.config.settings import settings

logger = logging.getLogger("supabase_repo")


class SupabaseRepo:
    def __init__(self):
        self._client: Client | None = None
        # korean_name 컬럼 미적용 DB(구 스키마) 감지 시 반복 쿼리/로그 폭주를 막는 서킷브레이커.
        # 최초 1회 42703(korean_name does not exist) 오류를 확인하면 True로 잠근다.
        self._korean_name_column_missing = False
        # timing_active_rounds 테이블 미생성(PGRST205) 감지 시 반복 쿼리/로그 폭주 방지.
        self._timing_active_rounds_missing = False
        if settings.SUPABASE_URL and settings.SUPABASE_SERVICE_ROLE_KEY:
            try:
                self._client = create_client(
                    settings.SUPABASE_URL, settings.SUPABASE_SERVICE_ROLE_KEY
                )
                logger.info("[Supabase] 클라이언트 초기화 성공")
            except Exception as e:
                logger.warning(f"[Supabase] 클라이언트 초기화 실패: {e}")

    def is_connected(self) -> bool:
        return self._client is not None

    async def save_full_report(
        self,
        date_str: str,
        ticker: str,
        company_name: str,
        current_price: float,
        verdict: str,
        overall_score: int,
        vote_summary: str,
        datapack_dict: dict,
        summaries_list: list[dict],
        final_report_md: str,
        extra_columns: dict | None = None,
    ) -> bool:
        """
        public.guru_reports 테이블에 전체 리포트 본문(데이터팩, 13인요약, 최종보고서 및 구조화 컬럼) 저장
        """
        if not self._client:
            logger.info(f"[Supabase] 설정 미제공 — guru_reports 건너뜀: {ticker} ({date_str})")
            return False

        report_id = f"{date_str}_{ticker.upper()}"
        row = {
            "id": report_id,
            "d": date_str,
            "ticker": ticker.upper(),
            "company_name": company_name,
            "current_price": current_price,
            "verdict": verdict,
            "overall_score": overall_score,
            "vote_summary": vote_summary,
            "datapack": datapack_dict,
            "summaries": summaries_list,
            "final_report": final_report_md,
        }

        # 확장 구조화 컬럼 병합 (DB에 해당 컬럼이 아직 없으면 실패할 수 있으므로 실패 시 기본 컬럼만으로 폴백)
        if extra_columns:
            for k, v in extra_columns.items():
                if v is not None:
                    row[k] = v

        try:
            self._client.table("guru_reports").upsert(row).execute()
            logger.info(f"[Supabase] guru_reports 본문 및 구조화 컬럼 저장 성공: {report_id}")
            return True
        except Exception as e:
            logger.warning(f"[Supabase] guru_reports 확장 저장 실패({e}) -> 기본 컬럼으로 폴백 시도")
            base_row = {
                "id": report_id,
                "d": date_str,
                "ticker": ticker.upper(),
                "company_name": company_name,
                "current_price": current_price,
                "verdict": verdict,
                "overall_score": overall_score,
                "vote_summary": vote_summary,
                "datapack": datapack_dict,
                "summaries": summaries_list,
                "final_report": final_report_md,
            }
            try:
                self._client.table("guru_reports").upsert(base_row).execute()
                logger.info(f"[Supabase] guru_reports 기본 컬럼 저장 성공: {report_id}")
                return True
            except Exception as e2:
                logger.error(f"[Supabase] guru_reports 기본 저장마저 실패 ({report_id}): {e2}")
                return False

    async def save_opinions(self, rows: list[dict]) -> bool:
        """
        public.guru_opinions 테이블에 13인 개별 평가 상세 행 저장
        """
        if not self._client or not rows:
            return False
        try:
            self._client.table("guru_opinions").upsert(rows, on_conflict="report_id,persona").execute()
            logger.info(f"[Supabase] guru_opinions {len(rows)}건 저장 성공 ({rows[0].get('report_id')})")
            return True
        except Exception as e:
            logger.warning(f"[Supabase] guru_opinions 저장 건너뜀 (테이블 미생성 또는 오류): {e}")
            return False

    async def save_metrics(self, row: dict) -> bool:
        """
        public.report_metrics 테이블에 데이터팩 핵심 재무/시장 지표 숫자 컬럼 저장
        """
        if not self._client or not row:
            return False
        try:
            self._client.table("report_metrics").upsert(row, on_conflict="report_id").execute()
            logger.info(f"[Supabase] report_metrics 저장 성공 ({row.get('report_id')})")
            return True
        except Exception as e:
            logger.warning(f"[Supabase] report_metrics 저장 건너뜀 (테이블 미생성 또는 오류): {e}")
            return False

    async def save_guru_votes(
        self,
        date_str: str,
        ticker: str,
        name: str,
        overall_score: int,
        scores_by_guru: dict[str, int],  # {g1: 0, g2: 1, ... g13: 2}
        screeners: list[str] | None = None,
    ) -> bool:
        """
        public.guru_votes 테이블에 13인의 거장 표결 결과 upsert (스크리너 대시보드 랭킹 연동)
        """
        if not self._client:
            logger.info(f"[Supabase] 설정 미제공 — guru_votes 건너뜀: {ticker} ({date_str})")
            return False

        row = {
            "d": date_str,
            "ticker": ticker.upper(),
            "name": name,
            "nation": "us",
            "screeners": screeners or ["공통"],
            "g0": overall_score,
        }

        # g1 ~ g13 채우기
        for i in range(1, 14):
            key = f"g{i}"
            if key in scores_by_guru:
                row[key] = scores_by_guru[key]

        try:
            self._client.table("guru_votes").upsert(row).execute()
            logger.info(f"[Supabase] guru_votes 점수 저장 성공: {ticker} (g0={overall_score})")
            return True
        except Exception as e:
            logger.error(f"[Supabase] guru_votes 저장 실패 ({ticker}): {e}")
            return False

    def get_reported_tickers_for_date(self, date_str: str) -> set[str]:
        """
        지정된 날짜(date_str, 예: '2026-10-01')에 이미 guru_reports 또는 guru_votes에
        등록된 종목 티커(대문자) 집합을 반환합니다.
        """
        if not self._client:
            return set()

        reported_tickers: set[str] = set()

        # 1. guru_reports 확인
        try:
            res_reports = (
                self._client.table("guru_reports")
                .select("ticker")
                .eq("d", date_str)
                .execute()
            )
            if res_reports.data:
                for row in res_reports.data:
                    if row.get("ticker"):
                        reported_tickers.add(row["ticker"].upper().strip())
        except Exception as e:
            logger.warning(f"[Supabase] {date_str} guru_reports 등록 종목 확인 중 오류: {e}")

        # 2. guru_votes 확인 (보조)
        try:
            res_votes = (
                self._client.table("guru_votes")
                .select("ticker")
                .eq("d", date_str)
                .execute()
            )
            if res_votes.data:
                for row in res_votes.data:
                    if row.get("ticker"):
                        reported_tickers.add(row["ticker"].upper().strip())
        except Exception as e:
            logger.warning(f"[Supabase] {date_str} guru_votes 등록 종목 확인 중 오류: {e}")

        return reported_tickers

    def list_report_tickers(self, limit: int = 2000) -> list[str]:
        """
        guru_reports 기준 티커 목록을 최신순으로 반환 (중복 제거).
        로고 워밍업 큐 시드에 사용합니다.
        """
        if not self._client:
            return []

        try:
            res = (
                self._client.table("guru_reports")
                .select("ticker")
                .order("created_at", desc=True)
                .limit(max(1, min(limit, 10000)))
                .execute()
            )
            seen: set[str] = set()
            ordered: list[str] = []
            for row in res.data or []:
                ticker = (row.get("ticker") or "").upper().strip()
                if not ticker or ticker in seen:
                    continue
                seen.add(ticker)
                ordered.append(ticker)
            return ordered
        except Exception as e:
            logger.warning(f"[Supabase] guru_reports 티커 목록 조회 실패: {e}")
            return []

    def save_log_sync(
        self,
        level: str,
        message: str,
        code: str = "LOG",
        context: dict | None = None,
        logger_name: str | None = None,
    ) -> bool:
        """
        public.error_logs 테이블에 동기적으로 단일 로그 이벤트 저장
        """
        if not self._client:
            return False

        row = {
            "level": level.upper(),
            "message": message,
            "code": code,
            "context": context or {},
            "logger_name": logger_name or "",
        }

        try:
            self._client.table("error_logs").insert(row).execute()
            return True
        except Exception:
            # 로깅 핸들러 내에서 호출될 수 있으므로 무한루프 방지를 위해 sys.stderr에만 출력하거나 안전 처리
            return False

    def save_logs_batch_sync(self, rows: list[dict]) -> bool:
        """
        public.error_logs 테이블에 여러 로그 이벤트를 일괄(batch) 저장
        """
        if not self._client or not rows:
            return False

        try:
            self._client.table("error_logs").insert(rows).execute()
            return True
        except Exception:
            return False

    async def save_log(
        self,
        level: str,
        message: str,
        code: str = "LOG",
        context: dict | None = None,
        logger_name: str | None = None,
    ) -> bool:
        """
        public.error_logs 테이블에 비동기적으로 단일 로그 이벤트 저장
        """
        return self.save_log_sync(
            level=level,
            message=message,
            code=code,
            context=context,
            logger_name=logger_name,
        )

    def delete_old_info_logs(self, hours: int = 24) -> int:
        """
        지정된 시간(기본 24시간) 이전의 INFO 레벨 시스템 로그 삭제
        - WARNING, ERROR, CRITICAL 로그는 감사 및 장애 분석을 위해 영구 보존
        - 반환값: 삭제된 로그 레코드 수
        """
        if not self._client:
            logger.info("[Supabase] 클라이언트 미연결 — 로그 정리 건너뜀")
            return 0

        cutoff = (datetime.now(UTC) - timedelta(hours=hours)).isoformat()
        try:
            res = (
                self._client.table("error_logs")
                .delete()
                .eq("level", "INFO")
                .lt("created_at", cutoff)
                .execute()
            )
            deleted_count = len(res.data) if res.data else 0
            logger.info(
                f"[Supabase] {hours}시간 이전 INFO 로그 정리 완료 "
                f"({deleted_count}건 삭제, 기준시각: {cutoff})"
            )
            return deleted_count
        except Exception as e:
            logger.error(f"[Supabase] INFO 로그 정리 중 오류 발생: {e}")
            return 0

    # ── Ticker Logo 캐시 ──────────────────────────────
    def get_ticker_logo(self, ticker: str) -> str | None:
        """ticker_logos에서 단일 티커 로고 URL 조회"""
        if not self._client:
            return None

        normalized = (ticker or "").strip().upper()
        if not normalized:
            return None

        try:
            res = (
                self._client.table("ticker_logos")
                .select("logo_image_url")
                .eq("ticker", normalized)
                .limit(1)
                .execute()
            )
            if res.data and res.data[0].get("logo_image_url"):
                return res.data[0]["logo_image_url"]
        except Exception as e:
            logger.warning(f"[Supabase] ticker_logos 단일 조회 실패 ({normalized}): {e}")
        return None

    def get_ticker_logos(self, tickers: list[str]) -> dict[str, str]:
        """ticker_logos에서 여러 티커 로고 URL 조회"""
        if not self._client or not tickers:
            return {}

        normalized = sorted({(t or "").strip().upper() for t in tickers if (t or "").strip()})
        if not normalized:
            return {}

        try:
            res = (
                self._client.table("ticker_logos")
                .select("ticker,logo_image_url")
                .in_("ticker", normalized)
                .execute()
            )
            mapping: dict[str, str] = {}
            for row in res.data or []:
                ticker = (row.get("ticker") or "").strip().upper()
                logo = row.get("logo_image_url")
                if ticker and logo and (logo.startswith("http://") or logo.startswith("https://")):
                    mapping[ticker] = logo
            return mapping
        except Exception as e:
            logger.warning(f"[Supabase] ticker_logos 일괄 조회 실패: {e}")
            return {}

    def upsert_ticker_logo(
        self,
        ticker: str,
        logo_image_url: str | None,
        stock_code: str | None = None,
        source: str = "toss_screener",
        korean_name: str | None = None,
        english_name: str | None = None,
    ) -> bool:
        """ticker_logos에 티커별 로고 URL/한글명/영문명 저장/갱신"""
        if not self._client:
            return False

        normalized = (ticker or "").strip().upper()
        logo = (logo_image_url or "").strip()
        name = (korean_name or "").strip()
        eng_name = (english_name or "").strip()
        # 서킷브레이커가 올라간 DB에는 korean_name을 아예 싣지 않는다(헛 저장/재시도 방지).
        if self._korean_name_column_missing:
            name = ""
        # 로고도 한글명도 영문명도 없으면 저장할 의미가 없음
        if not normalized or (not logo and not name and not eng_name):
            return False

        row: dict = {
            "ticker": normalized,
            "stock_code": stock_code,
            "logo_image_url": logo or None,
            "source": source,
            "updated_at": datetime.now(UTC).isoformat(),
        }
        if name:
            row["korean_name"] = name
        if eng_name:
            row["english_name"] = eng_name

        try:
            self._client.table("ticker_logos").upsert(row, on_conflict="ticker").execute()
            return True
        except Exception as e:
            err_str = str(e)
            # 구 스키마에서 english_name 또는 korean_name 컬럼이 없는 경우 폴백
            removed_any = False
            if eng_name and ("english_name" in err_str):
                row.pop("english_name", None)
                removed_any = True
            if name and ("korean_name" in err_str):
                self._mark_korean_name_column_missing(e)
                row.pop("korean_name", None)
                removed_any = True

            if removed_any:
                if not row.get("logo_image_url") and not row.get("korean_name"):
                    return False
                try:
                    self._client.table("ticker_logos").upsert(row, on_conflict="ticker").execute()
                    return True
                except Exception as e2:
                    logger.warning(f"[Supabase] ticker_logos 저장 실패 ({normalized}): {e2}")
                    return False
            logger.warning(f"[Supabase] ticker_logos 저장 실패 ({normalized}): {e}")
            return False

    def upsert_ticker_logos(
        self,
        items: list[dict],
    ) -> bool:
        """ticker_logos에 여러 티커 로고 URL 일괄 저장/갱신 (배치)"""
        if not self._client or not items:
            return False

        rows = []
        now = datetime.now(UTC).isoformat()
        for item in items:
            ticker = (item.get("ticker") or "").strip().upper()
            logo = (item.get("logo_image_url") or "").strip()
            name = (item.get("korean_name") or "").strip()
            # 서킷브레이커가 올라간 DB에는 korean_name을 아예 싣지 않는다.
            if self._korean_name_column_missing:
                name = ""
            if not ticker or (not logo and not name):
                continue
            row: dict = {
                "ticker": ticker,
                "stock_code": item.get("stock_code"),
                "logo_image_url": logo or None,
                "source": item.get("source", "toss_screener"),
                "updated_at": now,
            }
            if name:
                row["korean_name"] = name
            rows.append(row)

        if not rows:
            return False

        try:
            self._client.table("ticker_logos").upsert(rows, on_conflict="ticker").execute()
            return True
        except Exception as e:
            if "korean_name" in str(e):
                self._mark_korean_name_column_missing(e)
                for row in rows:
                    row.pop("korean_name", None)
                rows = [r for r in rows if r.get("logo_image_url")]
                if not rows:
                    return False
                try:
                    self._client.table("ticker_logos").upsert(rows, on_conflict="ticker").execute()
                    return True
                except Exception as e2:
                    logger.warning(f"[Supabase] ticker_logos 일괄 저장 실패 ({len(rows)}건): {e2}")
                    return False
            logger.warning(f"[Supabase] ticker_logos 일괄 저장 실패 ({len(rows)}건): {e}")
            return False

    def _mark_korean_name_column_missing(self, err: Exception) -> bool:
        """
        오류가 'korean_name 컬럼 없음(42703)'이면 서킷브레이커를 올리고 True 반환.
        최초 1회에만 경고를 남기고, 이후에는 재쿼리/재시도를 하지 않는다.
        """
        text = str(err)
        if "korean_name" in text and ("42703" in text or "does not exist" in text):
            if not self._korean_name_column_missing:
                self._korean_name_column_missing = True
                logger.warning(
                    "[Supabase] ticker_logos.korean_name 컬럼이 없어 한글명 캐시를 비활성화합니다. "
                    "scripts/migration_ticker_korean_name.sql 을 Supabase SQL Editor에서 실행하면 "
                    "한글명 표시가 활성화됩니다. (로고 캐시는 정상 동작)"
                )
            return True
        return False

    def get_ticker_names(self, tickers: list[str]) -> dict[str, str]:
        """ticker_logos에서 여러 티커 한글명 일괄 조회"""
        if not self._client or not tickers:
            return {}
        # 서킷브레이커: korean_name 컬럼이 없다고 확인된 DB에는 재쿼리하지 않는다.
        if self._korean_name_column_missing:
            return {}

        normalized = sorted({(t or "").strip().upper() for t in tickers if (t or "").strip()})
        if not normalized:
            return {}

        try:
            res = (
                self._client.table("ticker_logos")
                .select("ticker,korean_name")
                .in_("ticker", normalized)
                .execute()
            )
            mapping: dict[str, str] = {}
            for row in res.data or []:
                ticker = (row.get("ticker") or "").strip().upper()
                name = (row.get("korean_name") or "").strip()
                if ticker and name:
                    mapping[ticker] = name
            return mapping
        except Exception as e:
            # 구 스키마(DB에 korean_name 미적용)에서는 빈 결과로 폴백
            if self._mark_korean_name_column_missing(e):
                return {}
            logger.warning(f"[Supabase] ticker_logos 한글명 조회 실패: {e}")
            return {}

    # ── P2. 성과 추적 및 감사 테이블 저장 메서드 ──
    def save_report_outcomes(self, rows: list[dict]) -> bool:
        """public.report_outcomes 테이블에 리포트 종합 성과 추적 행 upsert."""
        if not self._client or not rows:
            return False
        try:
            self._client.table("report_outcomes").upsert(
                rows, on_conflict="report_id,horizon_days"
            ).execute()
            logger.info(f"[Supabase] report_outcomes {len(rows)}건 저장 성공")
            return True
        except Exception as e:
            logger.warning(f"[Supabase] report_outcomes 저장 실패: {e}")
            return False

    def save_opinion_outcomes(self, rows: list[dict]) -> bool:
        """public.guru_opinion_outcomes 테이블에 페르소나별 성과 추적 행 upsert."""
        if not self._client or not rows:
            return False
        try:
            self._client.table("guru_opinion_outcomes").upsert(
                rows, on_conflict="opinion_id,horizon_days"
            ).execute()
            logger.info(f"[Supabase] guru_opinion_outcomes {len(rows)}건 저장 성공")
            return True
        except Exception as e:
            logger.warning(f"[Supabase] guru_opinion_outcomes 저장 실패: {e}")
            return False

    def save_opinion_checks(self, rows: list[dict]) -> bool:
        """public.guru_opinion_checks 테이블에 체크리스트 세부 감사 내역 저장."""
        if not self._client or not rows:
            return False
        try:
            self._client.table("guru_opinion_checks").insert(rows).execute()
            logger.info(f"[Supabase] guru_opinion_checks {len(rows)}건 저장 성공")
            return True
        except Exception as e:
            logger.warning(f"[Supabase] guru_opinion_checks 저장 건너뜀 (테이블 미생성 등): {e}")
            return False

    def save_report_run(self, run_dict: dict) -> bool:
        """public.report_runs 테이블에 보고서 생성 실행 이력 저장."""
        if not self._client or not run_dict:
            return False
        try:
            self._client.table("report_runs").insert(run_dict).execute()
            logger.info(f"[Supabase] report_runs 실행 기록 저장 성공 ({run_dict.get('report_id')})")
            return True
        except Exception as e:
            logger.warning(f"[Supabase] report_runs 저장 건너뜀 (테이블 미생성 등): {e}")
            return False

    def get_reports_for_outcomes(self, max_date_str: str, limit: int = 500) -> list[dict]:
        """기준일 이전의 guru_reports 조회 (성과 추적 워커용)."""
        if not self._client:
            return []
        try:
            res = (
                self._client.table("guru_reports")
                .select("id,d,ticker,current_price,verdict,fair_value")
                .lte("d", max_date_str)
                .order("d", desc=True)
                .limit(limit)
                .execute()
            )
            return res.data or []
        except Exception as e:
            logger.warning(f"[Supabase] guru_reports 성과 추적 대상 조회 실패: {e}")
            return []

    def get_opinions_by_report_id(self, report_id: str) -> list[dict]:
        """특정 리포트의 guru_opinions 행 목록 조회."""
        if not self._client:
            return []
        try:
            res = (
                self._client.table("guru_opinions")
                .select("id,report_id,persona,verdict,confidence")
                .eq("report_id", report_id)
                .execute()
            )
            return res.data or []
        except Exception as e:
            logger.warning(f"[Supabase] guru_opinions 조회 실패 ({report_id}): {e}")
            return []

    def save_market_briefing(self, briefing_dict: dict) -> bool:
        """public.market_briefings 테이블에 일일 마켓&커뮤니티 브리핑 저장 (upsert)."""
        if not self._client or not briefing_dict:
            return False
        try:
            self._client.table("market_briefings").upsert(briefing_dict, on_conflict="d").execute()
            logger.info(f"[Supabase] market_briefings 저장 성공 (일자: {briefing_dict.get('d')})")
            return True
        except Exception as e:
            # 영문 컬럼 미생성 등으로 인한 실패 시, 영문 필드를 제외하고 기본 필드로 2차 폴백 시도
            err_msg = str(e)
            if any(col in err_msg for col in ("title_en", "content_en", "summary_3lines_en", "topics_en", "keywords_en")):
                logger.warning(f"[Supabase] market_briefings 영문 컬럼 미반영 감지 -> 기본 필드로 폴백 저장 시도: {e}")
                fallback_dict = {
                    k: v for k, v in briefing_dict.items()
                    if k not in ("title_en", "content_en", "summary_3lines_en", "topics_en", "keywords_en")
                }
                try:
                    self._client.table("market_briefings").upsert(fallback_dict, on_conflict="d").execute()
                    logger.info(f"[Supabase] market_briefings 폴백 저장 성공 (일자: {briefing_dict.get('d')})")
                    return True
                except Exception as e2:
                    logger.warning(f"[Supabase] market_briefings 폴백 저장도 실패: {e2}")
            else:
                logger.warning(f"[Supabase] market_briefings 저장 실패 (테이블 미생성 등): {e}")
            return False

    def get_recent_market_briefings(self, limit: int = 20) -> list[dict]:
        """최근 발행된 market_briefings 목록 조회 (중복 배제 문맥용)."""
        if not self._client:
            return []
        try:
            res = (
                self._client.table("market_briefings")
                .select("id,d,title,topics,tickers,keywords,summary_3lines")
                .order("d", desc=True)
                .limit(limit)
                .execute()
            )
            return res.data or []
        except Exception as e:
            logger.warning(f"[Supabase] market_briefings 조회 실패: {e}")
            return []

    # ── AI Swing Committee 저장소 메서드 ──────────────────────────
    def upsert_swing_market_snapshot(self, row: dict) -> bool:
        """public.swing_market_snapshots 테이블에 일일 시장·섹터·후보 스냅샷 저장."""
        if not self._client or not row:
            return False
        try:
            self._client.table("swing_market_snapshots").upsert(row, on_conflict="us_date").execute()
            return True
        except Exception as e:
            logger.warning(f"[Supabase] swing_market_snapshots 저장 실패: {e}")
            return False

    def get_latest_swing_market_snapshot(self, market: str = "US") -> dict | None:
        if not self._client:
            return None
        try:
            res = (
                self._client.table("swing_market_snapshots")
                .select("*")
                .eq("market", market.upper())
                .order("us_date", desc=True)
                .limit(1)
                .execute()
            )
            return res.data[0] if res.data else None
        except Exception as e:
            logger.warning(f"[Supabase] swing_market_snapshots 조회 실패: {e}")
            return None

    def get_latest_guru_consensus(self, ticker: str) -> dict | None:
        """guru_reports + guru_votes에서 최신 종목 리포트·합의 정보 조회."""
        if not self._client:
            return None
        clean = ticker.upper().strip()
        try:
            rep = (
                self._client.table("guru_reports")
                .select("d,ticker,verdict,vote_summary,votes_buy,votes_hold,votes_watch,votes_sell,conclusion")
                .eq("ticker", clean)
                .order("d", desc=True)
                .limit(1)
                .execute()
            )
            votes = (
                self._client.table("guru_votes")
                .select("d,ticker,screeners,g0")
                .eq("ticker", clean)
                .order("d", desc=True)
                .limit(1)
                .execute()
            )
            report_row = rep.data[0] if rep.data else None
            vote_row = votes.data[0] if votes.data else None
            if not report_row and not vote_row:
                return None
            return {"report": report_row, "votes": vote_row}
        except Exception as e:
            logger.warning(f"[Supabase] guru 합의 조회 실패({clean}): {e}")
            return None

    def get_latest_swing_portfolio_snapshot(self, account_id: str = "default") -> dict | None:
        if not self._client:
            return None
        try:
            res = (
                self._client.table("swing_portfolio_snapshots")
                .select("*")
                .eq("account_id", account_id)
                .order("synced_at", desc=True)
                .limit(1)
                .execute()
            )
            return res.data[0] if res.data else None
        except Exception as e:
            logger.warning(f"[Supabase] swing_portfolio_snapshots 조회 실패: {e}")
            return None

    def get_recent_swing_plans(self, days: int = 10) -> list[dict]:
        if not self._client:
            return []
        try:
            since = (datetime.now(UTC) - timedelta(days=max(1, days))).date().isoformat()
            res = (
                self._client.table("swing_plans")
                .select("plan_id,us_date,season,confidence,target_exposure_pct,plan_json,status,created_at")
                .gte("us_date", since)
                .order("us_date", desc=True)
                .order("created_at", desc=True)
                .limit(30)
                .execute()
            )
            return res.data or []
        except Exception as e:
            logger.warning(f"[Supabase] swing_plans 조회 실패: {e}")
            return []

    def get_swing_executions(self, days: int = 30) -> list[dict]:
        if not self._client:
            return []
        try:
            since = (datetime.now(UTC) - timedelta(days=max(1, days))).date().isoformat()
            res = (
                self._client.table("swing_executions")
                .select("*")
                .gte("us_date", since)
                .order("executed_at", desc=True)
                .limit(300)
                .execute()
            )
            return res.data or []
        except Exception as e:
            logger.warning(f"[Supabase] swing_executions 조회 실패: {e}")
            return []

    def get_swing_deliberation_logs(self, days: int = 30) -> list[dict]:
        if not self._client:
            return []
        try:
            since = (datetime.now(UTC) - timedelta(days=max(1, days))).isoformat()
            res = (
                self._client.table("swing_deliberation_logs")
                .select("*")
                .gte("created_at", since)
                .order("created_at", desc=True)
                .limit(1000)
                .execute()
            )
            return res.data or []
        except Exception as e:
            logger.warning(f"[Supabase] swing_deliberation_logs 조회 실패: {e}")
            return []


    # ── 타이밍 드릴 기록 / 리더보드 ──────────────────────────────
    def insert_timing_record(self, row: dict) -> dict | None:
        """public.timing_records에 완주 기록 1건을 저장한다."""
        if not self._client:
            return None
        try:
            res = self._client.table("timing_records").insert(row).execute()
            return (res.data or [row])[0]
        except Exception as e:
            logger.warning(f"[Supabase] timing_records 저장 실패 ({row.get('game_id')}): {e}")
            return None

    def get_timing_record(self, game_id: str) -> dict | None:
        """game_id로 단일 기록을 조회한다."""
        if not self._client:
            return None
        try:
            res = (
                self._client.table("timing_records")
                .select("*")
                .eq("game_id", game_id)
                .limit(1)
                .execute()
            )
            return res.data[0] if res.data else None
        except Exception as e:
            logger.warning(f"[Supabase] timing_records 조회 실패 ({game_id}): {e}")
            return None

    def update_timing_nickname(self, game_id: str, nickname: str) -> dict | None:
        """완주 기록의 닉네임만 갱신한다."""
        if not self._client:
            return None
        try:
            res = (
                self._client.table("timing_records")
                .update({"nickname": nickname})
                .eq("game_id", game_id)
                .execute()
            )
            return res.data[0] if res.data else None
        except Exception as e:
            logger.warning(f"[Supabase] timing_records 닉네임 수정 실패 ({game_id}): {e}")
            return None

    def list_timing_records(
        self,
        years: int,
        since_iso: str | None = None,
        limit: int = 5000,
    ) -> list[dict]:
        """기간(연도)·시작 시각 기준 기록 목록. 정렬은 서비스에서 일괄 처리한다."""
        if not self._client:
            return []
        try:
            query = (
                self._client.table("timing_records")
                .select("*")
                .eq("challenge_years", years)
            )
            if since_iso:
                query = query.gte("created_at", since_iso)
            res = (
                query.order("total_return_pct", desc=True)
                .order("trades_count", desc=True)
                .order("created_at", desc=False)
                .limit(max(1, min(limit, 10000)))
                .execute()
            )
            return res.data or []
        except Exception as e:
            logger.warning(f"[Supabase] timing_records 리더보드 조회 실패 ({years}년): {e}")
            return []

    def list_timing_records_by_nickname(self, nickname: str, limit: int = 200) -> list[dict]:
        """닉네임별 공개 프로필용 완주 기록. 닉네임은 로그인 없이 합산 집계한다."""
        if not self._client:
            return []
        try:
            res = (
                self._client.table("timing_records")
                .select("*")
                .eq("nickname", nickname)
                .order("created_at", desc=False)
                .limit(max(1, min(limit, 500)))
                .execute()
            )
            return res.data or []
        except Exception as e:
            logger.warning(f"[Supabase] timing_records 닉네임 조회 실패 ({nickname}): {e}")
            return []

    # ── 타이밍 드릴 누적 티어(플레이어) ────────────────────────────
    def get_timing_player_by_client(self, client_id: str) -> dict | None:
        if not self._client or not client_id:
            return None
        try:
            res = (
                self._client.table("timing_players")
                .select("*")
                .eq("client_id", client_id)
                .limit(1)
                .execute()
            )
            return res.data[0] if res.data else None
        except Exception as e:
            logger.warning(f"[Supabase] timing_players 기기 조회 실패: {e}")
            return None

    def get_timing_player_by_nickname(self, nickname: str) -> dict | None:
        if not self._client:
            return None
        try:
            res = (
                self._client.table("timing_players")
                .select("*")
                .ilike("nickname", nickname)
                .limit(1)
                .execute()
            )
            return res.data[0] if res.data else None
        except Exception as e:
            logger.warning(f"[Supabase] timing_players 닉네임 조회 실패 ({nickname}): {e}")
            return None

    def insert_timing_player(self, row: dict) -> dict | None:
        if not self._client:
            return None
        try:
            res = self._client.table("timing_players").insert(row).execute()
            return (res.data or [row])[0]
        except Exception as e:
            logger.warning(f"[Supabase] timing_players 저장 실패 ({row.get('nickname')}): {e}")
            return None

    def update_timing_player(self, player_id: str, changes: dict) -> dict | None:
        if not self._client:
            return None
        try:
            res = (
                self._client.table("timing_players")
                .update(changes)
                .eq("player_id", player_id)
                .execute()
            )
            return res.data[0] if res.data else None
        except Exception as e:
            logger.warning(f"[Supabase] timing_players 갱신 실패 ({player_id}): {e}")
            return None

    def list_timing_players(self, limit: int = 100) -> list[dict]:
        if not self._client:
            return []
        try:
            res = (
                self._client.table("timing_players")
                .select("*")
                .order("rating", desc=True)
                .order("wins", desc=True)
                .limit(max(1, min(limit, 500)))
                .execute()
            )
            return res.data or []
        except Exception as e:
            logger.warning(f"[Supabase] timing_players 랭킹 조회 실패: {e}")
            return []

    def update_timing_record_ranking(self, game_id: str, changes: dict) -> dict | None:
        """완주 기록에 티어 반영 결과를 기록한다(중복 반영 방지 포함)."""
        if not self._client:
            return None
        try:
            res = (
                self._client.table("timing_records")
                .update(changes)
                .eq("game_id", game_id)
                .execute()
            )
            return res.data[0] if res.data else None
        except Exception as e:
            logger.warning(f"[Supabase] timing_records 랭킹 갱신 실패 ({game_id}): {e}")
            return None

    # ── 타이밍 드릴 라운드 단위 로그 (Level B) ──────────────────────
    def insert_timing_round_log(self, row: dict) -> dict | None:
        """해답 공개 직후 1라운드 1행 저장. 재시도로 중복돼도 round_id로 덮어쓴다."""
        if not self._client:
            return None
        try:
            res = (
                self._client.table("timing_round_logs")
                .upsert(row, on_conflict="round_id")
                .execute()
            )
            return (res.data or [row])[0]
        except Exception as e:
            logger.warning(f"[Supabase] timing_round_logs 저장 실패 ({row.get('round_id')}): {e}")
            return None

    def list_timing_round_logs(self, game_ids: list[str], limit: int = 3000) -> list[dict]:
        """게임 ID 목록에 해당하는 라운드 로그. 조회 경로는 service_role만 쓴다."""
        if not self._client or not game_ids:
            return []
        try:
            res = (
                self._client.table("timing_round_logs")
                .select("*")
                .in_("game_id", game_ids[:200])
                .order("round_seq", desc=False)
                .limit(max(1, min(limit, 5000)))
                .execute()
            )
            return res.data or []
        except Exception as e:
            logger.warning(f"[Supabase] timing_round_logs 조회 실패 ({len(game_ids)}게임): {e}")
            return []

    # ── 타이밍 드릴 진행 중 라운드 스냅샷 ──────────────────────────
    # 캔들 전체가 아니라 재생성에 필요한 메타데이터만 저장한다. 쓰기는 라운드
    # 생성·매수·종료 시점에만 일어난다 (250ms view 폴링마다 쓰지 않는다).
    def _mark_timing_active_rounds_missing(self, err: Exception) -> bool:
        """오류가 'timing_active_rounds 테이블 없음(PGRST205)'이면 서킷브레이커를 올린다.

        마이그레이션을 적용하기 전까지 스냅샷 저·조회·삭제는 인메모리 라운드로
        폴백한다(재배포 후 복원은 불가). 최초 1회만 ERROR로 남긴다.
        """
        text = str(err)
        if "timing_active_rounds" in text and (
            "PGRST205" in text or "Could not find the table" in text
        ):
            if not self._timing_active_rounds_missing:
                self._timing_active_rounds_missing = True
                logger.error(
                    "[Supabase] public.timing_active_rounds 테이블이 없습니다(PGRST205). "
                    "scripts/migration_timing_active_rounds.sql 을 Supabase SQL Editor에서 "
                    "실행한 뒤 서버를 재시작해야 스냅샷 복원이 켜집니다. "
                    "그때까지 라운드 스냅샷을 건너뜁니다(게임 진행은 인메모리로 정상)."
                )
            return True
        return False

    def get_timing_active_round(self, round_id: str) -> dict | None:
        if not self._client or self._timing_active_rounds_missing:
            return None
        try:
            res = (
                self._client.table("timing_active_rounds")
                .select("*")
                .eq("round_id", round_id)
                .limit(1)
                .execute()
            )
            return res.data[0] if res.data else None
        except Exception as e:
            if self._mark_timing_active_rounds_missing(e):
                return None
            logger.warning(f"[Supabase] timing_active_rounds 조회 실패 ({round_id}): {e}")
            return None

    def upsert_timing_active_round(self, row: dict) -> bool:
        if not self._client or self._timing_active_rounds_missing:
            return False
        try:
            self._client.table("timing_active_rounds").upsert(
                row, on_conflict="round_id"
            ).execute()
            return True
        except Exception as e:
            if self._mark_timing_active_rounds_missing(e):
                return False
            logger.warning(f"[Supabase] timing_active_rounds 저장 실패 ({row.get('round_id')}): {e}")
            return False

    def delete_timing_active_round(self, round_id: str) -> bool:
        if not self._client or self._timing_active_rounds_missing:
            return False
        try:
            res = (
                self._client.table("timing_active_rounds")
                .delete()
                .eq("round_id", round_id)
                .execute()
            )
            return bool(res.data)
        except Exception as e:
            if self._mark_timing_active_rounds_missing(e):
                return False
            logger.warning(f"[Supabase] timing_active_rounds 삭제 실패 ({round_id}): {e}")
            return False


supabase_repo = SupabaseRepo()


