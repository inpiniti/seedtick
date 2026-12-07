import { useEffect, useRef, useState } from "react";
import {
  CandlestickSeries,
  ColorType,
  PriceScaleMode,
  type CandlestickData,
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
import { Pause, Play } from "lucide-react";
import { buildInspections, formatVolume, type BarInspection } from "../chartMetrics";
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
  onRevealView: (view: "full" | "trade") => void;
  resetKey: string;
  labelByTime: Map<number, string>;
  /** 해답 공개 후에만 툴팁을 켠다. 결정 전 날짜는 비공개이기 때문이다. */
  hoverTooltip: boolean;
  /** 툴팁 등락률을 계산할 기준이 되는 패스가/매도가. */
  hoverBasePrice: number | null;
  hoverBaseLabel: string;
  /** 로그 스케일 토글. 차트를 다시 만들지 않고 가격축만 전환한다. */
  logScale: boolean;
  onToggleLogScale: () => void;
  /** 자동 모드 일시정지. 정지 중에는 매매 버튼이 잠긴다. */
  paused: boolean;
  canPause: boolean;
  pauseBusy: boolean;
  onTogglePause: () => void;
}

interface HoverTooltipInfo {
  x: number;
  y: number;
  label: string;
  close: number;
  pct: number;
  baseLabel: string;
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

function readout(value: number | undefined): string {
  return value === undefined
    ? "—"
    : value.toLocaleString("ko-KR", { maximumFractionDigits: 2 });
}

export function CandleChart({
  bars,
  markers,
  entryPrice,
  exitPrice,
  exitTitle,
  revealed,
  revealView,
  onRevealView,
  resetKey,
  labelByTime,
  hoverTooltip,
  hoverBasePrice,
  hoverBaseLabel,
  logScale,
  onToggleLogScale,
  paused,
  canPause,
  pauseBusy,
  onTogglePause,
}: CandleChartProps) {
  const labelsRef = useRef(labelByTime);
  const hoverConfigRef = useRef({
    enabled: hoverTooltip,
    price: hoverBasePrice,
    label: hoverBaseLabel,
  });
  const [hover, setHover] = useState<HoverTooltipInfo | null>(null);
  const [inspected, setInspected] = useState<BarInspection | null>(null);
  const inspectionsRef = useRef<Map<number, BarInspection>>(new Map());
  const latestRef = useRef<BarInspection | null>(null);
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
    hoverConfigRef.current = {
      enabled: hoverTooltip,
      price: hoverBasePrice,
      label: hoverBaseLabel,
    };
    setHover(null);
  }, [hoverTooltip, hoverBasePrice, hoverBaseLabel, resetKey]);

  useEffect(() => {
    const map = buildInspections(bars);
    inspectionsRef.current = map;
    const latest = bars[bars.length - 1];
    latestRef.current = latest ? map.get(latest.time) ?? null : null;
  }, [bars]);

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
        // 결정 전에는 가짜 epoch가 날짜로 노출되지 않게 세로축 라벨을 끈다.
        vertLine: { color: "#8b95a1", style: LineStyle.Dotted, labelVisible: false },
        horzLine: { color: "#8b95a1", style: LineStyle.Dotted, labelVisible: true },
      },
      // 아래 여백을 넓혀 체결가 라벨이 날짜 축과 겹치지 않게 한다.
      rightPriceScale: { borderVisible: false, scaleMargins: { top: 0.12, bottom: 0.22 } },
      timeScale: {
        borderColor: "#e5e8eb",
        timeVisible: true,
        secondsVisible: false,
        tickMarkFormatter: (time: Time) => labelsRef.current.get(Number(time)) ?? "",
        // 마지막 날짜 라벨이 오른쪽 끝에서 잘리지 않도록 봉 여유를 둔다.
        rightOffset: 6,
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

    chart.subscribeCrosshairMove((param) => {
      const config = hoverConfigRef.current;
      const bar = param.seriesData.get(series) as CandlestickData<Time> | undefined;

      // 호버/터치 드래그 중에는 해당 캔들의 값으로, 벗어나면 최신 봉으로 돌아간다.
      if (!param.time || !param.point || !bar) {
        setInspected(null);
      } else {
        setInspected(inspectionsRef.current.get(Number(param.time)) ?? null);
      }

      if (
        !config.enabled ||
        config.price === null ||
        !param.time ||
        !param.point ||
        !bar ||
        typeof bar.close !== "number"
      ) {
        setHover(null);
        return;
      }
      const label = labelsRef.current.get(Number(param.time)) ?? "";
      setHover({
        // 차트 오른쪽·아래 끝에서는 툴팁이 밖으로 나가지 않게 좌표를 제한한다.
        x: Math.max(4, Math.min(param.point.x + 12, container.clientWidth - 176)),
        y: Math.max(4, Math.min(param.point.y + 12, container.clientHeight - 84)),
        label,
        close: bar.close,
        pct: ((bar.close - config.price) / config.price) * 100,
        baseLabel: config.label,
      });
    });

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
    setInspected(null);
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
    if (!chart) return;
    // 0 이하 가격이 있으면 로그 스케일이 깨지므로 일반 스케일을 유지한다.
    const unsafe = bars.some((bar) => bar.low <= 0 || bar.high <= 0);
    chart.priceScale("right").applyOptions({
      mode: logScale && !unsafe ? PriceScaleMode.Logarithmic : PriceScaleMode.Normal,
    });
  }, [logScale, bars]);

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

  const focus = inspected ?? latestRef.current;
  const change = focus?.changePct ?? 0;
  const changeTone = change > 0 ? "up" : change < 0 ? "down" : "";

  return (
    <>
      <div className="chart-toolbar">
        <div className="bar-readout">
          <span className="readout-label">{focus?.label ?? "—"}</span>
          <span className="readout-ohlc">
            <span>시 <b>{readout(focus?.open)}</b></span>
            <span>고 <b>{readout(focus?.high)}</b></span>
            <span>저 <b>{readout(focus?.low)}</b></span>
            <span>종 <b>{readout(focus?.close)}</b></span>
          </span>
          <span className={`readout-change ${changeTone}`}>
            {`${change > 0 ? "+" : ""}${change.toFixed(2)}%`}
          </span>
          <span className="readout-volume">거래량 {formatVolume(focus?.volume ?? 0)}</span>
        </div>
        <div className="chart-tools">
          {canPause && (
            <button
              type="button"
              className={`tool-button ${paused ? "paused" : ""}`}
              onClick={onTogglePause}
              disabled={pauseBusy}
              aria-pressed={paused}
            >
              {paused ? <Play size={13} aria-hidden="true" /> : <Pause size={13} aria-hidden="true" />}
              {paused ? "이어서 보기" : "일시정지"}
            </button>
          )}
          <button
            type="button"
            className={`tool-button ${logScale ? "active" : ""}`}
            onClick={onToggleLogScale}
            aria-pressed={logScale}
          >
            로그
          </button>
        </div>
      </div>

      {revealed && (
        <div className="view-toggle" role="group" aria-label="차트 보기">
          <button
            type="button"
            className={revealView === "full" ? "active" : ""}
            aria-pressed={revealView === "full"}
            onClick={() => onRevealView("full")}
          >
            전체 흐름
          </button>
          <button
            type="button"
            className={revealView === "trade" ? "active" : ""}
            aria-pressed={revealView === "trade"}
            onClick={() => onRevealView("trade")}
          >
            매수·매도 확대
          </button>
        </div>
      )}

      <div className="ma-legend" aria-label="이동평균선">
        <span className="ma-legend-title">이평선</span>
        {MA_LINES.map((line) => (
          <span key={line.period} className="ma-legend-item">
            <i style={{ backgroundColor: line.color }} />
            {line.period}
            <b className="ma-value">{readout(focus?.ma[line.period])}</b>
          </span>
        ))}
      </div>

      {paused && (
        <p className="pause-notice" role="status">
          일시정지 중이에요. 매매는 이어서 본 뒤에 할 수 있어요.
        </p>
      )}

      <div className="chart-wrap">
        <div ref={containerRef} className="candle-chart" />
        {hover && (
          <div className="chart-tooltip" style={{ left: hover.x, top: hover.y }} aria-hidden="true">
            <strong className="tooltip-date">{hover.label}</strong>
            <span className="tooltip-row">
              <span>종가</span>
              <b>{hover.close.toLocaleString("ko-KR")}</b>
            </span>
            <span className="tooltip-row">
              <span>{hover.baseLabel} 대비</span>
              <b className={hover.pct > 0 ? "up" : hover.pct < 0 ? "down" : ""}>
                {`${hover.pct > 0 ? "+" : ""}${hover.pct.toFixed(2)}%`}
              </b>
            </span>
          </div>
        )}
      </div>
    </>
  );
}
