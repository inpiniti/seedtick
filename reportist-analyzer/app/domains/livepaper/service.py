"""실전 데이터 섀도 모의투자 엔진.

실제 브로커 주문은 일체 내지 않는다 (docs/rules/safety-rules.md 준수, 분석/판단 전용).
미국 시장 마감 30분 전(15:00 ET, 평일)에 전 종목을 스코어링해
확률 상위 1종목에 가상자본의 일부(기본 25%, 켈리 근사)를 배팅하고,
보유 중이면 같은 정책으로 매도/보유를 판단한다. 신호가 없으면 관망한다.

- 상태 저장: JSON 파일 (환경변수 LIVE_PAPER_STATE_PATH, 기본 data/livepaper/state.json)
  HF Space는 파일시스템이 휘발성이므로 재배포 시 초기화될 수 있다. 영속 저장은 추후 과제.
- 스케줄 등록은 환경변수 LIVE_PAPER_ENABLED=1 일 때만 한다 (scheduler/service.py).
"""
from __future__ import annotations

import asyncio
import copy
import json
import logging
import os
from datetime import datetime
from pathlib import Path
from zoneinfo import ZoneInfo

from app.domains.timing import ai_player

logger = logging.getLogger("livepaper")

ANALYZER_ROOT = Path(__file__).resolve().parents[3]
INITIAL_CAPITAL_KRW = 10_000_000.0
USD_KRW = 1350.0  # timing 서비스와 동일한 고정 환율 근사
SLIPPAGE = 0.005  # 게임과 동일: 매수 +0.5% / 매도 -0.5%
MIN_BARS = 250  # 피처 120일선 + 52주 위치가 성립하는 최소 길이
STORE_BARS = 600  # 종목당 저장 일봉 수 (피처 52주 계산 + 여유분)
BATCH_SIZE = 100
US_TZ = ZoneInfo("America/New_York")


def state_path() -> Path:
    override = os.environ.get("LIVE_PAPER_STATE_PATH", "").strip()
    return Path(override) if override else ANALYZER_ROOT / "data" / "livepaper" / "state.json"


def store_path() -> Path:
    """미국 일봉 증분 저장소(단일 parquet). 매일 오늘자만 받아 병합한다."""
    override = os.environ.get("LIVE_PAPER_STORE_PATH", "").strip()
    return Path(override) if override else ANALYZER_ROOT / "data" / "livepaper" / "us_bars.parquet"


def merge_frames(stored: dict, today: dict, keep_bars: int = STORE_BARS) -> dict:
    """저장분 + 신규분을 날짜 기준 병합한다. 같은 날짜는 신규분(오늘 장중 갱신)이 이긴다."""
    import pandas as pd

    merged: dict = {}
    for symbol in set(stored) | set(today):
        parts = [f for f in (stored.get(symbol), today.get(symbol)) if f is not None and len(f)]
        if not parts:
            continue
        frame = pd.concat(parts, ignore_index=True)
        frame = frame.drop_duplicates(subset=["date"], keep="last").sort_values("date")
        merged[symbol] = frame.tail(keep_bars).reset_index(drop=True)
    return merged


def fresh_state() -> dict:
    return {
        "cash_krw": INITIAL_CAPITAL_KRW,
        "equity_krw": INITIAL_CAPITAL_KRW,
        "position": None,
        "trades": [],
        "daily_records": [],
        "last_run_at": None,
        "last_run_summary": None,
    }


def load_state() -> dict:
    path = state_path()
    if not path.exists():
        return fresh_state()
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        merged = fresh_state()
        merged.update(data)
        return merged
    except Exception:
        logger.exception("[livepaper] 상태 파일 로딩 실패, 새 상태로 시작")
        return fresh_state()


def save_state(state: dict) -> None:
    path = state_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(state, indent=2, ensure_ascii=False), encoding="utf-8")
    tmp.replace(path)


def equity_of(state: dict, prices: dict[str, float]) -> float:
    equity = float(state["cash_krw"])
    pos = state.get("position")
    if pos:
        price = prices.get(pos["symbol"])
        if price:
            equity += float(pos["units"]) * price * (1.0 - SLIPPAGE) * USD_KRW
    return equity


def _buy_gate_ok(score: dict, buy_threshold: float) -> bool:
    """챔피언 매수 게이트: 확률 임계값 + 기대수익 양수 + 구간 나이 3일 이상(없으면 통과)."""
    if score["prob"] < buy_threshold:
        return False
    if float(score.get("exp_ret", 0.0)) <= 0:
        return False
    seg_days = score.get("seg_days")
    if seg_days is not None and float(seg_days) < ai_player.BUY_MIN_SEG_DAYS:
        return False
    return True


