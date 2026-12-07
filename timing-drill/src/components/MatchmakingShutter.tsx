import { useEffect, useRef, useState, type CSSProperties } from "react";
import { prefersReducedMotion } from "../motion/gsapSetup";
import { playSfx } from "../motion/sfx";
import type { ChallengeYears, TimingMode } from "../types";

export type ShutterOutcome = "success" | "cancel";

interface MatchmakingShutterProps {
  active: boolean;
  years: ChallengeYears;
  mode: TimingMode;
  /** 응답 성공이면 락온 연출을, 에러·취소면 락온 없이 즉시 닫는다. */
  outcome?: ShutterOutcome;
  /** 셔터가 실제로 열리기 시작하는 시점에 차트 카드 줌 리빌을 동기화한다. */
  onOpen?: () => void;
}

const MODE_LABEL: Record<TimingMode, string> = {
  "1s": "1초",
  "3s": "3초",
  "5s": "5초",
  manual: "수동",
};

const MARKETS = [
  "SCAN · US", "SCAN · KR", "SCAN · JP", "SCAN · DE",
  "SCAN · GB", "SCAN · TW", "SCAN · HK", "SCAN · CA",
];
const ERAS = [
  "ERA · 1999", "ERA · 2003", "ERA · 2008", "ERA · 2012",
  "ERA · 2016", "ERA · 2020", "ERA · 2022", "ERA · 2024",
];
const STATUS_MESSAGES = [
  "전 세계 24개 증시 탐색 중",
  "과거 캔들 구간 무작위 추출 중",
  "분석 서버를 깨우는 중 · 곧 열려요",
] as const;

const TICKER_TOP: { market: string; change: string; up: boolean }[] = [
  { market: "US", change: "+3.42% ▲", up: true },
  { market: "KR", change: "-1.18% ▼", up: false },
  { market: "JP", change: "+2.05% ▲", up: true },
  { market: "DE", change: "+1.64% ▲", up: true },
  { market: "GB", change: "-0.82% ▼", up: false },
  { market: "TW", change: "+4.11% ▲", up: true },
];
const TICKER_BOTTOM = [
  "ERA 1999 · DOTCOM", "ERA 2008 · LEHMAN", "ERA 2016 · BREXIT",
  "ERA 2020 · COVID", "ERA 2022 · RATE HIKE", "ERA 2024 · AI RALLY",
];
const GHOST_INITIAL = [26, 38, 46, 30, 52, 40, 24, 48, 34];
const GHOST_LOCKED = [22, 34, 28, 44, 36, 50, 42, 56, 48];

/**
 * 매칭 대기 화면. 응답 전까지 레이더 스캔을 계속 돌리고,
 * 응답이 오면 그제서야 3슬롯을 순차 락온한 뒤 셔터를 연다.
 * 에러·취소로 복귀할 때는 락온/효과음 없이 즉시 닫힌다.
 */
export function MatchmakingShutter({
  active,
  years,
  mode,
  outcome = "success",
  onOpen,
}: MatchmakingShutterProps) {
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
  const drillLabel = `${syncBars.toLocaleString("ko-KR")}봉 · ${MODE_LABEL[mode]}`;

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
      if (eyebrowTextRef.current) eyebrowTextRef.current.textContent = "TARGET SCANNING";
      if (valMarketRef.current) valMarketRef.current.textContent = MARKETS[0];
      if (valEraRef.current) valEraRef.current.textContent = ERAS[2];
      if (valRuleRef.current) valRuleRef.current.textContent = drillLabel;
      [slotMarketRef, slotEraRef, slotRuleRef].forEach((ref) =>
        ref.current?.classList.remove("locked"),
      );

      if (prefersReducedMotion()) {
        if (statusMessageRef.current) statusMessageRef.current.textContent = STATUS_MESSAGES[0];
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
          if (statusMessageRef.current) statusMessageRef.current.textContent = STATUS_MESSAGES[next];
        }
      };
      updateStatus();
      intervals.push(window.setInterval(updateStatus, 100));

      let tick = 0;
      intervals.push(
        window.setInterval(() => {
          tick += 1;
          if (valMarketRef.current) valMarketRef.current.textContent = MARKETS[tick % MARKETS.length];
          if (valEraRef.current) valEraRef.current.textContent = ERAS[(tick * 3) % ERAS.length];
        }, 160),
      );
      return clearAll;
    }

    // 에러·취소(또는 모션 감소)로 돌아온 경우 락온 없이 바로 닫는다.
    if (outcome !== "success" || prefersReducedMotion()) {
      setMounted(false);
      return clearAll;
    }

    // API가 아주 빨라도 스캔 비트가 최소 450ms는 보이도록 한다.
    const elapsed = performance.now() - startedAtRef.current;
    const wait = Math.max(0, 450 - elapsed);

    const lockOn = () => {
      root.classList.remove("is-scanning", "is-slow");
      root.classList.add("is-locked");
      if (eyebrowTextRef.current) eyebrowTextRef.current.textContent = "TARGET LOCKED!";
      if (statusMessageRef.current) statusMessageRef.current.textContent = "블라인드 차트 동기화 완료";

      if (valMarketRef.current) valMarketRef.current.textContent = "BLIND TARGET";
      slotMarketRef.current?.classList.add("locked");
      playSfx("tick");

      later(() => {
        if (valEraRef.current) valEraRef.current.textContent = "TIME WARP";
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
  }, [active, mounted, outcome, drillLabel]);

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
            {[...TICKER_TOP, ...TICKER_TOP].map((item, index) => (
              <span key={index}>
                {item.market} · ??? <b className={item.up ? "t-up" : "t-down"}>{item.change}</b>
              </span>
            ))}
          </div>
        </div>
      </div>
      <div className="shutter-panel bottom">
        <div className="arena-grid-bg" />
        <div className="ticker-band bottom">
          <div className="ticker-track">
            {[...TICKER_BOTTOM, ...TICKER_BOTTOM].map((item, index) => (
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
          <span ref={eyebrowTextRef}>TARGET SCANNING</span>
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
            <span className="t-slot-label">MARKET</span>
            <span className="t-slot-val" ref={valMarketRef}>{MARKETS[0]}</span>
          </div>
          <div className="t-slot" ref={slotEraRef}>
            <span className="t-slot-label">TIMELINE</span>
            <span className="t-slot-val" ref={valEraRef}>{ERAS[2]}</span>
          </div>
          <div className="t-slot" ref={slotRuleRef}>
            <span className="t-slot-label">DRILL</span>
            <span className="t-slot-val" ref={valRuleRef}>{drillLabel}</span>
          </div>
        </div>

        <div className="progress-bar-wrap">
          <div className="progress-bar-ind" />
        </div>

        <div className="status-row">
          <span ref={statusMessageRef}>{STATUS_MESSAGES[0]}</span>
          <span className="status-timer" ref={statusTimerRef}>0.0s</span>
        </div>
      </div>
    </div>
  );
}
