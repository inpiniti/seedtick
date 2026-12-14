import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import {
  CandlestickSeries,
  ColorType,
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
import { formatPrice, t, useLocale } from "../i18n";
import { getMaLines } from "../ma";
import { spawnButtonRipple } from "../motion/buttonRipple";
import { gsap, prefersReducedMotion } from "../motion/gsapSetup";
import type { ChartBridge, ChartGeometry, ChartPoint } from "../motion/types";
import { useSlidingIndicator } from "../motion/useSlidingIndicator";
import type { ThemePalette } from "../theme";
import type { Bar } from "../types";
import { useTheme } from "./ThemeProvider";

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
  /** 자동 모드 일시정지. 정지 중에는 매매 버튼이 잠긴다. */
  paused: boolean;
  canPause: boolean;
  pauseBusy: boolean;
  onTogglePause: () => void;
  /** 차트 상단 도구 행 왼쪽에 붙는 상태 표시(보유 중 HUD). */
  toolbarStatus?: ReactNode;
  /** 실제로 차트에 그려진 마지막 봉을 알린다. 스태거로 아직 안 그려진 봉은 포함하지 않으며, 리셋 시 null이다. */
  onDrawnBar?: (bar: Bar | null) => void;
  /** 차트 위에 겹쳐 그리는 FX·판정 레이어. 차트 높이는 그대로 유지한다. */
  overlay?: ReactNode;
  /** time/price → 픽셀 좌표 브릿지를 부모로 넘긴다. */
  onBridge?: (bridge: ChartBridge | null) => void;
  onGeometry?: (geometry: ChartGeometry | null) => void;
  /** 미래 봉 고속 재생 중에는 자동 확대/축소 연출을 잠시 멈춘다. */
  streaming?: boolean;
  /** 봉 간격(ms). 플레이 중 도착한 봉을 이 간격 그리드에 맞춰 재생한다. 0이면 즉시 표시. */
  beatMs?: number;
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

function toVolume(bar: Bar, palette: ThemePalette) {
  return {
    time: bar.time as UTCTimestamp,
    value: bar.volume,
    color: bar.close >= bar.open ? palette.volumeUp : palette.volumeDown,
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

function movingAverageAt(bars: Bar[], index: number, period: number): number | null {
  if (index < period - 1) return null;
  let sum = 0;
  for (let i = index - period + 1; i <= index; i += 1) sum += bars[i].close;
  return sum / period;
}

const FOCUS_PAD_BARS = 30;
// 도착이 몰린 봉은 박자(beatMs) 그리드에 맞춰 한 봉씩 재생해 도착 지터가
// 화면상 불규칙한 간격으로 보이지 않게 한다. 오래 밀린 봉은 한 번에 따라잡는다.
const MAX_PENDING_BARS = 6;

interface PendingBar {
  bar: Bar;
  ma: Partial<Record<number, number>>;
}

function getTradeLogicalRange(
  bars: Bar[],
  markers: SeriesMarker<Time>[],
): { from: number; to: number } | null {
  const markerTimes = new Set(markers.map((marker) => Number(marker.time)));
  const indices = bars
    .map((bar, index) => (markerTimes.has(bar.time) ? index : -1))
    .filter((index) => index >= 0);
  if (indices.length === 0 || bars.length === 0) return null;

  // 전체 흐름에서는 봉이 촘촘해지므로 거래 지점 주변만 확대해 화살표를 또렷하게 보여준다.
  const fromIndex = Math.max(0, Math.min(...indices) - FOCUS_PAD_BARS);
  const toIndex = Math.min(bars.length - 1, Math.max(...indices) + FOCUS_PAD_BARS);
  return { from: fromIndex - 0.5, to: toIndex + 0.5 };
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
  paused,
  canPause,
  pauseBusy,
  onTogglePause,
  toolbarStatus,
  onDrawnBar,
  overlay,
  onBridge,
  onGeometry,
  streaming = false,
  beatMs = 0,
}: CandleChartProps) {
  const labelsRef = useRef(labelByTime);
  const bridgeCallbackRef = useRef(onBridge);
  const geometryCallbackRef = useRef(onGeometry);
  const drawnBarCallbackRef = useRef(onDrawnBar);
  const hoverConfigRef = useRef({
    enabled: hoverTooltip,
    price: hoverBasePrice,
    label: hoverBaseLabel,
  });
  const { palette } = useTheme();
  const locale = useLocale();
  const [hover, setHover] = useState<HoverTooltipInfo | null>(null);
  // 차트 생성 이펙트는 한 번만 실행되므로 최신 테마·데이터는 ref로 참조한다.
  const paletteRef = useRef(palette);
  paletteRef.current = palette;
  const containerRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const seriesRef = useRef<ISeriesApi<"Candlestick"> | null>(null);
  const volumeSeriesRef = useRef<ISeriesApi<"Histogram"> | null>(null);
  const maSeriesRef = useRef<Partial<Record<number, ISeriesApi<"Line">>>>({});
  const markersRef = useRef<ISeriesMarkersPluginApi<Time> | null>(null);
  const priceLineRef = useRef<IPriceLine | null>(null);
  const exitPriceLineRef = useRef<IPriceLine | null>(null);
  const lastTimeRef = useRef(-1);
  const latestBarRef = useRef<Bar | null>(null);
  // 실제로 차트에 그려진 봉. 테마 변경 시 거래량을 다시 칠할 때 사용한다.
  const appliedBarsRef = useRef<Bar[]>([]);
  const pendingBarsRef = useRef<PendingBar[]>([]);
  const drainTimerRef = useRef<number | null>(null);
  const revealedRef = useRef(revealed);
  revealedRef.current = revealed;
  const beatMsRef = useRef(beatMs);
  beatMsRef.current = beatMs;
  // 다음 봉을 재생할 목표 시각(performance.now 기준). 0이면 그리드 미설정이라 즉시 재생한다.
  const nextReleaseAtRef = useRef(0);
  const cameraTweenRef = useRef<gsap.core.Tween | null>(null);
  const prevRevealViewRef = useRef<"full" | "trade">(revealView);
  const viewToggleRef = useRef<HTMLDivElement | null>(null);
  const viewPillRef = useSlidingIndicator(viewToggleRef, "button.active", [revealed, revealView]);

  useEffect(() => {
    labelsRef.current = labelByTime;
  }, [labelByTime]);

  useEffect(() => {
    bridgeCallbackRef.current = onBridge;
    geometryCallbackRef.current = onGeometry;
    drawnBarCallbackRef.current = onDrawnBar;
  }, [onBridge, onGeometry, onDrawnBar]);

  const getPoint = useCallback((time: number, price?: number): ChartPoint | null => {
    const chart = chartRef.current;
    if (!chart || !Number.isFinite(time)) return null;
    const x = chart.timeScale().timeToCoordinate(time as UTCTimestamp);
    if (x === null || x === undefined) return null;
    let y: number | null = null;
    if (price !== undefined && seriesRef.current) {
      y = seriesRef.current.priceToCoordinate(price);
    }
    return {
      x,
      y: typeof y === "number" ? y : (containerRef.current?.clientHeight ?? 0) / 2,
    };
  }, []);

  const getLatestBarTime = useCallback(
    (): number | null => latestBarRef.current?.time ?? null,
    [],
  );

  const buildGeometry = useCallback((): ChartGeometry | null => {
    const chart = chartRef.current;
    const container = containerRef.current;
    if (!chart || !container) return null;
    const last = latestBarRef.current;
    return {
      latest: last ? getPoint(last.time, last.close) : null,
      entry: null,
      exit: null,
      width: container.clientWidth,
      height: container.clientHeight,
    };
  }, [getPoint]);

  const emitGeometry = useCallback(() => {
    const geometry = buildGeometry();
    if (geometry) geometryCallbackRef.current?.(geometry);
  }, [buildGeometry]);

  const emitDrawnBar = useCallback((bar: Bar | null) => {
    drawnBarCallbackRef.current?.(bar);
  }, []);

  const applyPendingBar = useCallback(
    (item: PendingBar) => {
      const series = seriesRef.current;
      const volumeSeries = volumeSeriesRef.current;
      const chart = chartRef.current;
      if (!series || !volumeSeries || !chart) return;
      appliedBarsRef.current.push(item.bar);
      series.update(toCandle(item.bar));
      volumeSeries.update(toVolume(item.bar, paletteRef.current));
      for (const line of getMaLines(paletteRef.current)) {
        const value = item.ma[line.period];
        if (value !== undefined) {
          maSeriesRef.current[line.period]?.update({
            time: item.bar.time as UTCTimestamp,
            value,
          });
        }
      }
      latestBarRef.current = item.bar;
      emitDrawnBar(item.bar);
      if (!revealedRef.current) chart.timeScale().scrollToRealTime();
      emitGeometry();
    },
    [emitDrawnBar, emitGeometry],
  );

  const drainPendingBars = useCallback(() => {
    drainTimerRef.current = null;
    const next = pendingBarsRef.current.shift();
    if (!next) return;
    applyPendingBar(next);
    if (pendingBarsRef.current.length === 0) return;
    const beat = beatMsRef.current;
    const now = performance.now();
    // 목표 시각을 박자만큼만 전진시켜 타이머가 늦게 실행돼도 그리드 위상을 유지한다.
    nextReleaseAtRef.current += beat;
    if (nextReleaseAtRef.current < now - beat) {
      // 깊은 지체(탭 복귀 등) 뒤에는 그리드를 현재로 되돌려 한꺼번에 쏟아지지 않게 한다.
      nextReleaseAtRef.current = now + beat;
    }
    drainTimerRef.current = window.setTimeout(
      drainPendingBars,
      Math.max(0, nextReleaseAtRef.current - now),
    );
  }, [applyPendingBar]);

  const flushPendingBars = useCallback(() => {
    if (drainTimerRef.current !== null) {
      window.clearTimeout(drainTimerRef.current);
      drainTimerRef.current = null;
    }
    const pending = pendingBarsRef.current;
    if (pending.length === 0) return;
    pendingBarsRef.current = [];
    for (const item of pending) applyPendingBar(item);
    nextReleaseAtRef.current = performance.now() + beatMsRef.current;
  }, [applyPendingBar]);

  useEffect(() => {
    hoverConfigRef.current = {
      enabled: hoverTooltip,
      price: hoverBasePrice,
      label: hoverBaseLabel,
    };
    setHover(null);
  }, [hoverTooltip, hoverBasePrice, hoverBaseLabel, resetKey]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const initialPalette = paletteRef.current;
    const chart = createChart(container, {
      width: container.clientWidth,
      height: container.clientHeight,
      layout: {
        background: { type: ColorType.Solid, color: initialPalette.chartBg },
        textColor: initialPalette.muted,
        fontFamily: '"Pretendard Variable", Pretendard, -apple-system, BlinkMacSystemFont, sans-serif',
        fontSize: 11,
      },
      grid: {
        vertLines: { color: initialPalette.grid },
        horzLines: { color: initialPalette.grid },
      },
      crosshair: {
        // 결정 전에는 가짜 epoch가 날짜로 노출되지 않게 세로축 라벨을 끈다.
        vertLine: { color: initialPalette.crosshair, style: LineStyle.Dotted, labelVisible: false },
        horzLine: { color: initialPalette.crosshair, style: LineStyle.Dotted, labelVisible: true },
      },
      // 아래 여백을 넓혀 체결가 라벨이 날짜 축과 겹치지 않게 한다.
      rightPriceScale: { borderVisible: false, scaleMargins: { top: 0.12, bottom: 0.22 } },
      timeScale: {
        borderColor: initialPalette.border,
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
      upColor: initialPalette.candleUp,
      downColor: initialPalette.candleDown,
      borderUpColor: initialPalette.candleBorderUp,
      borderDownColor: initialPalette.candleBorderDown,
      wickUpColor: initialPalette.candleUp,
      wickDownColor: initialPalette.candleDown,
    });

    const volumeSeries = chart.addSeries(HistogramSeries, {
      priceFormat: { type: "volume" },
      priceScaleId: "",
      lastValueVisible: false,
      priceLineVisible: false,
    });
    volumeSeries.priceScale().applyOptions({ scaleMargins: { top: 0.82, bottom: 0 } });

    for (const line of getMaLines(initialPalette)) {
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
    bridgeCallbackRef.current?.({ getPoint, getGeometry: buildGeometry, getLatestBarTime });

    chart.subscribeCrosshairMove((param) => {
      const config = hoverConfigRef.current;
      const bar = param.seriesData.get(series) as CandlestickData<Time> | undefined;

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
      emitGeometry();
    });
    observer.observe(container);

    return () => {
      cameraTweenRef.current?.kill();
      cameraTweenRef.current = null;
      if (drainTimerRef.current !== null) {
        window.clearTimeout(drainTimerRef.current);
        drainTimerRef.current = null;
      }
      pendingBarsRef.current = [];
      observer.disconnect();
      bridgeCallbackRef.current?.(null);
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

  // 테마가 바뀌어도 차트 인스턴스를 재생성하지 않는다. 옵션만 갱신하고
  // 거래량 데이터를 새 팔레트로 다시 넣은 뒤 보던 구간을 그대로 복원한다.
  useEffect(() => {
    const chart = chartRef.current;
    const series = seriesRef.current;
    const volumeSeries = volumeSeriesRef.current;
    if (!chart || !series || !volumeSeries) return;

    const visibleRange = chart.timeScale().getVisibleLogicalRange();
    chart.applyOptions({
      layout: {
        background: { type: ColorType.Solid, color: palette.chartBg },
        textColor: palette.muted,
      },
      grid: { vertLines: { color: palette.grid }, horzLines: { color: palette.grid } },
      crosshair: {
        vertLine: { color: palette.crosshair },
        horzLine: { color: palette.crosshair },
      },
      timeScale: { borderColor: palette.border },
    });
    series.applyOptions({
      upColor: palette.candleUp,
      downColor: palette.candleDown,
      borderUpColor: palette.candleBorderUp,
      borderDownColor: palette.candleBorderDown,
      wickUpColor: palette.candleUp,
      wickDownColor: palette.candleDown,
    });
    volumeSeries.setData(appliedBarsRef.current.map((bar) => toVolume(bar, palette)));
    for (const line of getMaLines(palette)) {
      maSeriesRef.current[line.period]?.applyOptions({ color: line.color });
    }
    priceLineRef.current?.applyOptions({ color: palette.markerBuy });
    exitPriceLineRef.current?.applyOptions({ color: palette.markerPass });
    if (visibleRange) chart.timeScale().setVisibleLogicalRange(visibleRange);
  }, [palette]);

  useEffect(() => {
    cameraTweenRef.current?.kill();
    cameraTweenRef.current = null;
    prevRevealViewRef.current = "full";
    if (drainTimerRef.current !== null) {
      window.clearTimeout(drainTimerRef.current);
      drainTimerRef.current = null;
    }
    pendingBarsRef.current = [];
    nextReleaseAtRef.current = 0;
    appliedBarsRef.current = [];
    const series = seriesRef.current;
    const volumeSeries = volumeSeriesRef.current;
    if (!series || !volumeSeries) return;
    series.setData([]);
    volumeSeries.setData([]);
    for (const maSeries of Object.values(maSeriesRef.current)) maSeries?.setData([]);
    lastTimeRef.current = -1;
    latestBarRef.current = null;
    emitDrawnBar(null);
    markersRef.current?.setMarkers([]);
    if (priceLineRef.current) {
      series.removePriceLine(priceLineRef.current);
      priceLineRef.current = null;
    }
    if (exitPriceLineRef.current) {
      series.removePriceLine(exitPriceLineRef.current);
      exitPriceLineRef.current = null;
    }
  }, [resetKey, emitDrawnBar]);

  useEffect(() => {
    const series = seriesRef.current;
    const volumeSeries = volumeSeriesRef.current;
    const chart = chartRef.current;
    if (!series || !volumeSeries || !chart) return;
    const fresh = bars.filter((bar) => bar.time > lastTimeRef.current);
    if (fresh.length === 0) return;
    lastTimeRef.current = fresh[fresh.length - 1].time;

    if (fresh.length > 50) {
      // 여러 봉이 한 번에 들어오면(해답 시간 감기 포함) 전체 데이터로 교체해야 한다.
      // 새 봉만 setData하면 이전 봉이 사라져 마커가 붙을 지점을 잃고 오른쪽 끝으로 밀린다.
      flushPendingBars();
      appliedBarsRef.current = bars.slice();
      series.setData(bars.map(toCandle));
      volumeSeries.setData(bars.map((bar) => toVolume(bar, paletteRef.current)));
      latestBarRef.current = bars[bars.length - 1] ?? null;
      emitDrawnBar(latestBarRef.current);
      nextReleaseAtRef.current = 0;
      for (const line of getMaLines(paletteRef.current)) {
        maSeriesRef.current[line.period]?.setData(movingAverage(bars, line.period));
      }
      emitGeometry();
      if (!revealed) chart.timeScale().scrollToRealTime();
      return;
    }

    // 새 봉의 이평선 값은 전체 배열을 다시 계산하지 않고 해당 구간만 계산해 둔다.
    // 응답이 몰려 봉이 여러 개 와도 이평선 전체를 매번 업로드하지 않아도 된다.
    const baseIndex = bars.length - fresh.length;
    const items: PendingBar[] = fresh.map((bar, offset) => {
      const index = baseIndex + offset;
      const ma: Partial<Record<number, number>> = {};
      for (const line of getMaLines(paletteRef.current)) {
        const value = movingAverageAt(bars, index, line.period);
        if (value !== null) ma[line.period] = value;
      }
      return { bar, ma };
    });

    if (revealed || streaming || paused) {
      // 해답 공개·일시정지·타임랩스 중에는 리듬 연출이 우선이라 즉시 반영한다.
      flushPendingBars();
      for (const item of items) applyPendingBar(item);
      return;
    }

    const beat = beatMsRef.current;
    if (beat <= 0) {
      // 수동 모드 등 박자가 없으면 도착 즉시 그린다.
      for (const item of items) applyPendingBar(item);
      return;
    }
    const now = performance.now();
    if (pendingBarsRef.current.length === 0 && now >= nextReleaseAtRef.current) {
      const first = items.shift();
      if (first) {
        applyPendingBar(first);
        nextReleaseAtRef.current = now + beat;
      }
    }
    pendingBarsRef.current.push(...items);

    if (pendingBarsRef.current.length > MAX_PENDING_BARS) {
      // 오래 백그라운드에 있다 돌아온 경우처럼 밀린 봉이 너무 많으면 한 번에 따라잡는다.
      flushPendingBars();
      return;
    }
    if (pendingBarsRef.current.length > 0 && drainTimerRef.current === null) {
      drainTimerRef.current = window.setTimeout(
        drainPendingBars,
        Math.max(0, nextReleaseAtRef.current - now),
      );
    }
  }, [
    bars,
    revealed,
    streaming,
    paused,
    applyPendingBar,
    drainPendingBars,
    flushPendingBars,
    emitGeometry,
    emitDrawnBar,
  ]);

  useEffect(() => {
    if (!paused && !revealed && !streaming) return;
    flushPendingBars();
  }, [paused, revealed, streaming, flushPendingBars]);

  useEffect(() => {
    const chart = chartRef.current;
    if (!chart || !revealed || streaming) return;
    const switchedByUser = prevRevealViewRef.current !== revealView;
    prevRevealViewRef.current = revealView;
    const animateCamera = switchedByUser && !prefersReducedMotion();
    const timeScale = chart.timeScale();
    const beforeRange = animateCamera ? timeScale.getVisibleLogicalRange() : null;

    const tweenLogicalRange = (
      start: { from: number; to: number },
      end: { from: number; to: number },
      onFinish: () => void,
    ) => {
      cameraTweenRef.current?.kill();
      const proxy = { from: start.from, to: start.to };
      cameraTweenRef.current = gsap.to(proxy, {
        from: end.from,
        to: end.to,
        duration: 0.35,
        ease: "power3.inOut",
        onUpdate: () => timeScale.setVisibleLogicalRange({ from: proxy.from, to: proxy.to }),
        onComplete: () => {
          cameraTweenRef.current = null;
          onFinish();
        },
      });
    };

    if (revealView === "trade") {
      const target = getTradeLogicalRange(bars, markers);
      if (!target) {
        timeScale.fitContent();
        return;
      }
      if (!beforeRange) {
        timeScale.setVisibleLogicalRange(target);
        return;
      }
      tweenLogicalRange(beforeRange, target, () => timeScale.setVisibleLogicalRange(target));
    } else {
      if (!beforeRange) {
        timeScale.fitContent();
        return;
      }
      timeScale.fitContent();
      const target = timeScale.getVisibleLogicalRange();
      if (!target) return;
      timeScale.setVisibleLogicalRange(beforeRange);
      tweenLogicalRange(beforeRange, target, () => timeScale.fitContent());
    }

    return () => {
      cameraTweenRef.current?.kill();
      cameraTweenRef.current = null;
    };
  }, [bars, markers, revealed, revealView, streaming]);

  useEffect(() => {
    const series = seriesRef.current;
    if (!series) return;
    // 매수 화살표가 아직 그리지 않은 봉에 붙지 않도록, 마커 시점의 봉이 밀려 있을 때만
    // 밀린 봉을 먼저 반영한다. (보유 중 매 봉마다 flush하면 2봉 묶임 완화가 무효가 된다.)
    if (!revealed && markers.length > 0) {
      const latest = latestBarRef.current;
      const markerTime = Math.max(...markers.map((marker) => Number(marker.time)));
      if (!latest || markerTime > latest.time) flushPendingBars();
    }
    if (!markersRef.current) {
      markersRef.current = createSeriesMarkers<Time>(series, markers);
    } else {
      // 실제 봉으로 데이터를 교체한 뒤에도 마커를 다시 적용해 위치가 밀리지 않게 한다.
      markersRef.current.setMarkers(markers);
    }
  }, [bars, markers, revealed, flushPendingBars]);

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
        color: paletteRef.current.markerBuy,
        lineWidth: 1,
        lineStyle: LineStyle.Dashed,
        axisLabelVisible: true,
        title: t("chart.buyPrice"),
      });
    }
    if (exitPrice !== null) {
      exitPriceLineRef.current = series.createPriceLine({
        price: exitPrice,
        color: paletteRef.current.markerPass,
        lineWidth: 1,
        lineStyle: LineStyle.Dashed,
        axisLabelVisible: true,
        title: exitTitle,
      });
    }
    emitGeometry();
  }, [entryPrice, exitPrice, exitTitle, emitGeometry, locale]);

  return (
    <>
      {(toolbarStatus != null || canPause) && (
        <div className="chart-toolbar">
          {toolbarStatus}
          {canPause && (
            <div className="chart-tools">
              <button
                type="button"
                className={`tool-button ${paused ? "paused" : ""}`}
                data-hotkey="pause"
                onPointerDown={(event) => spawnButtonRipple(event.currentTarget, event.clientX, event.clientY)}
                onClick={onTogglePause}
                disabled={pauseBusy}
                aria-pressed={paused}
              >
                <span className="tool-icon" key={paused ? "play" : "pause"}>
                  {paused ? <Play size={13} aria-hidden="true" /> : <Pause size={13} aria-hidden="true" />}
                </span>
                {paused ? t("chart.resume") : t("chart.pause")}
                <kbd>K</kbd>
              </button>
            </div>
          )}
        </div>
      )}

      {revealed && (
        <div className="view-toggle" ref={viewToggleRef} role="group" aria-label={t("chart.viewAria")}>
          <span className="sliding-pill" ref={viewPillRef} aria-hidden="true" />
          <button
            type="button"
            className={revealView === "full" ? "active" : ""}
            aria-pressed={revealView === "full"}
            onClick={() => onRevealView("full")}
          >
            {t("chart.full")}
          </button>
          <button
            type="button"
            className={revealView === "trade" ? "active" : ""}
            aria-pressed={revealView === "trade"}
            onClick={() => onRevealView("trade")}
          >
            {t("chart.trade")}
          </button>
        </div>
      )}

      <div className="ma-legend" aria-label={t("chart.maLegend")}>
        <span className="ma-legend-title">{t("chart.maLabel")}</span>
        {getMaLines(palette).map((line) => (
          <span key={line.period} className="ma-legend-item">
            <i style={{ backgroundColor: line.color }} />
            {line.period}
          </span>
        ))}
      </div>

      {paused && (
        <p className="pause-notice" role="status">
          {t("chart.pauseNotice")}
        </p>
      )}

      <div className="chart-wrap">
        <div ref={containerRef} className="candle-chart" />
        {paused && !revealed && (
          <div className="chart-pause-frost" aria-hidden="true">
            <span className="frost-badge">{t("chart.pauseBadge")}</span>
            <small>{t("chart.pauseFrozen")}</small>
          </div>
        )}
        {hover && (
          <div className="chart-tooltip" style={{ left: hover.x, top: hover.y }} aria-hidden="true">
            <strong className="tooltip-date">{hover.label}</strong>
            <span className="tooltip-row">
              <span>{t("chart.close")}</span>
              <b>{formatPrice(hover.close)}</b>
            </span>
            <span className="tooltip-row">
              <span>{t("chart.vsBase", { base: hover.baseLabel })}</span>
              <b className={hover.pct > 0 ? "up" : hover.pct < 0 ? "down" : ""}>
                {`${hover.pct > 0 ? "+" : ""}${hover.pct.toFixed(2)}%`}
              </b>
            </span>
          </div>
        )}
        {overlay}
      </div>
    </>
  );
}
