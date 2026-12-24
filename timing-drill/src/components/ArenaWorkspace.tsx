import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type MutableRefObject, type RefObject } from "react";
import type { SeriesMarker, Time } from "lightweight-charts";
import type { EquityPoint } from "../analytics";
import { MODE_BEAT_MS } from "../hooks/useDrillSession";
import { formatKrw, marketLabel as marketName, t, useLocale } from "../i18n";
import { marketBadgeClass } from "../markets";
import { EASE, gsap, prefersReducedMotion, useGSAP } from "../motion/gsapSetup";
import { playSfx } from "../motion/sfx";
import type { ChartBridge, FxEvent } from "../motion/types";
import { useScrambleText } from "../motion/useScrambleText";
import type {
  Bar,
  DecisionResult,
  RoundCreated,
  RoundSummary,
  TimingMode,
  Tone,
  UserAction,
  ViewResponse,
} from "../types";
import { CandleChart } from "./CandleChart";
import { ChartFxOverlay } from "./ChartFxOverlay";
import { DecisionBar } from "./DecisionBar";
import { LiveHud } from "./LiveHud";
import { RevealPanel } from "./RevealPanel";
import { LivePaperPanel } from "./LivePaperPanel";
import { SessionTracker } from "./SessionTracker";
import { Week52Gauge } from "./Week52Gauge";

interface ArenaWorkspaceProps {
  round: RoundCreated;
  view: ViewResponse | null;
  bars: Bar[];
  markers: SeriesMarker<Time>[];
  phase: "playing" | "long" | "revealed";
  isDesktop: boolean;
  busy: boolean;
  pauseBusy: boolean;
  paused: boolean;
  hasRecovery: boolean;
  gameOver: boolean;
  selectedMode: TimingMode;
  capitalKrw: number;
  cumulativeDays: number;
  totalTargetDays: number;
  tradesCount: number;
  winRatePct: number;
  roundsPlayed: number | null;
  currentStreak: number;
  equityCurve: EquityPoint[];
  gameHistory: RoundSummary[];
  revealView: "full" | "trade";
  onRevealView: (next: "full" | "trade") => void;
  fx: FxEvent | null;
  beatKey: number;
  chartCardRef: RefObject<HTMLElement | null>;
  chartBridgeRef: MutableRefObject<ChartBridge | null>;
  aiEnabled: boolean;
  onToggleAi: () => void;
  onDecide: (action: UserAction) => void;
  onAdvance: () => void;
  onTogglePause: () => void;
  onNextOrFinish: () => void;
  onRestart: () => void;
}

