"""유니버스 전체 종목 일봉(최대 10년) 배치 다운로드.

- yfinance.download 배치(기본 100종목) 단위로 받고 시장별 batch parquet로 저장한다.
  원본 CSV를 쌓으면 수천만 행이라 다루기 힘들므로, 용량/속도가 좋은 Parquet를 쓴다.
  (컬럼: symbol, market, date, open, high, low, close, adj_close, volume)
- 배치 단위 재개(resume): 완료 배치는 state 파일에 기록하고 재실행 시 건너뛴다.
- 실패 종목은 failures.csv에 남긴다(상장폐지/티커오류 등).

사용:
  python scripts/timing_model/download_history.py [--markets US,KR]
      [--limit-per-market N] [--batch-size 100] [--data-dir data/timing_model]
"""
from __future__ import annotations

import argparse
import time
from pathlib import Path

import pandas as pd
import yfinance as yf


def _completed_batches(state_path: Path) -> set[str]:
    if not state_path.exists():
        return set()
    return set(state_path.read_text(encoding="utf-8").splitlines())


def _mark_completed(state_path: Path, key: str) -> None:
    with state_path.open("a", encoding="utf-8") as fh:
        fh.write(key + "\n")


def download_batch(symbols: list[str], market: str) -> tuple[pd.DataFrame, list[str]]:
    raw = yf.download(
        symbols,
        period="10y",
        interval="1d",
        group_by="ticker",
        auto_adjust=False,
        threads=8,
        progress=False,
        timeout=30,
    )
    frames: list[pd.DataFrame] = []
    failed: list[str] = []
    for symbol in symbols:
        try:
            part = raw[symbol] if symbol in raw.columns.get_level_values(0) else raw[[symbol]]
            if isinstance(part.columns, pd.MultiIndex):
                part.columns = [c[0] if isinstance(c, tuple) else c for c in part.columns]
            part = part.reset_index().rename(columns={"index": "date", "Date": "date"})
            if "Close" not in part.columns:
                failed.append(symbol)
                continue
            part = part.dropna(subset=["Close"])
            if part.empty:
                failed.append(symbol)
                continue
            out = pd.DataFrame(
                {
                    "symbol": symbol,
                    "market": market,
                    "date": pd.to_datetime(part["date"]).dt.date.astype(str),
                    "open": part.get("Open"),
                    "high": part.get("High"),
                    "low": part.get("Low"),
                    "close": part["Close"].astype(float),
                    "adj_close": (
                        part["Adj Close"].astype(float) if "Adj Close" in part.columns else part["Close"].astype(float)
                    ),
                    "volume": part.get("Volume"),
                }
            )
            frames.append(out)
        except Exception:
            failed.append(symbol)
    if not frames:
        return pd.DataFrame(), failed
    return pd.concat(frames, ignore_index=True), failed


def main() -> int:
    parser = argparse.ArgumentParser(description="유니버스 일봉 배치 다운로드 (10년)")
    parser.add_argument("--data-dir", default="data/timing_model")
    parser.add_argument("--markets", default="")
    parser.add_argument("--limit-per-market", type=int, default=0, help="시장당 최대 종목(0=전체)")
    parser.add_argument("--batch-size", type=int, default=100)
    parser.add_argument("--min-bars", type=int, default=250, help="이보다 짧으면 저장하지 않음")
    parser.add_argument("--max-batches", type=int, default=0, help="시장당 최대 배치 수(스모크 테스트용, 0=무제한)")
    args = parser.parse_args()

    data_dir = Path(args.data_dir)
    raw_dir = data_dir / "raw"
    raw_dir.mkdir(parents=True, exist_ok=True)
    state_path = data_dir / "download_state.txt"
    failures_path = data_dir / "failures.csv"
    done = _completed_batches(state_path)

    universe = pd.read_parquet(data_dir / "universe.parquet")
    markets = [m.strip().upper() for m in args.markets.split(",") if m.strip()] or sorted(universe["market"].unique())

    failures: list[dict] = []
    for market in markets:
        symbols = universe.loc[universe["market"] == market, "symbol"].tolist()
        if args.limit_per_market:
            symbols = symbols[: args.limit_per_market]
        market_dir = raw_dir / market
        market_dir.mkdir(exist_ok=True)
        total_batches = (len(symbols) + args.batch_size - 1) // args.batch_size
        print(f"[{market}] {len(symbols)}종목 / {total_batches}배치", flush=True)
        started = time.time()
        for batch_idx in range(total_batches):
            if args.max_batches and batch_idx >= args.max_batches:
                break
            key = f"{market}:{batch_idx}"
            out_path = market_dir / f"batch_{batch_idx:04d}.parquet"
            if key in done and out_path.exists():
                continue
            batch = symbols[batch_idx * args.batch_size : (batch_idx + 1) * args.batch_size]
            frame, failed = download_batch(batch, market)
            kept = 0
            if not frame.empty:
                counts = frame.groupby("symbol").size()
                ok_symbols = counts[counts >= args.min_bars].index
                frame = frame[frame["symbol"].isin(ok_symbols)]
                kept = int(frame["symbol"].nunique())
                short = [s for s in batch if s not in set(ok_symbols)]
                failed = list(dict.fromkeys(failed + short))
                frame.to_parquet(out_path, index=False)
            for symbol in failed:
                failures.append({"symbol": symbol, "market": market, "batch": batch_idx})
            _mark_completed(state_path, key)
            elapsed = time.time() - started
            print(
                f"  [{market}] 배치 {batch_idx + 1}/{total_batches} 저장 {kept}종목 "
                f"실패 {len(failed)} 경과 {elapsed:.0f}s",
                flush=True,
            )

    if failures:
        fail_df = pd.DataFrame(failures)
        header = not failures_path.exists()
        fail_df.to_csv(failures_path, mode="a", header=header, index=False)
    print(f"완료. 상태파일: {state_path}, 실패기록: {failures_path}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
