import { useEffect, useRef } from "react";
import {
  CandlestickSeries,
  ColorType,
  HistogramSeries,
  LineSeries,
  LineStyle,
  createChart,
  createSeriesMarkers,
  type IChartApi,
  type IPriceLine,
  type ISeriesApi,
  type ISeriesMarkersPluginApi,
  type SeriesMarker,
  type Time,
  type UTCTimestamp,
} from "lightweight-charts";
import { MA_LINES } from "../ma";
import type { Bar } from "../types";

interface CandleChartProps {
  bars: Bar[];
  markers: SeriesMarker<Time>[];
  entryPrice: number | null;
  exitPrice: number | null;
  exitTitle: string;
  revealed: boolean;
  revealView: "full" | "trade";
  resetKey: string;
  labelByTime: Map<number, string>;
}

function toCandle(bar: Bar) {
  return {
    time: bar.time as UTCTimestamp,
    open: bar.open,
    high: bar.high,
    low: bar.low,
    close: bar.close,
  };
}

function toVolume(bar: Bar) {
  return {
    time: bar.time as UTCTimestamp,
    value: bar.volume,
    color: bar.close >= bar.open ? "rgba(240, 68, 82, 0.28)" : "rgba(3, 178, 108, 0.28)",
  };
}

function movingAverage(bars: Bar[], period: number): { time: UTCTimestamp; value: number }[] {
  const points: { time: UTCTimestamp; value: number }[] = [];
  let sum = 0;
  for (let i = 0; i < bars.length; i += 1) {
    sum += bars[i].close;
    if (i >= period) sum -= bars[i - period].close;
    if (i >= period - 1) {
      points.push({ time: bars[i].time as UTCTimestamp, value: sum / period });
    }
  }
  return points;
}

const FOCUS_PAD_BARS = 30;

function focusTradeZone(chart: IChartApi, bars: Bar[], markers: SeriesMarker<Time>[]): void {
  const markerTimes = new Set(markers.map((marker) => Number(marker.time)));
  const indices = bars
    .map((bar, index) => (markerTimes.has(bar.time) ? index : -1))
    .filter((index) => index >= 0);
  if (indices.length === 0 || bars.length === 0) {
    chart.timeScale().fitContent();
    return;
  }

  // 전체 흐름에서는 봉이 촘촘해지므로 거래 지점 주변만 확대해 화살표를 또렷하게 보여준다.
  const fromBar = bars[Math.max(0, Math.min(...indices) - FOCUS_PAD_BARS)];
  const toBar = bars[Math.min(bars.length - 1, Math.max(...indices) + FOCUS_PAD_BARS)];
  chart.timeScale().setVisibleRange({
    from: fromBar.time as UTCTimestamp,
    to: toBar.time as UTCTimestamp,
  });
}

