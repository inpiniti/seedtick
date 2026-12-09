import { useEffect, useRef, type MouseEvent } from "react";
import { krw, signedPct } from "../hooks/useDrillSession";
import { formatDays, t, tierLabel, useLocale } from "../i18n";
import { spawnButtonRipple } from "../motion/buttonRipple";
import { EASE, gsap, prefersReducedMotion } from "../motion/gsapSetup";
import { useOdometer } from "../motion/useOdometer";
import { tierClass } from "../tier";
import type { ChallengeYears, RankProfile } from "../types";
import { BackButton } from "./BackButton";
import { LanguageToggle } from "./LanguageToggle";
import { ThemeToggle } from "./ThemeToggle";

interface TopBarProps {
  capitalKrw: number;
  totalReturnPct: number;
  cumulativeDays: number;
  totalTargetDays: number;
  years: ChallengeYears;
  capitalDelta: { id: number; amount: number } | null;
  onClearCapitalDelta: () => void;
  streakView: { value: number; breaking: boolean };
  showHome: boolean;
  onHome: () => void;
  onOpenLeaderboard: (event: MouseEvent<HTMLAnchorElement>) => void;
  onOpenReplay: (event: MouseEvent<HTMLAnchorElement>) => void;
  onOpenFeedback: () => void;
  onOpenRankProfile: () => void;
  rankProfile: RankProfile | null;
  /** 네비 의도를 감지하면 해당 페이지·모달 청크를 미리 불러온다. */
  onLeaderboardIntent?: () => void;
  onReplayIntent?: () => void;
  onFeedbackIntent?: () => void;
  onRankProfileIntent?: () => void;
}

