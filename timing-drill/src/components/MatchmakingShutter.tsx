import { useEffect, useRef, useState, type CSSProperties } from "react";
import { formatInteger, marketLabel, t, timingModeLabel, useLocale } from "../i18n";
import { prefersReducedMotion } from "../motion/gsapSetup";
import { playSfx } from "../motion/sfx";
import type { ChallengeYears, Market, TimingMode } from "../types";

export type ShutterOutcome = "success" | "cancel";

interface MatchmakingShutterProps {
  active: boolean;
  years: ChallengeYears;
  mode: TimingMode;
  outcome?: ShutterOutcome;
  onOpen?: () => void;
}

const SCAN_MARKETS: Market[] = ["US", "KR", "JP", "DE", "GB", "TW", "HK", "CA"];
const SCAN_ERAS = [1999, 2003, 2008, 2012, 2016, 2020, 2022, 2024];

const TICKER_TOP: { market: Market; change: string; up: boolean }[] = [
  { market: "US", change: "+3.42% ▲", up: true },
  { market: "KR", change: "-1.18% ▼", up: false },
  { market: "JP", change: "+2.05% ▲", up: true },
  { market: "DE", change: "+1.64% ▲", up: true },
  { market: "GB", change: "-0.82% ▼", up: false },
  { market: "TW", change: "+4.11% ▲", up: true },
];
const GHOST_INITIAL = [26, 38, 46, 30, 52, 40, 24, 48, 34];
const GHOST_LOCKED = [22, 34, 28, 44, 36, 50, 42, 56, 48];

/**
 * 매칭 대기 셔터. 응답 전까지 레이더 스캔과 티커를 돌리고,
 * 응답이 오면 3슬롯을 순차 잠금(락온)한 뒤 상하 셔터를 열어 차트를 드러낸다.
 */
