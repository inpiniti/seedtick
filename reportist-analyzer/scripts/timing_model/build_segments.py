"""일봉 → 부호 런 구간(segments) 변환 적재.

출력:
- {data_dir}/segments.parquet : 기계가 읽는 구간 테이블
  (symbol, market, seg_index, start_date, end_date, direction, days,
   cum_return_pct, speed_pct, first_day_pct, last_day_pct, max_abs_day_pct, segment_label)
- {data_dir}/segments.csv.gz  : 같은 내용의 CSV(사람/외부 도구 확인용)

구간 정의는 segments.py 참조. 종가 부호 반전 시 새 구간, 0%일은 현재 구간 유지.
adj_close를 기준으로 구간을 만든다(분할·배당 조정 종가).

사용:
  python scripts/timing_model/build_segments.py [--data-dir data/timing_model] [--markets US,KR]
"""
from __future__ import annotations

import argparse
import sys
from pathlib import Path

import pandas as pd

sys.path.insert(0, str(Path(__file__).resolve().parent))

from segments import segment_label, sign_runs  # noqa: E402


def segments_for_symbol(frame: pd.DataFrame) -> list[dict]:
    frame = frame.sort_values("date")
    dates = frame["date"].astype(str).tolist()
    price_col = "adj_close" if "adj_close" in frame.columns and frame["adj_close"].notna().any() else "close"
    closes = frame[price_col].astype(float).tolist()
    symbol = str(frame["symbol"].iloc[0])
    market = str(frame["market"].iloc[0]) if "market" in frame.columns else ""
    rows = []
    for seg_idx, seg in enumerate(sign_runs(closes)):
        rows.append(
            {
                "symbol": symbol,
                "market": market,
                "seg_index": seg_idx,
                "start_date": dates[seg.start_idx],
                "end_date": dates[seg.end_idx],
                "direction": seg.direction,
                "days": seg.days,
                "cum_return_pct": round(seg.cum_return_pct, 4),
                "speed_pct": round(seg.speed_pct, 4),
                "first_day_pct": round(seg.first_day_pct, 4),
                "last_day_pct": round(seg.last_day_pct, 4),
                "max_abs_day_pct": round(seg.max_abs_day_pct, 4),
                "segment_label": segment_label(seg),
            }
        )
    return rows


def main() -> int:
    parser = argparse.ArgumentParser(description="일봉을 부호 런 구간으로 변환")
    parser.add_argument("--data-dir", default="data/timing_model")
    parser.add_argument("--markets", default="")
    args = parser.parse_args()

    data_dir = Path(args.data_dir)
    raw_dir = data_dir / "raw"
    markets = [m.strip().upper() for m in args.markets.split(",") if m.strip()]
    if not markets:
        markets = sorted(p.name for p in raw_dir.iterdir() if p.is_dir())

    all_rows: list[dict] = []
    for market in markets:
        market_dir = raw_dir / market
        if not market_dir.exists():
            continue
        frames = [pd.read_parquet(p) for p in sorted(market_dir.glob("batch_*.parquet"))]
        if not frames:
            continue
        raw = pd.concat(frames, ignore_index=True)
        n_symbols = 0
        for _, group in raw.groupby("symbol", sort=False):
            all_rows.extend(segments_for_symbol(group))
            n_symbols += 1
        print(f"[{market}] {n_symbols}종목 구간 변환 완료", flush=True)

    segments = pd.DataFrame(all_rows)
    segments.to_parquet(data_dir / "segments.parquet", index=False)
    segments.to_csv(data_dir / "segments.csv.gz", index=False, compression="gzip")
    print(f"총 구간 {len(segments)}개 -> {data_dir / 'segments.parquet'}")
    if not segments.empty:
        print(segments.groupby("market").size().to_string())
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