def decide_run(
    state_in: dict,
    scores: list[dict],
    run_date: str,
    buy_threshold: float,
    bet_fraction: float = 1.0,
) -> tuple[dict, dict]:
    """스코어 리스트로 오늘의 매수/매도/보유/관망을 결정한다. 순수 함수(테스트 대상).

    정책은 타이밍 게임 챔피언(R2G)과 동일 파라미터를 쓴다: 최소 보유 5일,
    약신호 3일 연속 매도, 기대수익 양수 게이트, 구간 나이 3일 게이트.
    """
    state = copy.deepcopy(state_in)
    by_symbol = {s["symbol"]: s for s in scores}
    actions: list[dict] = []

    pos = state.get("position")
    sold_symbol: str | None = None
    if pos:
        pos["runs_held"] = int(pos.get("runs_held", 0)) + 1
        held = by_symbol.get(pos["symbol"])
        if held is not None:
            pnl_pct = (held["price"] / float(pos["entry_price_usd"]) - 1.0) * 100.0
            verdict = ai_player.policy_action(
                held["prob"],
                held["exp_ret"],
                holding=True,
                pnl_pct=pnl_pct,
                held_bars=int(pos["runs_held"]),
                buy_prob_threshold=buy_threshold,
                seg_days=held.get("seg_days"),
                weak_streak=int(held.get("weak_streak", 0) or 0),
                min_hold_bars=ai_player.MIN_HOLD_BARS,
                sell_streak_need=ai_player.SELL_STREAK_NEED,
                buy_exp_gate=True,
                buy_min_seg_days=ai_player.BUY_MIN_SEG_DAYS,
            )
            if verdict == "SELL":
                sell_price = held["price"] * (1.0 - SLIPPAGE)
                proceeds = float(pos["units"]) * sell_price * USD_KRW
                state["cash_krw"] = float(state["cash_krw"]) + proceeds
                buy_eff = float(pos["entry_price_usd"]) * (1.0 + SLIPPAGE)
                pnl = (sell_price / buy_eff - 1.0) * 100.0
                trade = {
                    "date": run_date,
                    "symbol": pos["symbol"],
                    "action": "SELL",
                    "price_usd": round(held["price"], 4),
                    "units": float(pos["units"]),
                    "prob": held["prob"],
                    "exp_ret": held["exp_ret"],
                    "pnl_pct": round(pnl, 2),
                }
                state["trades"].append(trade)
                actions.append(trade)
                sold_symbol = pos["symbol"]
                state["position"] = None
                pos = None

    if not state.get("position"):
        # 방금 손절한 종목은 같은 실행에서 되사하지 않는다 (whipsaw 방지).
        candidates = [
            s for s in scores if _buy_gate_ok(s, buy_threshold) and s["symbol"] != sold_symbol
        ]
        candidates.sort(key=lambda s: (s["prob"], s["exp_ret"]), reverse=True)
        if candidates and float(state["cash_krw"]) > 0:
            top = candidates[0]
            frac = min(1.0, max(0.0, float(bet_fraction)))
            stake_krw = float(state["cash_krw"]) * frac
            buy_eff = float(top["price"]) * (1.0 + SLIPPAGE)
            units = (stake_krw / USD_KRW) / buy_eff
            state["position"] = {
                "symbol": top["symbol"],
                "entry_price_usd": float(top["price"]),
                "units": units,
                "entry_date": run_date,
                "entry_prob": top["prob"],
                "runs_held": 0,
            }
            state["cash_krw"] = float(state["cash_krw"]) - stake_krw
            trade = {
                "date": run_date,
                "symbol": top["symbol"],
                "action": "BUY",
                "price_usd": float(top["price"]),
                "units": units,
                "prob": top["prob"],
                "exp_ret": top["exp_ret"],
                "bet_fraction": frac,
            }
            state["trades"].append(trade)
            actions.append(trade)

    prices = {s["symbol"]: s["price"] for s in scores}
    equity = equity_of(state, prices)
    state["equity_krw"] = round(equity, 2)
    summary = {
        "date": run_date,
        "equity_krw": round(equity, 2),
        "total_return_pct": round((equity / INITIAL_CAPITAL_KRW - 1.0) * 100.0, 2),
        "actions": actions,
        "position": copy.deepcopy(state.get("position")),
        "top5": [
            {"symbol": s["symbol"], "prob": s["prob"], "exp_ret": round(s["exp_ret"], 4)}
            for s in sorted(scores, key=lambda x: x["prob"], reverse=True)[:5]
        ],
        "buy_threshold": buy_threshold,
        "bet_fraction": bet_fraction,
    }
    state["daily_records"].append(summary)
    state["last_run_summary"] = summary
    return state, summary