export function TopBar({
  capitalKrw,
  totalReturnPct,
  cumulativeDays,
  totalTargetDays,
  years,
  capitalDelta,
  onClearCapitalDelta,
  streakView,
  showHome,
  onHome,
  onOpenLeaderboard,
  onOpenReplay,
  onOpenFeedback,
  onOpenRankProfile,
  rankProfile,
  onLeaderboardIntent,
  onReplayIntent,
  onFeedbackIntent,
  onRankProfileIntent,
}: TopBarProps) {
  useLocale();
  const capitalValueRef = useOdometer(capitalKrw, krw);
  const returnValueRef = useOdometer(totalReturnPct, signedPct);
  const deltaRef = useRef<HTMLSpanElement | null>(null);
  const streakBadgeRef = useRef<HTMLSpanElement | null>(null);
  const returnTone = totalReturnPct > 0 ? "up" : totalReturnPct < 0 ? "down" : "";
  const progressPct = totalTargetDays > 0 ? Math.min(100, (cumulativeDays / totalTargetDays) * 100) : 0;

  useEffect(() => {
    if (!capitalDelta) return;
    if (prefersReducedMotion()) {
      const timer = window.setTimeout(onClearCapitalDelta, 1100);
      return () => window.clearTimeout(timer);
    }
    const el = deltaRef.current;
    if (!el) return;
    const timeline = gsap.timeline({ onComplete: onClearCapitalDelta });
    timeline
      .fromTo(
        el,
        { y: -4, opacity: 0, scale: 0.85 },
        { y: 6, opacity: 1, scale: 1, duration: 0.24, ease: EASE.slam },
      )
      .to(el, {
        y: 16,
        opacity: 0,
        duration: 0.45,
        delay: 0.9,
        ease: "power2.in",
      });
    return () => {
      timeline.kill();
    };
  }, [capitalDelta, onClearCapitalDelta]);

  useEffect(() => {
    if (streakView.breaking || streakView.value < 2) return;
    const badge = streakBadgeRef.current;
    if (!badge || prefersReducedMotion()) return;
    gsap.fromTo(
      badge,
      { scale: 1.4, rotation: -5 },
      { scale: 1, rotation: 0, duration: 0.4, ease: EASE.slam, clearProps: "transform" },
    );
  }, [streakView.value, streakView.breaking]);

  return (
    <header className="topbar">
      <div className="topbar-inner">
        <div className="topbar-brand-group">
          <div className="topbar-title-group">
            {showHome && <BackButton label={t("topbar.home")} onClick={onHome} />}
            <div className="title-mask">
              <a
                href="/"
                className="brand-link"
                onClick={(event) => {
                  if (
                    event.button === 0 &&
                    !event.metaKey &&
                    !event.ctrlKey &&
                    !event.shiftKey &&
                    !event.altKey
                  ) {
                    event.preventDefault();
                    if (showHome) onHome();
                  }
                }}
              >
                <h1 translate="no">{t("app.brand")}</h1>
              </a>
            </div>
          </div>

          <section className="topbar-account" aria-label={t("topbar.accountAria")}>
            <span className="account-label">{t("topbar.seed")}</span>
            <span className="account-value-wrap">
              <strong className="account-value" translate="no" ref={capitalValueRef}>
                {krw(capitalKrw)}
              </strong>
              {capitalDelta && (
                <span
                  key={capitalDelta.id}
                  ref={deltaRef}
                  className={`account-delta ${capitalDelta.amount > 0 ? "up" : "down"}`}
                  aria-hidden="true"
                >
                  {capitalDelta.amount > 0 ? "+" : ""}
                  {krw(capitalDelta.amount)}
                </span>
              )}
              {streakView.value >= 2 && (
                <span
                  ref={streakBadgeRef}
                  className={`streak-badge ${streakView.breaking ? "is-breaking" : ""} ${streakView.value >= 5 ? "hot" : ""}`.trim()}
                  aria-label={t("topbar.streakAria", { count: streakView.value })}
                >
                  {t("topbar.streak", { count: streakView.value })}
                </span>
              )}
            </span>
            <span className={`account-return ${returnTone}`} translate="no">
              <span ref={returnValueRef}>{signedPct(totalReturnPct)}</span>
            </span>
            <span className="account-days" translate="no">
              <strong>{formatDays(cumulativeDays)}</strong>
              <span className="account-days-total"> / {formatDays(totalTargetDays)}</span>
            </span>
          </section>
        </div>

        <nav className="topbar-nav" aria-label={t("topbar.navAria")}>
          {rankProfile?.registered ? (
            <button
              type="button"
              className="topbar-tier topbar-tier-badge"
              onPointerDown={(event) =>
                spawnButtonRipple(event.currentTarget, event.clientX, event.clientY)
              }
              onMouseEnter={onRankProfileIntent}
              onFocus={onRankProfileIntent}
              onClick={onOpenRankProfile}
              aria-haspopup="dialog"
              aria-label={t("tier.chipLabel")}
            >
              <span className={`tier-badge ${tierClass(rankProfile.tier)}`}>
                {tierLabel(rankProfile.tier)}
              </span>
            </button>
          ) : (
            <button
              type="button"
              className="nav-link topbar-tier"
              onPointerDown={(event) =>
                spawnButtonRipple(event.currentTarget, event.clientX, event.clientY)
              }
              onMouseEnter={onRankProfileIntent}
              onFocus={onRankProfileIntent}
              onClick={onOpenRankProfile}
              aria-haspopup="dialog"
            >
              {t("tier.chipLabel")}
            </button>
          )}
          <a
            href="/leaderboard"
            className="nav-link"
            onPointerDown={(event) =>
              spawnButtonRipple(event.currentTarget, event.clientX, event.clientY)
            }
            onMouseEnter={onLeaderboardIntent}
            onFocus={onLeaderboardIntent}
            onClick={onOpenLeaderboard}
          >
            {t("topbar.leaderboard")}
          </a>
          <a
            href="/replay"
            className="nav-link"
            onPointerDown={(event) =>
              spawnButtonRipple(event.currentTarget, event.clientX, event.clientY)
            }
            onMouseEnter={onReplayIntent}
            onFocus={onReplayIntent}
            onClick={onOpenReplay}
          >
            {t("topbar.replay")}
          </a>
          <button
            type="button"
            className="nav-link"
            onPointerDown={(event) =>
              spawnButtonRipple(event.currentTarget, event.clientX, event.clientY)
            }
            onMouseEnter={onFeedbackIntent}
            onFocus={onFeedbackIntent}
            onClick={onOpenFeedback}
          >
            {t("topbar.feedback")}
          </button>
          <LanguageToggle />
          <ThemeToggle />
        </nav>
      </div>

      <div
        className="game-progress"
        role="progressbar"
        aria-label={t("topbar.progressAria", { years })}
        aria-valuenow={cumulativeDays}
        aria-valuemin={0}
        aria-valuemax={totalTargetDays}
      >
        <div
          className={`game-progress-fill ${cumulativeDays > 0 ? "is-active" : ""}`.trim()}
          style={{ width: `${progressPct}%` }}
        />
      </div>
    </header>
  );
}
