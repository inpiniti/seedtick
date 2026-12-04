import { useEffect, useRef } from "react";
import {
  ColorType,
  LineSeries,
  createChart,
  createSeriesMarkers,
  type IChartApi,
  type ISeriesApi,
  type ISeriesMarkersPluginApi,
  type SeriesMarker,
  type Time,
  type UTCTimestamp,
} from "lightweight-charts";
import type { Bar } from "../types";

interface DailyContextChartProps {
  dailyBars: Bar[];
  decisionTime: string;
  resetKey: string;
}

export function DailyContextChart({ dailyBars, decisionTime, resetKey }: DailyContextChartProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const seriesRef = useRef<ISeriesApi<"Line"> | null>(null);
  const markersRef = useRef<ISeriesMarkersPluginApi<Time> | null>(null);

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
        fontSize: 10,
      },
      grid: { vertLines: { visible: false }, horzLines: { color: "#f2f4f6" } },
      crosshair: { vertLine: { visible: false }, horzLine: { visible: false } },
      rightPriceScale: { borderVisible: false, scaleMargins: { top: 0.15, bottom: 0.15 } },
      timeScale: { visible: false },
      handleScroll: false,
      handleScale: false,
    });
    const series = chart.addSeries(LineSeries, {
      color: "#c2c8d0",
      lineWidth: 1,
      lastValueVisible: false,
      priceLineVisible: false,
      crosshairMarkerVisible: false,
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
    };
  }, []);

  useEffect(() => {
    const series = seriesRef.current;
    const chart = chartRef.current;
    if (!series || !chart) return;

    series.setData(dailyBars.map((bar) => ({ time: bar.time as UTCTimestamp, value: bar.close })));
    markersRef.current?.setMarkers([]);

    const targetDate = decisionTime.slice(0, 5);
    const target = dailyBars.find((bar) => bar.label.endsWith(targetDate));
    const markers: SeriesMarker<Time>[] = target
      ? [
          {
            time: target.time as UTCTimestamp,
            position: "inBar",
            shape: "circle",
            color: "#3182f6",
            text: "지금",
            size: 2,
          },
        ]
      : [];

    if (!markersRef.current) {
      markersRef.current = createSeriesMarkers<Time>(series, markers);
    } else {
      markersRef.current.setMarkers(markers);
    }
    chart.timeScale().fitContent();
  }, [dailyBars, decisionTime, resetKey]);

  return <div ref={containerRef} className="daily-chart" />;
}
