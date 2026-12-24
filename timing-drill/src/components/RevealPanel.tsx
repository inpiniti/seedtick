import { useRef } from "react";
import {
  formatKrw,
  formatPrice,
  formatSignedKrw,
  formatSignedPct,
  formatTradingDays,
  t,
  useLocale,
  verdictText,
} from "../i18n";
import { spawnButtonRipple } from "../motion/buttonRipple";
import { EASE, gsap, prefersReducedMotion, useGSAP } from "../motion/gsapSetup";
import { useOdometer } from "../motion/useOdometer";
import type { DecisionResult } from "../types";

interface RevealPanelProps {
  result: DecisionResult;
  betKrw?: number | null;
  nextBetKrw?: number | null;
  nextBetStreak?: number;
  isGameOver?: boolean;
  /** 데스크탑 사이드바에서만 판정·체결가·미래 도달률을 추가로 노출한다. */
  detailed?: boolean;
  onNext: () => void;
  onRestart: () => void;
}

function signedPct(value: number): string {
  return formatSignedPct(value);
}

function price(value: number | null): string {
  return value === null ? "—" : formatPrice(value);
}

export function RevealPanel({
  result,
  betKrw = null,
  nextBetKrw = null,
  nextBetStreak = 0,
  isGameOver = false,
  detailed = false,
  onNext,
  onRestart,
}: RevealPanelProps) {
  useLocale();
  const scope = useRef<HTMLElement | null>(null);
  const isSell = result.action !== "PASS" && result.action !== "AUTO_PASS";
  const pnlTone = result.pnl_pct > 0 ? "up" : result.pnl_pct < 0 ? "down" : "";
  // 구버전 분석기는 game_days를 보내지 않는다. 누적 일수와 같은 최소 1일 기준을 쓴다.
  const usedDays = Math.max(1, result.game_days);
  const turnReturnText = result.instant
    ? t("reveal.noEffect")
    : isSell
      ? signedPct(result.pnl_pct)
      : "0.00%";
  const turnMoneyText = result.instant
    ? t("reveal.notRecorded")
    : isSell
      ? formatSignedKrw(result.pnl_krw)
      : t("reveal.notEntered");
  const stakeKrw = betKrw ?? result.bet_krw ?? null;

  const showReturnOdometer = !result.instant && isSell;
  const returnOdoRef = useOdometer(result.pnl_pct, signedPct, 0);

  useGSAP(
    () => {
      if (!scope.current || prefersReducedMotion()) return;
      const targets = scope.current.querySelectorAll(".reveal-item, .reveal-actions");
      gsap.fromTo(
        targets,
        { y: 18, opacity: 0 },
        {
          y: 0,
          opacity: 1,
          duration: 0.42,
          stagger: 0.065,
          ease: EASE.slide,
          clearProps: "transform,opacity",
        },
      );
    },
    { scope, dependencies: [result], revertOnUpdate: true },
  );

  return (
    <section className="reveal" aria-label={t("reveal.aria")} ref={scope}>
      <div className="reveal-grid">
        <div className="reveal-item">
          <span className="reveal-label">{t("reveal.turnReturn")}</span>
          <strong className={`reveal-value ${pnlTone}`}>
            {showReturnOdometer ? <span ref={returnOdoRef}>{turnReturnText}</span> : turnReturnText}
          </strong>
          <span className="reveal-sub">
            {turnMoneyText}
            {!result.instant && isSell && stakeKrw != null
              ? ` · ${t("reveal.betOf", { amount: formatKrw(stakeKrw) })}`
              : ""}
          </span>
        </div>
        <div className="reveal-item">
          <span className="reveal-label">{t("reveal.periodUsed")}</span>
          <strong className="reveal-value">
            {result.instant ? "—" : formatTradingDays(usedDays)}
          </strong>
          <span className="reveal-sub">
            {result.instant
              ? t("reveal.notRecorded")
              : isSell
                ? t("reveal.heldOf", { count: formatTradingDays(result.holding_bars) })
                : t("reveal.noBuy")}
          </span>
        </div>
      </div>

      {detailed && (
        <div className="reveal-extra">
          <div className="reveal-item compact">
            <span className="reveal-label">{t("reveal.verdict")}</span>
            <strong className="reveal-value small">{result.verdict ? verdictText(result) : "—"}</strong>
            <span className="reveal-sub">
              {result.auto_closed
                ? t("reveal.autoClosed")
                : result.instant
                  ? t("reveal.instant")
                  : t("reveal.manual")}
            </span>
          </div>
          <div className="reveal-item compact">
            <span className="reveal-label">{t("reveal.fillPrice")}</span>
            <strong className="reveal-value small">
              {price(result.entry_fill_price)} → {price(result.exit_fill_price)}
            </strong>
            <span className="reveal-sub">{t("reveal.slippageNote")}</span>
          </div>
          <div className="reveal-item compact">
            <span className="reveal-label">{t("reveal.futureHigh")}</span>
            <strong className="reveal-value small up">{signedPct(result.best_return_pct)}</strong>
            <span className="reveal-sub">{price(result.best_price)}</span>
          </div>
          <div className="reveal-item compact">
            <span className="reveal-label">{t("reveal.futureLow")}</span>
            <strong className="reveal-value small down">{signedPct(result.worst_return_pct)}</strong>
            <span className="reveal-sub">{price(result.worst_price)}</span>
          </div>
        </div>
      )}

      {!isGameOver && nextBetKrw != null && (
        <div className="bet-next reveal-item">
          <span className="bet-next-label">{t("reveal.nextBet")}</span>
          <strong className="bet-next-value" translate="no">
            {formatKrw(nextBetKrw)}
          </strong>
          <span className="bet-next-note">
            {isSell
              ? result.pnl_krw > 0
                ? t("reveal.betReset")
                : t("reveal.betDoubled")
              : t("reveal.betKept")}
            {nextBetStreak > 0
              ? ` · ${t("reveal.lossStreak", { count: nextBetStreak })}`
              : ""}
          </span>
        </div>
      )}

      <div className={`reveal-actions${isGameOver ? " is-single" : ""}`}>
        <button
          type="button"
          className="action-button primary next-button"
          data-hotkey="next"
          onPointerDown={(event) => spawnButtonRipple(event.currentTarget, event.clientX, event.clientY)}
          onClick={onNext}
        >
          {isGameOver ? t("reveal.finishResult") : t("reveal.nextRound")} <kbd>Enter</kbd>
        </button>
        {!isGameOver && (
          <button
            type="button"
            className="action-button ghost finish-restart"
            onPointerDown={(event) => spawnButtonRipple(event.currentTarget, event.clientX, event.clientY)}
            onClick={onRestart}
          >
            {t("reveal.restart")}
          </button>
        )}
      </div>
    </section>
  );
}
