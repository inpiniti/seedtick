"""timing-drill 유니버스 전수 열거 (Yahoo Screener 페이지네이션).

게임의 MARKET_REGIONS(24개 시장)와 동일 조건(거래소 필터 + 평균거래량>1만)을 쓴다.
size=250 고정으로 offset을 total까지 전진해 시장별 상장 종목을 빠짐없이 수집한다.
결과: {data_dir}/universe.parquet, universe.csv

사용:
  python scripts/timing_model/collect_universe.py [--data-dir data/timing_model] [--markets US,KR]
"""
from __future__ import annotations

import argparse
import sys
import time
from pathlib import Path

import pandas as pd

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))  # reportist-analyzer/
sys.path.insert(0, str(Path(__file__).resolve().parent))

from yfinance import screen  # noqa: E402

from app.domains.timing.universe import MARKETS, market_query  # noqa: E402

PAGE_SIZE = 250


def fetch_market(market: str, retries: int = 3) -> pd.DataFrame:
    query = market_query(market)  # type: ignore[arg-type]
    rows: list[dict] = []
    offset = 0
    total: int | None = None
    while total is None or offset < total:
        last_exc: Exception | None = None
        result = None
        for attempt in range(retries):
            try:
                result = screen(query, offset=offset, size=PAGE_SIZE)
                break
            except Exception as exc:  # Yahoo 일시 오류 재시도
                last_exc = exc
                time.sleep(2 * (attempt + 1))
        if result is None:
            raise RuntimeError(f"[{market}] offset={offset} 조회 실패: {last_exc}")
        if total is None:
            total = int(result.get("total") or 0)
        quotes = result.get("quotes") or []
        if not quotes:
            break
        for q in quotes:
            symbol = str(q.get("symbol") or "").strip().upper()
            if not symbol:
                continue
            rows.append(
                {
                    "symbol": symbol,
                    "name": str(q.get("shortName") or q.get("longName") or symbol).strip(),
                    "market": market,
                    "exchange": q.get("exchange") or "",
                }
            )
        offset += len(quotes)
        print(f"  [{market}] {offset}/{total}", flush=True)
    df = pd.DataFrame(rows).drop_duplicates(subset=["symbol"], keep="first")
    return df


def main() -> int:
    parser = argparse.ArgumentParser(description="타이밍 유니버스 전수 열거")
    parser.add_argument("--data-dir", default="data/timing_model")
    parser.add_argument("--markets", default="", help="쉼표 구분. 비우면 전체 24개 시장")
    parser.add_argument("--force", action="store_true", help="기존 파일이 있어도 재수집")
    args = parser.parse_args()

    data_dir = Path(args.data_dir)
    data_dir.mkdir(parents=True, exist_ok=True)
    markets = [m.strip().upper() for m in args.markets.split(",") if m.strip()] or list(MARKETS)

    frames: list[pd.DataFrame] = []
    for market in markets:
        per_market = data_dir / f"universe_{market}.parquet"
        if per_market.exists() and not args.force:
            print(f"[{market}] 기존 파일 재사용: {per_market}")
            frames.append(pd.read_parquet(per_market))
            continue
        print(f"[{market}] 전수 열거 시작")
        df = fetch_market(market)
        df.to_parquet(per_market, index=False)
        print(f"[{market}] 완료: {len(df)}종목")
        frames.append(df)

    universe = pd.concat(frames, ignore_index=True).drop_duplicates(subset=["symbol"], keep="first")
    universe = universe.sort_values(["market", "symbol"]).reset_index(drop=True)
    universe.to_parquet(data_dir / "universe.parquet", index=False)
    universe.to_csv(data_dir / "universe.csv", index=False)
    print(universe.groupby("market").size().to_string())
    print(f"총 {len(universe)}종목 -> {data_dir / 'universe.parquet'}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
