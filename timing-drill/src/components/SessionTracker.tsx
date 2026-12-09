import { memo, useRef } from "react";
import type { EquityPoint } from "../analytics";
import { actionLabel, formatDays, formatSignedPct, t, useLocale } from "../i18n";
import { gsap, prefersReducedMotion, useGSAP } from "../motion/gsapSetup";
import type { RoundSummary } from "../types";
import { Sparkline } from "./Sparkline";

interface SessionTrackerProps {
  equityCurve: EquityPoint[];
  history: RoundSummary[];
  winRatePct: number;
  tradesCount: number;
  roundsPlayed: number | null;
  cumulativeDays: number;
  targetDays: number;
  streak?: number;
}

function signedPct(value: number): string {
  return formatSignedPct(value);
}

export const SessionTracker = memo(function SessionTracker({
  equityCurve,
  history,
  winRatePct,
  tradesCount,
  roundsPlayed,
  cumulativeDays,
  targetDays,
  streak = 0,
}: SessionTrackerProps) {
  useLocale();
  const rootRef = useRef<HTMLElement | null>(null);
  const lastRoundIdRef = useRef<string | null>(null);
  const progress = targetDays > 0 ? Math.min(100, (cumulativeDays / targetDays) * 100) : 0;
  const recent = [...history].slice(-4).reverse();
  const curve = equityCurve.map((point) => point.returnPct);
  const lastReturn = curve.length > 0 ? curve[curve.length - 1] : 0;
  const curveColor =
    lastReturn > 0 ? "var(--up)" : lastReturn < 0 ? "var(--down)" : "var(--primary)";
  const newestRoundId = recent[0]?.roundId ?? null;
  const hasNewRound = newestRoundId !== null && newestRoundId !== lastRoundIdRef.current;

  useGSAP(
    () => {
      if (!rootRef.current || prefersReducedMotion()) return;
      lastRoundIdRef.current = newestRoundId;
      if (!hasNewRound) return;
      const newest = rootRef.current.querySelector(".tracker-log li");
      if (newest) {
        gsap.fromTo(
          newest,
          { y: -12, opacity: 0 },
          { y: 0, opacity: 1, duration: 0.3, ease: "power3.out", clearProps: "transform,opacity" },
        );
      }
      gsap.fromTo(
        rootRef.current.querySelectorAll(".tracker-metrics strong"),
        { scale: 1.24 },
        { scale: 1, duration: 0.34, stagger: 0.05, ease: "back.out(2)", clearProps: "transform" },
      );
    },
    {
      scope: rootRef,
      dependencies: [newestRoundId, winRatePct, tradesCount, roundsPlayed],
      revertOnUpdate: true,
    },
  );

  return (
    <section className="session-tracker" ref={rootRef} aria-label={t("tracker.aria")}>
      <div className="tracker-head">
        <span className="tracker-title">{t("tracker.title")}</span>
        {streak >= 2 && (
          <span className={`streak-badge compact ${streak >= 5 ? "hot" : ""}`}>
            {t("tracker.streak", { count: streak })}
          </span>
        )}
        <span className="tracker-days" translate="no">
          {t("tracker.days", { done: formatDays(cumulativeDays), total: formatDays(targetDays) })}
        </span>
      </div>

      <div className="tracker-progress" aria-hidden="true">
        <i style={{ width: `${progress}%` }} />
      </div>

      <div className="tracker-chart">
        <Sparkline
          values={curve}
          width={300}
          height={68}
          color={curveColor}
          animateMode="append"
          ariaLabel={t("tracker.chartAria", { pct: signedPct(lastReturn) })}
        />
        <div className="tracker-chart-meta">
          <span>{t("tracker.assetTrend")}</span>
          <strong className={lastReturn > 0 ? "up" : lastReturn < 0 ? "down" : ""} translate="no">
            {signedPct(lastReturn)}
          </strong>
        </div>
      </div>

      <div className="tracker-metrics">
        <span>
          {t("tracker.winRate")} <strong translate="no">{winRatePct}%</strong>
        </span>
        <span>
          {t("tracker.trades")}{" "}
          <strong translate="no">{t("tracker.tradeCount", { count: tradesCount })}</strong>
        </span>
        <span>
          {t("tracker.rounds")} <strong translate="no">{roundsPlayed ?? history.length}</strong>
        </span>
      </div>

      <div className="tracker-log">
        <span className="tracker-log-title">{t("tracker.recent")}</span>
        {recent.length === 0 ? (
          <p className="tracker-log-empty">{t("tracker.empty")}</p>
        ) : (
          <ul>
            {recent.map((row, index) => (
              <li
                key={row.roundId}
                className={
                  index === 0 && hasNewRound
                    ? `is-new ${row.pnlPct > 0 ? "up" : row.pnlPct < 0 ? "down" : ""}`
                    : ""
                }
              >
                <span className="tracker-log-action">{actionLabel(row.action)}</span>
                <span className="tracker-log-day" translate="no">
                  {formatDays(row.gameDays)}
                </span>
                <strong
                  className={row.pnlPct > 0 ? "up" : row.pnlPct < 0 ? "down" : ""}
                  translate="no"
                >
                  {signedPct(row.pnlPct)}
                </strong>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="tracker-hotkeys" aria-label={t("tracker.hotkeysAria")}>
        <span>
          <kbd data-hotkey-hint="buy sell" translate="no">B</kbd> {t("tracker.buySell")}
        </span>
        <span>
          <kbd data-hotkey-hint="pass" translate="no">P</kbd> {t("tracker.pass")}
        </span>
        <span>
          <kbd data-hotkey-hint="pause" translate="no">K</kbd> {t("tracker.pause")}
        </span>
        <span>
          <kbd data-hotkey-hint="advance" translate="no">→</kbd> {t("tracker.nextBar")}
        </span>
        <span>
          <kbd data-hotkey-hint="next" translate="no">Enter</kbd> {t("tracker.nextRound")}
        </span>
      </div>
    </section>
  );
});
