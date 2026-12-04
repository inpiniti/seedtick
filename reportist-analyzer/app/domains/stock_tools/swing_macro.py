"""매크로 캘린더·어닝 캘린더·펀더멘털 보조 헬퍼 (yfinance + 고정 FOMC 일정)."""

from __future__ import annotations

import logging
from datetime import date, datetime, timedelta
from typing import Any

from app.domains.stock_tools.swing_models import MacroCalendarEvent

logger = logging.getLogger("swing_macro")

# 연준(FOMC) 공식 회의 종료일 (발표일) 목록
_FOMC_DATES: tuple[str, ...] = (
    "2025-01-29", "2025-03-19", "2025-05-07", "2025-06-18",
    "2025-07-30", "2025-09-17", "2025-10-29", "2025-12-10",
    "2026-01-28", "2026-03-18", "2026-04-29", "2026-06-17",
    "2026-07-29", "2026-09-16", "2026-10-28", "2026-12-09",
    "2027-01-27", "2027-03-17", "2027-04-28", "2027-06-09",
    "2027-07-28", "2027-09-15", "2027-10-27", "2027-12-08",
)


def _first_friday_of_month(year: int, month: int) -> date:
    first = date(year, month, 1)
    # weekday(): 월=0 .. 금=4
    offset = (4 - first.weekday()) % 7
    return first + timedelta(days=offset)


def _nth_weekday_of_month(year: int, month: int, weekday: int, nth: int) -> date:
    first = date(year, month, 1)
    offset = (weekday - first.weekday()) % 7
    return first + timedelta(days=offset + (nth - 1) * 7)


def get_upcoming_macro_events(today: date | None = None, days: int = 10) -> list[MacroCalendarEvent]:
    """향후 N일 이내 FOMC 및 주요 미국 거시지표(NFP·CPI·PCE) 일정 계산."""
    ref = today or date.today()
    horizon = ref + timedelta(days=max(1, days))
    events: list[MacroCalendarEvent] = []

    for d_str in _FOMC_DATES:
        ev_date = date.fromisoformat(d_str)
        if ref <= ev_date <= horizon:
            events.append(
                MacroCalendarEvent(
                    date=d_str,
                    name="FOMC 금리 결정",
                    importance="high",
                    days_away=(ev_date - ref).days,
                )
            )

    # 현재 달과 다음 달의 고용보고서(첫째 금요일), CPI(둘째 수요일 근사), PCE(마지막 금요일 근사)
    months: list[tuple[int, int]] = [(ref.year, ref.month)]
    if ref.month == 12:
        months.append((ref.year + 1, 1))
    else:
        months.append((ref.year, ref.month + 1))

    for year, month in months:
        nfp = _first_friday_of_month(year, month)
        cpi = _nth_weekday_of_month(year, month, weekday=2, nth=2)  # 둘째 수요일
        pce = _nth_weekday_of_month(year, month, weekday=4, nth=4)  # 넷째 금요일
        for ev_date, label, imp in (
            (nfp, "미국 비농업 고용(NFP)", "high"),
            (cpi, "미국 소비자물가지수(CPI)", "high"),
            (pce, "미국 개인소비지출(PCE)", "med"),
        ):
            if ref <= ev_date <= horizon:
                events.append(
                    MacroCalendarEvent(
                        date=ev_date.isoformat(),
                        name=label,
                        importance=imp,  # type: ignore[arg-type]
                        days_away=(ev_date - ref).days,
                    )
                )

    events.sort(key=lambda e: (e.days_away, e.date, e.name))
    return events


def extract_yfinance_earnings_and_fundamentals(symbol: str) -> dict[str, Any]:
    """yfinance 동기 조회 헬퍼 (스레드 풀에서 호출, 실패 시 빈 dict)."""
    try:
        import yfinance as yf  # type: ignore[import-untyped]
    except ImportError:
        return {}

    out: dict[str, Any] = {}
    try:
        ticker = yf.Ticker(symbol)

        # 1) 차기 실적 발표일
        next_earnings: str | None = None
        try:
            cal = ticker.calendar
            if isinstance(cal, dict):
                ed = cal.get("Earnings Date")
                if isinstance(ed, (list, tuple)) and ed:
                    first = ed[0]
                    next_earnings = first.strftime("%Y-%m-%d") if hasattr(first, "strftime") else str(first)[:10]
                elif hasattr(ed, "strftime"):
                    next_earnings = ed.strftime("%Y-%m-%d")
        except Exception:
            next_earnings = None

        if not next_earnings:
            try:
                ed_df = ticker.earnings_dates
                if ed_df is not None and not ed_df.empty:
                    now_str = datetime.now().strftime("%Y-%m-%d")
                    for idx in ed_df.index:
                        d_str = idx.strftime("%Y-%m-%d") if hasattr(idx, "strftime") else str(idx)[:10]
                        if d_str >= now_str:
                            next_earnings = d_str
                            break
            except Exception:
                pass
        out["next_earnings_date"] = next_earnings

        # 2) 기본 info 지표
        try:
            info = ticker.info or {}
            if isinstance(info, dict):
                out["roe_pct"] = (
                    round(float(info["returnOnEquity"]) * 100.0, 2)
                    if info.get("returnOnEquity") is not None
                    else None
                )
                out["operating_margin_pct"] = (
                    round(float(info["operatingMargins"]) * 100.0, 2)
                    if info.get("operatingMargins") is not None
                    else None
                )
                out["debt_to_equity"] = (
                    round(float(info["debtToEquity"]), 2)
                    if info.get("debtToEquity") is not None
                    else None
                )
                out["market_cap"] = (
                    float(info["marketCap"]) if info.get("marketCap") is not None else None
                )
                out["pe_forward"] = (
                    round(float(info["forwardPE"]), 2)
                    if info.get("forwardPE") is not None
                    else None
                )
        except Exception:
            pass

        # 3) 분기 매출·순이익(EPS 대용) YoY 성장률
        try:
            q_inc = ticker.quarterly_income_stmt
            if q_inc is not None and not q_inc.empty:
                rev_yoy: list[float] = []
                eps_yoy: list[float] = []
                cols = list(q_inc.columns)
                if len(cols) >= 5:
                    for name_row, target_list in (
                        ("Total Revenue", rev_yoy),
                        ("Diluted EPS", eps_yoy),
                        ("Basic EPS", eps_yoy),
                    ):
                        if target_list:
                            continue
                        if name_row in q_inc.index:
                            vals = [q_inc.loc[name_row, c] for c in cols]
                            for i in range(min(4, len(vals) - 4)):
                                curr_v = vals[i]
                                prev_v = vals[i + 4]
                                if curr_v is not None and prev_v is not None and abs(float(prev_v)) > 1e-6:
                                    target_list.append(round((float(curr_v) - float(prev_v)) / abs(float(prev_v)) * 100.0, 2))
                out["quarterly_rev_yoy"] = list(reversed(rev_yoy))
                out["quarterly_eps_yoy"] = list(reversed(eps_yoy))
        except Exception:
            pass

        # 4) 직전 서프라이즈%
        try:
            eh = ticker.earnings_history
            if eh is not None and not eh.empty and "surprisePercent" in eh.columns:
                last_surp = eh["surprisePercent"].dropna().iloc[-1]
                out["last_surprise_pct"] = round(float(last_surp) * 100.0, 2)
        except Exception:
            pass

    except Exception as exc:
        logger.debug(f"[swing_macro] yfinance 조회 실패({symbol}): {exc}")

    return out
