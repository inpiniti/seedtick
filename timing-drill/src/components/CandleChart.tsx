import { useEffect, useRef } from "react";
import {
  CandlestickSeries,
  ColorType,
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
import type { Bar } from "../types";

interface CandleChartProps {
  bars: Bar[];
  markers: SeriesMarker<Time>[];
  entryPrice: number | null;
  revealed: boolean;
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

export function CandleChart({
  bars,
  markers,
  entryPrice,
  revealed,
  resetKey,
  labelByTime,
}: CandleChartProps) {
  const labelsRef = useRef(labelByTime);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const seriesRef = useRef<ISeriesApi<"Candlestick"> | null>(null);
  const markersRef = useRef<ISeriesMarkersPluginApi<Time> | null>(null);
  const priceLineRef = useRef<IPriceLine | null>(null);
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

    chartRef.current = chart;
    seriesRef.current = series;

    const observer = new ResizeObserver(() => {
      chart.applyOptions({ width: container.clientWidth, height: container.clientHeight });
    });
    observer.observe(container);

    return () => {
      observer.disconnect();
      chart.remove();
      chartRef.current = null;
      seriesRef.current = null;
      markersRef.current = null;
      priceLineRef.current = null;
    };
  }, []);

  useEffect(() => {
    const series = seriesRef.current;
    if (!series) return;
    series.setData([]);
    lastTimeRef.current = -1;
    markersRef.current?.setMarkers([]);
    if (priceLineRef.current) {
      series.removePriceLine(priceLineRef.current);
      priceLineRef.current = null;
    }
  }, [resetKey]);

  useEffect(() => {
    const series = seriesRef.current;
    const chart = chartRef.current;
    if (!series || !chart) return;
    const fresh = bars.filter((bar) => bar.time > lastTimeRef.current);
    if (fresh.length === 0) return;

    if (fresh.length > 50) {
      series.setData(fresh.map(toCandle));
    } else {
      for (const bar of fresh) series.update(toCandle(bar));
    }
    lastTimeRef.current = fresh[fresh.length - 1].time;

    if (revealed) {
      chart.timeScale().fitContent();
    } else {
      chart.timeScale().scrollToRealTime();
    }
  }, [bars, revealed]);

  useEffect(() => {
    const series = seriesRef.current;
    if (!series) return;
    if (!markersRef.current) {
      markersRef.current = createSeriesMarkers<Time>(series, markers);
    } else {
      markersRef.current.setMarkers(markers);
    }
  }, [markers]);

  useEffect(() => {
    const series = seriesRef.current;
    if (!series) return;
    if (priceLineRef.current) {
      series.removePriceLine(priceLineRef.current);
      priceLineRef.current = null;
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
  }, [entryPrice]);

  return <div ref={containerRef} className="candle-chart" />;
}