class LivePaperService:
    def __init__(self) -> None:
        self._lock = asyncio.Lock()
        self._running = False
        self._progress = ""

    def _bet_fraction(self) -> float:
        """켈리 근사 베팅 비율. 실측: 이진 켈리 ~11%, 분포 켈리 ~48% → 보수적으로 25% 기본값."""
        raw = os.environ.get("LIVE_PAPER_BET_FRACTION", "").strip()
        try:
            value = float(raw) if raw else 0.25
        except ValueError:
            value = 0.25
        return min(1.0, max(0.01, value))

    def status(self) -> dict:
        state = load_state()
        return {
            "running": self._running,
            "progress": self._progress,
            "cash_krw": state["cash_krw"],
            "equity_krw": state["equity_krw"],
            "total_return_pct": round((float(state["equity_krw"]) / INITIAL_CAPITAL_KRW - 1.0) * 100.0, 2),
            "position": state.get("position"),
            "trades_count": len(state.get("trades", [])),
            "recent_trades": list(reversed(state.get("trades", [])))[:20],
            "recent_daily": list(reversed(state.get("daily_records", [])))[:10],
            "last_run_at": state.get("last_run_at"),
            "last_run_summary": state.get("last_run_summary"),
            "model_available": self._model_available(),
            "bet_fraction": self._bet_fraction(),
        }

    def _model_available(self) -> bool:
        try:
            ai_player.ensure_available()
            return True
        except Exception:
            return False

    def _fetch_universe_us(self) -> list[str]:
        from yfinance import screen

        from app.domains.timing.universe import market_query

        query = market_query("US")  # type: ignore[arg-type]
        symbols: list[str] = []
        offset = 0
        total: int | None = None
        while total is None or offset < total:
            result = screen(query, offset=offset, size=250)
            if total is None:
                total = int(result.get("total") or 0)
            quotes = result.get("quotes") or []
            if not quotes:
                break
            symbols.extend(str(q.get("symbol") or "").strip().upper() for q in quotes)
            offset += len(quotes)
        return [s for s in symbols if s]

    def _load_store(self) -> dict[str, object]:
        path = store_path()
        if not path.exists():
            return {}
        import pandas as pd

        raw = pd.read_parquet(path)
        return {str(sym): grp.reset_index(drop=True) for sym, grp in raw.groupby("symbol", sort=False)}

    def _save_store(self, frames: dict[str, object]) -> None:
        import pandas as pd

        if not frames:
            return
        path = store_path()
        path.parent.mkdir(parents=True, exist_ok=True)
        combined = pd.concat(list(frames.values()), ignore_index=True)
        combined.to_parquet(path, index=False)

    def _seed_frames_from_timing_raw(self) -> dict[str, object]:
        """로컬 PC에 이미 받아둔 timing_model 원본(US 배치)이 있으면 저장소 시드로 쓴다."""
        raw_dir = ANALYZER_ROOT / "data" / "timing_model" / "raw" / "US"
        files = sorted(raw_dir.glob("batch_*.parquet")) if raw_dir.exists() else []
        if not files:
            return {}
        import pandas as pd

        combined = pd.concat([pd.read_parquet(p) for p in files], ignore_index=True)
        frames: dict[str, object] = {}
        for symbol, grp in combined.groupby("symbol", sort=False):
            frame = grp.sort_values("date").tail(STORE_BARS).reset_index(drop=True)
            if len(frame) >= MIN_BARS:
                frames[str(symbol)] = frame
        return frames

    def _download_frames(self, symbols: list[str], period: str = "2y") -> dict[str, object]:
        import pandas as pd
        import yfinance as yf

        frames: dict[str, object] = {}
        for start in range(0, len(symbols), BATCH_SIZE):
            batch = symbols[start : start + BATCH_SIZE]
            raw = yf.download(
                batch,
                period=period,
                interval="1d",
                group_by="ticker",
                auto_adjust=False,
                threads=8,
                progress=False,
                timeout=30,
            )
            for symbol in batch:
                try:
                    part = raw[symbol] if symbol in raw.columns.get_level_values(0) else None
                    if part is None or part.empty or "Close" not in part.columns:
                        continue
                    if isinstance(part.columns, pd.MultiIndex):
                        part.columns = [c[0] if isinstance(c, tuple) else c for c in part.columns]
                    part = part.dropna(subset=["Close"])
                    if len(part) < MIN_BARS:
                        continue
                    frame = pd.DataFrame(
                        {
                            "symbol": symbol,
                            "market": "US",
                            "date": part.index.strftime("%Y-%m-%d"),
                            "open": part["Open"].astype(float).to_numpy(),
                            "high": part["High"].astype(float).to_numpy(),
                            "low": part["Low"].astype(float).to_numpy(),
                            "close": part["Close"].astype(float).to_numpy(),
                            "adj_close": (
                                part["Adj Close"].astype(float).to_numpy()
                                if "Adj Close" in part.columns
                                else part["Close"].astype(float).to_numpy()
                            ),
                            "volume": part["Volume"].fillna(0).astype(float).to_numpy(),
                        }
                    )
                    frames[symbol] = frame
                except Exception:
                    continue
            self._progress = f"다운로드 {min(start + BATCH_SIZE, len(symbols))}/{len(symbols)}"
        return frames

    def _score_frames(self, frames: dict[str, object]) -> list[dict]:
        bundle = ai_player.ensure_available()
        scores: list[dict] = []
        total = len(frames)
        for idx, (symbol, frame) in enumerate(frames.items(), start=1):
            try:
                detail = ai_player.detail_for_frame(bundle, frame)
                scores.append(
                    {
                        "symbol": symbol,
                        "price": float(frame["close"].iloc[-1]),
                        "prob": detail["prob"],
                        "exp_ret": detail["exp_ret"],
                        "seg_days": detail.get("seg_days"),
                        "weak_streak": detail.get("weak_streak", 0),
                    }
                )
            except Exception:
                continue
            if idx % 500 == 0:
                self._progress = f"스코어링 {idx}/{total}"
        return scores

    def _collect_scores(self) -> list[dict]:
        """저장소 증분 갱신 후 스코어링한다.

        첫 실행(저장소 없음): 로컬 timing_model 원본이 있으면 시드로 쓰고,
        없으면 2년치를 받아 저장소를 만든다 (HF 재배포 직후 등).
        이후 실행: 최근 10일치만 받아 오늘자로 병합 갱신한다.
        """
        symbols = self._fetch_universe_us()
        self._progress = f"유니버스 {len(symbols)}종목"
        stored = self._load_store()
        if not stored:
            stored = self._seed_frames_from_timing_raw()
            if stored:
                self._save_store(stored)
                self._progress = f"기존 데이터로 저장소 시드 {len(stored)}종목"
        if stored:
            recent = self._download_frames(symbols, period="10d")
            frames = merge_frames(stored, recent)
            self._save_store(frames)
        else:
            frames = self._download_frames(symbols, period="2y")
            trimmed = {s: f.tail(STORE_BARS) for s, f in frames.items()}
            self._save_store(trimmed)
            frames = trimmed
        self._progress = f"스코어링 준비 {len(frames)}종목"
        return self._score_frames(frames)

    async def run_once(self, manual: bool = False) -> dict:
        if self._running:
            return {"status": "skipped", "reason": "already_running"}
        self._running = True
        try:
            bundle = ai_player.ensure_available()
            scores = await asyncio.to_thread(self._collect_scores)
            run_date = datetime.now(US_TZ).date().isoformat()
            state = load_state()
            new_state, summary = decide_run(state, scores, run_date, bundle.buy_prob_threshold, bet_fraction=self._bet_fraction())
            new_state["last_run_at"] = datetime.now(US_TZ).isoformat()
            save_state(new_state)
            summary = {**summary, "scored": len(scores), "manual": manual}
            new_state["last_run_summary"] = summary
            save_state(new_state)
            logger.info("[livepaper] run done: %s", summary)
            return {"status": "done", "summary": summary}
        finally:
            self._running = False
            self._progress = ""


livepaper_service = LivePaperService()


async def livepaper_daily_job() -> None:
    """스케줄러 잡: 미국 마감 30분 전(15:00 ET)에 실행된다."""
    logger.info("[livepaper] 일일 배치 시작")
    await livepaper_service.run_once()
