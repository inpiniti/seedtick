import { useEffect, useRef, type MouseEvent } from "react";
import { Volume2, VolumeX } from "lucide-react";
import { krw, signedPct } from "../hooks/useDrillSession";
import { formatDays, t, useLocale } from "../i18n";
import { spawnButtonRipple } from "../motion/buttonRipple";
import { EASE, gsap, prefersReducedMotion } from "../motion/gsapSetup";
import { playSfx } from "../motion/sfx";
import { useOdometer } from "../motion/useOdometer";
import type { ChallengeYears } from "../types";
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
  soundOn: boolean;
  onToggleSound: () => void;
  showHome: boolean;
  onHome: () => void;
  onOpenLeaderboard: (event: MouseEvent<HTMLAnchorElement>) => void;
  onOpenReplay: (event: MouseEvent<HTMLAnchorElement>) => void;
  onOpenFeedback: () => void;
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
  soundOn,
  onToggleSound,
  showHome,
  onHome,
  onOpenLeaderboard,
  onOpenReplay,
  onOpenFeedback,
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
          <a
            href="/leaderboard"
            className="nav-link"
            onPointerDown={(event) =>
              spawnButtonRipple(event.currentTarget, event.clientX, event.clientY)
            }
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
            onClick={onOpenFeedback}
          >
            {t("topbar.feedback")}
          </button>
          {showHome && (
            <button
              type="button"
              className="nav-link subtle"
              onPointerDown={(event) =>
                spawnButtonRipple(event.currentTarget, event.clientX, event.clientY)
              }
              onClick={onHome}
            >
              {t("topbar.home")}
            </button>
          )}
          <LanguageToggle />
          <button
            type="button"
            className={`sound-toggle ${soundOn ? "on" : ""}`}
            onClick={() => {
              onToggleSound();
              if (!soundOn) playSfx("click");
            }}
            aria-label={soundOn ? t("topbar.soundOn") : t("topbar.soundOff")}
            aria-pressed={soundOn}
            title={soundOn ? t("topbar.soundOn") : t("topbar.soundOff")}
          >
            {soundOn ? (
              <Volume2 size={15} aria-hidden="true" />
            ) : (
              <VolumeX size={15} aria-hidden="true" />
            )}
          </button>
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