export function MatchmakingShutter({
  active,
  years,
  mode,
  outcome = "success",
  onOpen,
}: MatchmakingShutterProps) {
  const locale = useLocale();
  const [mounted, setMounted] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const onOpenRef = useRef(onOpen);
  onOpenRef.current = onOpen;
  const eyebrowTextRef = useRef<HTMLSpanElement | null>(null);
  const valMarketRef = useRef<HTMLSpanElement | null>(null);
  const valEraRef = useRef<HTMLSpanElement | null>(null);
  const valRuleRef = useRef<HTMLSpanElement | null>(null);
  const slotMarketRef = useRef<HTMLDivElement | null>(null);
  const slotEraRef = useRef<HTMLDivElement | null>(null);
  const slotRuleRef = useRef<HTMLDivElement | null>(null);
  const statusMessageRef = useRef<HTMLSpanElement | null>(null);
  const statusTimerRef = useRef<HTMLSpanElement | null>(null);
  const startedAtRef = useRef(0);

  const syncBars = years * 250;
  const drillLabel = t("shutter.rule", {
    bars: formatInteger(syncBars),
    mode: timingModeLabel(mode),
  });
  const markets = SCAN_MARKETS.map((market) =>
    t("shutter.marketScan", { market: marketLabel(market) }),
  );
  const eras = SCAN_ERAS.map((year) => t("shutter.era", { year }));
  const statusMessages = [t("shutter.status0"), t("shutter.status1"), t("shutter.status2")];
  const tickerTop = TICKER_TOP.map((item) => ({ ...item, market: marketLabel(item.market) }));
  const tickerBottom = [
    t("shutter.event1999"),
    t("shutter.event2008"),
    t("shutter.event2016"),
    t("shutter.event2020"),
    t("shutter.event2022"),
    t("shutter.event2024"),
  ];

  useEffect(() => {
    if (!active) return;
    startedAtRef.current = performance.now();
    setMounted(true);
  }, [active]);

  useEffect(() => {
    if (!mounted) return;
    const root = rootRef.current;
    if (!root) return;

    const timeouts: number[] = [];
    const intervals: number[] = [];
    const clearAll = () => {
      timeouts.forEach((id) => window.clearTimeout(id));
      intervals.forEach((id) => window.clearInterval(id));
      timeouts.length = 0;
      intervals.length = 0;
    };
    const later = (fn: () => void, delay: number) => {
      timeouts.push(window.setTimeout(fn, delay));
    };

    if (active) {
      root.classList.remove("is-locked", "is-laser", "is-open", "is-slow");
      root.classList.add("is-scanning");
      if (eyebrowTextRef.current) eyebrowTextRef.current.textContent = t("shutter.marketSearch");
      if (valMarketRef.current) valMarketRef.current.textContent = markets[0];
      if (valEraRef.current) valEraRef.current.textContent = eras[2];
      if (valRuleRef.current) valRuleRef.current.textContent = drillLabel;
      [slotMarketRef, slotEraRef, slotRuleRef].forEach((ref) =>
        ref.current?.classList.remove("locked"),
      );

      if (prefersReducedMotion()) {
        if (statusMessageRef.current) statusMessageRef.current.textContent = statusMessages[0];
        if (statusTimerRef.current) statusTimerRef.current.textContent = "0.0s";
        return clearAll;
      }

      let bucket = -1;
      const updateStatus = () => {
        const elapsed = (performance.now() - startedAtRef.current) / 1000;
        if (statusTimerRef.current) statusTimerRef.current.textContent = `${elapsed.toFixed(1)}s`;
        const next = elapsed >= 5 ? 2 : elapsed >= 2.2 ? 1 : 0;
        if (next !== bucket) {
          bucket = next;
          root.classList.toggle("is-slow", next === 2);
          if (statusMessageRef.current) statusMessageRef.current.textContent = statusMessages[next];
        }
      };
      updateStatus();
      intervals.push(window.setInterval(updateStatus, 100));

      let tick = 0;
      intervals.push(
        window.setInterval(() => {
          tick += 1;
          if (valMarketRef.current) valMarketRef.current.textContent = markets[tick % markets.length];
          if (valEraRef.current) valEraRef.current.textContent = eras[(tick * 3) % eras.length];
        }, 160),
      );
      return clearAll;
    }

    if (outcome !== "success" || prefersReducedMotion()) {
      setMounted(false);
      return clearAll;
    }

    const elapsed = performance.now() - startedAtRef.current;
    const wait = Math.max(0, 450 - elapsed);

    const lockOn = () => {
      root.classList.remove("is-scanning", "is-slow");
      root.classList.add("is-locked");
      if (eyebrowTextRef.current) eyebrowTextRef.current.textContent = t("shutter.ready");
      if (statusMessageRef.current) statusMessageRef.current.textContent = t("shutter.synced");

      if (valMarketRef.current) valMarketRef.current.textContent = t("shutter.undisclosedStock");
      slotMarketRef.current?.classList.add("locked");
      playSfx("tick");

      later(() => {
        if (valEraRef.current) valEraRef.current.textContent = t("shutter.undisclosedTime");
        slotEraRef.current?.classList.add("locked");
        playSfx("tick");
      }, 80);
      later(() => {
        if (valRuleRef.current) valRuleRef.current.textContent = drillLabel;
        slotRuleRef.current?.classList.add("locked");
        root.classList.add("is-laser");
        playSfx("lock");
      }, 160);
      later(() => {
        root.classList.add("is-open");
        onOpenRef.current?.();
      }, 520);
      later(() => setMounted(false), 880);
    };

    if (wait > 0) later(lockOn, wait);
    else lockOn();

    return clearAll;
  }, [active, mounted, outcome, drillLabel, locale]);

  if (!mounted) return null;

  const ghostStyle = (height: number, lockedHeight: number, index: number) =>
    ({
      "--gc-h": `${height}px`,
      "--gc-locked-h": `${lockedHeight}px`,
      "--gc-i": index,
    }) as CSSProperties;

  return (
    <div className="match-shutter is-scanning" ref={rootRef} aria-hidden="true">
      <div className="shutter-panel top">
        <div className="arena-grid-bg" />
        <div className="ticker-band top">
          <div className="ticker-track">
            {[...tickerTop, ...tickerTop].map((item, index) => (
              <span key={index}>
                {item.market} · {t("shutter.prevDay")}{" "}
                <b className={item.up ? "t-up" : "t-down"}>{item.change}</b>
              </span>
            ))}
          </div>
        </div>
      </div>
      <div className="shutter-panel bottom">
        <div className="arena-grid-bg" />
        <div className="ticker-band bottom">
          <div className="ticker-track">
            {[...tickerBottom, ...tickerBottom].map((item, index) => (
              <span key={index}>{item}</span>
            ))}
          </div>
        </div>
      </div>
      <div className="scan-beam" />
      <div className="lock-laser" />

      <div className="shutter-stage">
        <div className="eyebrow-tag">
          <i className="eyebrow-dot" />
          <span ref={eyebrowTextRef}>{t("shutter.marketSearch")}</span>
        </div>

        <div className="reticle-wrap">
          <div className="reticle-ring-outer" />
          <div className="reticle-ring-inner" />
          <div className="reticle-ticks" />
          <div className="shockwave-ring" />
          <div className="ghost-candles">
            {GHOST_INITIAL.map((height, index) => (
              <i
                key={index}
                className={`gc-bar ${index % 3 === 0 ? "down" : "up"}`}
                style={ghostStyle(height, GHOST_LOCKED[index], index)}
              />
            ))}
          </div>
        </div>

        <div className="telemetry-grid">
          <div className="t-slot" ref={slotMarketRef}>
            <span className="t-slot-label">{t("shutter.labelMarket")}</span>
            <span className="t-slot-val" ref={valMarketRef}>{markets[0]}</span>
          </div>
          <div className="t-slot" ref={slotEraRef}>
            <span className="t-slot-label">{t("shutter.labelTime")}</span>
            <span className="t-slot-val" ref={valEraRef}>{eras[2]}</span>
          </div>
          <div className="t-slot" ref={slotRuleRef}>
            <span className="t-slot-label">{t("shutter.labelRule")}</span>
            <span className="t-slot-val" ref={valRuleRef}>{drillLabel}</span>
          </div>
        </div>

        <div className="progress-bar-wrap">
          <div className="progress-bar-ind" />
        </div>

        <div className="status-row">
          <span ref={statusMessageRef}>{statusMessages[0]}</span>
          <span className="status-timer" ref={statusTimerRef}>0.0s</span>
        </div>
      </div>
    </div>
  );
}
