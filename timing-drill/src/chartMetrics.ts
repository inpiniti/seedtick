import { MA_LINES } from "./ma";
import type { Bar } from "./types";

/** 현재 봉 한 개를 위쪽 범례에 보여줄 값. 날짜는 서버가 마스킹한 상대 라벨만 쓴다. */
export interface BarInspection {
  label: string;
  open: number;
  high: number;
  low: number;
  close: number;
  changePct: number;
  volume: number;
  ma: Partial<Record<number, number>>;
}

/** 봉 배열을 한 번 순회해 봉별 조회 맵과 이평선을 동시에 만든다. */
export function buildInspections(bars: Bar[]): Map<number, BarInspection> {
  const result = new Map<number, BarInspection>();
  const sums = new Map<number, number>(MA_LINES.map((line) => [line.period, 0]));

  for (let i = 0; i < bars.length; i += 1) {
    const bar = bars[i];
    for (const line of MA_LINES) {
      let sum = (sums.get(line.period) ?? 0) + bar.close;
      if (i >= line.period) sum -= bars[i - line.period].close;
      sums.set(line.period, sum);
    }

    const ma: Partial<Record<number, number>> = {};
    for (const line of MA_LINES) {
      if (i >= line.period - 1) ma[line.period] = (sums.get(line.period) ?? 0) / line.period;
    }

    const previous = i > 0 ? bars[i - 1].close : bar.close;
    result.set(bar.time, {
      label: bar.label,
      open: bar.open,
      high: bar.high,
      low: bar.low,
      close: bar.close,
      changePct: previous > 0 ? ((bar.close - previous) / previous) * 100 : 0,
      volume: bar.volume,
      ma,
    });
  }
  return result;
}

/** 거래량을 한국어 단위로 줄인다. */
export function formatVolume(value: number): string {
  if (value >= 100_000_000) return `${(value / 100_000_000).toFixed(1)}억`;
  if (value >= 10_000) return `${(value / 10_000).toFixed(1)}만`;
  return value.toLocaleString("ko-KR");
}