export function ArenaWorkspace({
  round,
  view,
  bars,
  markers,
  phase,
  isDesktop,
  busy,
  pauseBusy,
  paused,
  hasRecovery,
  gameOver,
  selectedMode,
  capitalKrw,
  cumulativeDays,
  totalTargetDays,
  tradesCount,
  winRatePct,
  roundsPlayed,
  currentStreak,
  equityCurve,
  gameHistory,
  revealView,
  onRevealView,
  fx,
  beatKey,
  chartCardRef,
  chartBridgeRef,
  aiEnabled,
  onToggleAi,
  onDecide,
  onAdvance,
  onTogglePause,
  onNextOrFinish,
  onRestart,
}: ArenaWorkspaceProps) {
  useLocale();
  const [streamCount, setStreamCount] = useState(0);
  // 차트에 실제로 그려진 마지막 봉. 도착만 하고 스태거 대기 중인 봉은 포함하지 않는다.
  const [drawnBar, setDrawnBar] = useState<Bar | null>(null);
  const handleDrawnBar = useCallback((bar: Bar | null) => {
    setDrawnBar((previous) => (previous?.time === bar?.time ? previous : bar));
  }, []);
  const marketBadgeRef = useRef<HTMLSpanElement | null>(null);
  const stockNameRef = useRef<HTMLSpanElement | null>(null);
  const glitchTimerRef = useRef<number | null>(null);
  const sheenTimerRef = useRef<number | null>(null);
  // 부모 콜백 참조는 봉 틱마다 바뀌므로 ref 경유 안정 콜백으로 넘겨 DecisionBar memo를 살린다.
  const decideRef = useRef(onDecide);
  decideRef.current = onDecide;
  const advanceRef = useRef(onAdvance);
  advanceRef.current = onAdvance;
  const stableDecide = useCallback((action: UserAction) => {
    decideRef.current(action);
  }, []);
  const stableAdvance = useCallback(() => {
    advanceRef.current();
  }, []);
  const handleBridge = useCallback(
    (bridge: ChartBridge | null) => {
      chartBridgeRef.current = bridge;
    },
    [chartBridgeRef],
  );

  const holding = phase === "long";
  const revealed = phase === "revealed";
  const result: DecisionResult | null = view?.result ?? null;
  const resultKey = result ? `${round.round_id}:${result.exit_time}:${result.action}` : null;
  const identity = revealed ? result?.identity ?? null : null;
  const currentTime =
    !view?.current_time || view.current_time === "지금" ? t("arena.now") : view.current_time;

  const symbolRef = useScrambleText(identity?.symbol ?? "???", revealed && !!identity);
  const decisionTimeRef = useScrambleText(
    identity?.decision_time ?? currentTime,
    revealed && !!identity,
  );

  const handleVerdictImpact = useCallback(
    (tone: Tone) => {
      const card = chartCardRef.current;
      if (!card || prefersReducedMotion()) return;
      gsap.fromTo(
        card,
        { y: 0 },
        { y: 3, duration: 0.075, yoyo: true, repeat: 1, ease: "power2.out", clearProps: "transform" },
      );
      if (glitchTimerRef.current !== null) {
        window.clearTimeout(glitchTimerRef.current);
        glitchTimerRef.current = null;
      }
      if (sheenTimerRef.current !== null) {
        window.clearTimeout(sheenTimerRef.current);
        sheenTimerRef.current = null;
      }
      card.classList.remove("fx-glitch", "fx-sheen");
      if (tone === "miss") {
        void card.offsetWidth;
        card.classList.add("fx-glitch");
        glitchTimerRef.current = window.setTimeout(() => {
          card.classList.remove("fx-glitch");
          glitchTimerRef.current = null;
        }, 190);
      } else if (tone === "good") {
        void card.offsetWidth;
        card.classList.add("fx-sheen");
        sheenTimerRef.current = window.setTimeout(() => {
          card.classList.remove("fx-sheen");
          sheenTimerRef.current = null;
        }, 750);
      }
    },
    [chartCardRef],
  );

  // 해답 공개: 0.65초 동안 미래 봉 타임랩스 스트리밍
  useEffect(() => {
    if (!result || !resultKey) {
      setStreamCount(0);
      return;
    }
    playSfx("reveal");
    const total = result.future_bars.length;
    if (total === 0 || prefersReducedMotion()) {
      setStreamCount(total);
      if (!prefersReducedMotion()) {
        playSfx("stamp");
        handleVerdictImpact(result.tone);
      }
      return;
    }
    setStreamCount(0);
    const impactTimer = window.setTimeout(() => {
      playSfx("stamp");
      handleVerdictImpact(result.tone);
    }, 600);
    const proxy = { count: 0 };
    const tween = gsap.to(proxy, {
      count: total,
      duration: 0.65,
      ease: "power2.inOut",
      onUpdate: () => setStreamCount(Math.floor(proxy.count)),
      onComplete: () => setStreamCount(total),
    });
    return () => {
      tween.kill();
      window.clearTimeout(impactTimer);
    };
  }, [result, resultKey, handleVerdictImpact]);

  useEffect(() => {
    return () => {
      if (glitchTimerRef.current !== null) window.clearTimeout(glitchTimerRef.current);
      if (sheenTimerRef.current !== null) window.clearTimeout(sheenTimerRef.current);
      chartCardRef.current?.classList.remove("fx-glitch", "fx-sheen");
    };
  }, [round.round_id, chartCardRef]);

  // 해답 공개 시 시장 뱃지 3D 플립 + 종목명 마스크 와이프 리빌
  useGSAP(
    () => {
      if (!revealed || !identity || prefersReducedMotion()) return;
      if (marketBadgeRef.current) {
        gsap.fromTo(
          marketBadgeRef.current,
          { rotationX: 90, opacity: 0, transformPerspective: 420 },
          {
            rotationX: 0,
            opacity: 1,
            duration: 0.46,
            ease: "back.out(1.8)",
            clearProps: "transform,opacity",
          },
        );
      }
      if (stockNameRef.current) {
        gsap.fromTo(
          stockNameRef.current,
          { clipPath: "inset(0 100% 0 0)", opacity: 0, x: -8 },
          {
            clipPath: "inset(0 0% 0 0)",
            opacity: 1,
            x: 0,
            duration: 0.44,
            ease: EASE.slide,
            clearProps: "clipPath,transform,opacity",
          },
        );
      }
    },
    { dependencies: [revealed, identity], revertOnUpdate: true },
  );

  const revealBars = result?.reveal_bars;
  const streamCut =
    revealBars && result ? Math.max(0, revealBars.length - result.future_bars.length) : 0;
  const isStreaming =
    revealed && !!result && !!revealBars && streamCount < result.future_bars.length;
  const displayBars = useMemo(() => {
    if (!revealed || !revealBars || revealBars.length === 0) return bars;
    return revealBars.slice(0, Math.min(revealBars.length, streamCut + 1 + streamCount));
  }, [bars, revealed, revealBars, streamCut, streamCount]);

  const labelByTime = useMemo(
    () => new Map(displayBars.map((bar) => [bar.time, bar.label])),
    [displayBars],
  );

  const shownName = identity?.name ?? t("arena.undisclosedName");
  const marketDisplay = identity ? marketName(identity.market) : t("arena.undisclosedMarket");
  // HUD·52주 현재가는 서버 최신값이 아니라 차트에 그려진 봉 기준으로 맞춘다.
  // 도착한 봉이 스태거로 늦게 그려지는 동안 상단 숫자가 봉보다 앞서 나가지 않게 한다.
  const drawnIndex =
    !revealed && drawnBar ? displayBars.findIndex((bar) => bar.time === drawnBar.time) : -1;
  const drawnLag = drawnIndex >= 0 ? displayBars.length - 1 - drawnIndex : 0;
  const drawnClose = drawnIndex >= 0 && drawnBar ? drawnBar.close : null;
  const week52Low = view?.week52_low ?? round.week52_low ?? null;
  const week52High = view?.week52_high ?? round.week52_high ?? null;
  const week52Current = drawnClose ?? view?.current_price ?? round.decision_price ?? null;
  const slippagePct = round.slippage_pct ?? 0.5;

  const entryForHud = view?.entry_price ?? result?.entry_price ?? null;
  const currentForHud = drawnClose ?? view?.current_price ?? null;
  const holdingPct =
    holding && entryForHud !== null && entryForHud !== undefined && currentForHud !== null
      ? ((currentForHud - entryForHud) / entryForHud) * 100
      : 0;
  const currentBetKrw = round.bet_krw ?? view?.bet_krw ?? result?.bet_krw ?? null;
  const stakeKrw = currentBetKrw ?? capitalKrw;
  const holdingKrw = holding ? (stakeKrw * holdingPct) / 100 : 0;
  const nextBetKrw = view?.game?.bet_krw ?? null;
  const nextBetStreak = view?.game?.bet_streak ?? 0;
  const hudTone = holdingPct > 0 ? "up" : holdingPct < 0 ? "down" : "";
  const beatMs = MODE_BEAT_MS[round.mode ?? selectedMode];
  const hudProps = useMemo(
    () => ({
      pnlPct: holdingPct,
      pnlKrw: holdingKrw,
      holdingBars: Math.max(0, (view?.elapsed_bars ?? 0) - drawnLag),
      remainingBars:
        view?.remaining_bars != null ? view.remaining_bars + drawnLag : null,
      beatMs,
      paused,
    }),
    [holdingPct, holdingKrw, view?.elapsed_bars, view?.remaining_bars, drawnLag, beatMs, paused],
  );
  const fxActive = phase === "playing" || phase === "long";
  const chartOverlay = useMemo(
    () => <ChartFxOverlay bridgeRef={chartBridgeRef} fx={fx} active={fxActive} tone={hudTone} />,
    [chartBridgeRef, fx, fxActive, hudTone],
  );
  // 보유 중이 아닐 때 LiveHud(strip)는 null을 그려 빈 툴바 행이 남으므로 아예 넘기지 않는다.
  const toolbarHud = useMemo(
    () => (isDesktop || !holding ? null : <LiveHud {...hudProps} active={holding} />),
    [isDesktop, hudProps, holding],
  );

  const activeMode = round.mode ?? selectedMode;
  const showBeatCharge =
    activeMode !== "manual" &&
    !revealed &&
    !hasRecovery &&
    !gameOver &&
    (phase === "playing" || phase === "long");
  const beatTone = holding
    ? holdingPct > 0
      ? "up"
      : holdingPct < 0
        ? "down"
        : ""
    : (view?.remaining_bars ?? 99) <= 5
      ? "urgent"
      : "";

  return (
    <div className="arena-workspace">
      <div className="arena-main">
        <section className="round-head" aria-label={t("arena.stockAria")}>
          <div className="round-title">
            <strong className="symbol" translate="no">
              {revealed && identity ? <span ref={symbolRef}>{identity.symbol}</span> : "???"}
            </strong>
            <span className="stock-name" ref={stockNameRef}>
              {shownName}
            </span>
            <span
              className={`market-badge ${marketBadgeClass(identity?.market)}`}
              ref={marketBadgeRef}
            >
              {marketDisplay}
            </span>
          </div>
          <div className="round-stats">
            <span className="stat">
              <span className="stat-label">
                {revealed ? t("arena.decisionPoint") : t("arena.elapsedBars")}
              </span>
              <strong translate="no">
                {revealed && identity ? (
                  <span ref={decisionTimeRef}>{identity.decision_time}</span>
                ) : (
                  currentTime
                )}
              </strong>
            </span>
            {currentBetKrw != null && (
              <span className="stat">
                <span className="stat-label">{t("arena.bet")}</span>
                <strong translate="no">{formatKrw(currentBetKrw)}</strong>
              </span>
            )}
          </div>
        </section>

        <section className="chart-card" ref={chartCardRef}>
          {showBeatCharge && (
            <div
              className={`beat-charge-track ${beatTone}`}
              style={{ "--beat-ms": `${MODE_BEAT_MS[activeMode]}ms` } as CSSProperties}
              aria-hidden="true"
            >
              <span
                key={beatKey}
                className="beat-charge-fill"
                style={{
                  animationDuration: `${MODE_BEAT_MS[activeMode]}ms`,
                  animationPlayState: paused ? "paused" : "running",
                }}
              />
            </div>
          )}
          <CandleChart
            bars={displayBars}
            markers={markers}
            entryPrice={view?.entry_price ?? result?.entry_price ?? null}
            exitPrice={result?.exit_price ?? null}
            exitTitle={
              result && result.action !== "PASS" && result.action !== "AUTO_PASS"
                ? t("arena.exitSell")
                : t("arena.exitPass")
            }
            revealed={revealed}
            revealView={revealView}
            onRevealView={onRevealView}
            resetKey={`${round.round_id}:${revealed ? "revealed" : "play"}`}
            labelByTime={labelByTime}
            hoverTooltip={revealed && !!result}
            hoverBasePrice={result?.exit_price ?? null}
            hoverBaseLabel={
              result && result.action !== "PASS" && result.action !== "AUTO_PASS"
                ? t("arena.exitSell")
                : t("arena.exitPass")
            }
            paused={paused}
            onDrawnBar={handleDrawnBar}
            canPause={!revealed && round.mode !== "manual"}
            pauseBusy={pauseBusy}
            onTogglePause={onTogglePause}
            streaming={isStreaming}
            beatMs={round.speed_ms || MODE_BEAT_MS[round.mode]}
            onBridge={handleBridge}
            toolbarStatus={toolbarHud}
            overlay={chartOverlay}
          />
        </section>
      </div>

      <aside className="arena-side" aria-label={t("arena.tradingPanelAria")}>
        <LiveHud {...hudProps} active={holding} variant="panel" />
        {revealed && result ? (
          <RevealPanel
            result={result}
            betKrw={result.bet_krw ?? round.bet_krw ?? null}
            nextBetKrw={nextBetKrw}
            nextBetStreak={nextBetStreak}
            isGameOver={gameOver}
            detailed={isDesktop}
            onNext={onNextOrFinish}
            onRestart={onRestart}
          />
        ) : (
          <>
            <Week52Gauge low={week52Low} high={week52High} current={week52Current} />
            <DecisionBar
              status={holding ? "long" : "playing"}
              busy={busy}
              disabled={hasRecovery}
              paused={paused}
              slippagePct={slippagePct}
              betKrw={currentBetKrw}
              mode={round.mode}
              aiEnabled={aiEnabled}
              aiProbProfit20d={view?.ai_prob_profit_20d ?? null}
              aiExpectedRet20dNet={view?.ai_expected_ret_20d_net ?? null}
              aiExpectedRet5dPct={view?.ai_expected_ret_5d_pct ?? null}
              aiLlmVerdict={view?.ai_llm_verdict ?? null}
              onToggleAi={onToggleAi}
              onDecide={stableDecide}
              onAdvance={stableAdvance}
            />
          </>
        )}
        <LivePaperPanel />
        <SessionTracker
          equityCurve={equityCurve}
          history={gameHistory}
          winRatePct={winRatePct}
          tradesCount={tradesCount}
          roundsPlayed={roundsPlayed}
          cumulativeDays={cumulativeDays}
          targetDays={totalTargetDays}
          streak={currentStreak}
        />
      </aside>
    </div>
  );
}