export function CandleChart({
  bars,
  markers,
  entryPrice,
  exitPrice,
  exitTitle,
  revealed,
  revealView,
  resetKey,
  labelByTime,
}: CandleChartProps) {
  const labelsRef = useRef(labelByTime);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const seriesRef = useRef<ISeriesApi<"Candlestick"> | null>(null);
  const volumeSeriesRef = useRef<ISeriesApi<"Histogram"> | null>(null);
  const maSeriesRef = useRef<Partial<Record<number, ISeriesApi<"Line">>>>({});
  const markersRef = useRef<ISeriesMarkersPluginApi<Time> | null>(null);
  const priceLineRef = useRef<IPriceLine | null>(null);
  const exitPriceLineRef = useRef<IPriceLine | null>(null);
  const lastTimeRef = useRef(-1);

  useEffect(() => {
    labelsRef.current = labelByTime;
  }, [labelByTime]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const chart = createChart(container, {
      width: container.clientWidth,
      height: container.clientHeight,
      layout: {
        background: { type: ColorType.Solid, color: "#ffffff" },
        textColor: "#8b95a1",
        fontFamily: "Pretendard, -apple-system, BlinkMacSystemFont, sans-serif",
        fontSize: 11,
      },
      grid: {
        vertLines: { color: "#f2f4f6" },
        horzLines: { color: "#f2f4f6" },
      },
      crosshair: {
        vertLine: { color: "#8b95a1", style: LineStyle.Dotted, labelVisible: false },
        horzLine: { color: "#8b95a1", style: LineStyle.Dotted, labelVisible: false },
      },
      rightPriceScale: { borderVisible: false, scaleMargins: { top: 0.12, bottom: 0.12 } },
      timeScale: {
        borderColor: "#e5e8eb",
        timeVisible: true,
        secondsVisible: false,
        tickMarkFormatter: (time: Time) => labelsRef.current.get(Number(time)) ?? "",
        rightOffset: 3,
        barSpacing: 6,
        minBarSpacing: 0.1,
      },
      handleScale: { axisPressedMouseMove: false },
    });
    const series = chart.addSeries(CandlestickSeries, {
      upColor: "#f04452",
      downColor: "#03b26c",
      borderUpColor: "#f04452",
      borderDownColor: "#03b26c",
      wickUpColor: "#f04452",
      wickDownColor: "#03b26c",
    });

    const volumeSeries = chart.addSeries(HistogramSeries, {
      priceFormat: { type: "volume" },
      priceScaleId: "",
      lastValueVisible: false,
      priceLineVisible: false,
    });
    volumeSeries.priceScale().applyOptions({ scaleMargins: { top: 0.82, bottom: 0 } });

    for (const line of MA_LINES) {
      maSeriesRef.current[line.period] = chart.addSeries(LineSeries, {
        color: line.color,
        lineWidth: 1,
        priceLineVisible: false,
        lastValueVisible: false,
        crosshairMarkerVisible: false,
      });
    }

    chartRef.current = chart;
    seriesRef.current = series;
    volumeSeriesRef.current = volumeSeries;

    const observer = new ResizeObserver(() => {
      chart.applyOptions({ width: container.clientWidth, height: container.clientHeight });
    });
    observer.observe(container);

    return () => {
      observer.disconnect();
      chart.remove();
      chartRef.current = null;
      seriesRef.current = null;
      volumeSeriesRef.current = null;
      maSeriesRef.current = {};
      markersRef.current = null;
      priceLineRef.current = null;
      exitPriceLineRef.current = null;
    };
  }, []);

  useEffect(() => {
    const series = seriesRef.current;
    const volumeSeries = volumeSeriesRef.current;
    if (!series || !volumeSeries) return;
    series.setData([]);
    volumeSeries.setData([]);
    for (const maSeries of Object.values(maSeriesRef.current)) maSeries?.setData([]);
    lastTimeRef.current = -1;
    markersRef.current?.setMarkers([]);
    if (priceLineRef.current) {
      series.removePriceLine(priceLineRef.current);
      priceLineRef.current = null;
    }
    if (exitPriceLineRef.current) {
      series.removePriceLine(exitPriceLineRef.current);
      exitPriceLineRef.current = null;
    }
  }, [resetKey]);

  useEffect(() => {
    const series = seriesRef.current;
    const volumeSeries = volumeSeriesRef.current;
    const chart = chartRef.current;
    if (!series || !volumeSeries || !chart) return;
    const fresh = bars.filter((bar) => bar.time > lastTimeRef.current);
    if (fresh.length === 0) return;

    if (fresh.length > 50) {
      series.setData(fresh.map(toCandle));
      volumeSeries.setData(fresh.map(toVolume));
    } else {
      for (const bar of fresh) {
        series.update(toCandle(bar));
        volumeSeries.update(toVolume(bar));
      }
    }
    lastTimeRef.current = fresh[fresh.length - 1].time;

    for (const line of MA_LINES) {
      maSeriesRef.current[line.period]?.setData(movingAverage(bars, line.period));
    }

    if (!revealed) {
      chart.timeScale().scrollToRealTime();
    }
  }, [bars, revealed]);

  useEffect(() => {
    const chart = chartRef.current;
    if (!chart || !revealed) return;
    if (revealView === "trade") {
      focusTradeZone(chart, bars, markers);
    } else {
      chart.timeScale().fitContent();
    }
  }, [bars, markers, revealed, revealView]);

  useEffect(() => {
    const series = seriesRef.current;
    if (!series) return;
    if (!markersRef.current) {
      markersRef.current = createSeriesMarkers<Time>(series, markers);
    } else {
      // 실제 봉으로 데이터를 교체한 뒤에도 마커를 다시 적용해 위치가 밀리지 않게 한다.
      markersRef.current.setMarkers(markers);
    }
  }, [bars, markers, revealed]);

  useEffect(() => {
    const series = seriesRef.current;
    if (!series) return;
    if (priceLineRef.current) {
      series.removePriceLine(priceLineRef.current);
      priceLineRef.current = null;
    }
    if (exitPriceLineRef.current) {
      series.removePriceLine(exitPriceLineRef.current);
      exitPriceLineRef.current = null;
    }
    if (entryPrice !== null) {
      priceLineRef.current = series.createPriceLine({
        price: entryPrice,
        color: "#3182f6",
        lineWidth: 1,
        lineStyle: LineStyle.Dashed,
        axisLabelVisible: true,
        title: "매수가",
      });
    }
    if (exitPrice !== null) {
      exitPriceLineRef.current = series.createPriceLine({
        price: exitPrice,
        color: "#8b95a1",
        lineWidth: 1,
        lineStyle: LineStyle.Dashed,
        axisLabelVisible: true,
        title: exitTitle,
      });
    }
  }, [entryPrice, exitPrice, exitTitle]);

  return <div ref={containerRef} className="candle-chart" />;
}
