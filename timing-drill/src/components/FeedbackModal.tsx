import { useEffect, useRef, useState, type FormEvent } from "react";
import { sendFeedback } from "../api";
import { localizeError, t, useLocale } from "../i18n";
import { EASE, gsap, prefersReducedMotion } from "../motion/gsapSetup";
import type { ChallengeYears, FeedbackType, TimingMode } from "../types";

interface FeedbackModalProps {
  open: boolean;
  onClose: () => void;
  phase: string;
  years: ChallengeYears;
  mode: TimingMode;
  roundId?: string | null;
  nickname: string;
}

const TYPES: { value: FeedbackType; labelKey: "feedback.bug" | "feedback.idea" | "feedback.other" }[] = [
  { value: "bug", labelKey: "feedback.bug" },
  { value: "idea", labelKey: "feedback.idea" },
  { value: "other", labelKey: "feedback.other" },
];

type Status = "idle" | "sending" | "done" | "error";

const MIN_FEEDBACK_LENGTH = 5;

export function FeedbackModal({
  open,
  onClose,
  phase,
  years,
  mode,
  roundId,
  nickname,
}: FeedbackModalProps) {
  useLocale();
  const [rendered, setRendered] = useState(open);
  const [type, setType] = useState<FeedbackType>("bug");
  const [message, setMessage] = useState("");
  const [email, setEmail] = useState("");
  const [website, setWebsite] = useState("");
  const [status, setStatus] = useState<Status>("idle");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const overlayRef = useRef<HTMLDivElement | null>(null);
  const sheetRef = useRef<HTMLElement | null>(null);
  const messageRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    if (!open) return;
    setRendered(true);
    setType("bug");
    setMessage("");
    setEmail("");
    setStatus("idle");
    setErrorMessage(null);
  }, [open]);

  // 진입 시 백드롭 디졸브 + 팝인, 퇴장 시 디졸브 아웃 후 언마운트한다.
  useEffect(() => {
    if (!rendered) return;
    const overlay = overlayRef.current;
    const sheet = sheetRef.current;
    if (!overlay || !sheet) return;

    if (prefersReducedMotion()) {
      if (!open) setRendered(false);
      return;
    }

    gsap.killTweensOf([overlay, sheet]);
    if (open) {
      const timeline = gsap.timeline();
      timeline
        .fromTo(overlay, { opacity: 0 }, { opacity: 1, duration: 0.2, ease: "power2.out" }, 0)
        .fromTo(
          sheet,
          { scale: 0.95, y: 14, opacity: 0 },
          {
            scale: 1,
            y: 0,
            opacity: 1,
            duration: 0.3,
            ease: EASE.slide,
            clearProps: "transform,opacity",
          },
          0,
        );
      return () => {
        timeline.kill();
      };
    }

    const timeline = gsap.timeline({ onComplete: () => setRendered(false) });
    timeline
      .to(overlay, { opacity: 0, duration: 0.18, ease: "power2.in" }, 0)
      .to(sheet, { scale: 0.97, y: 8, opacity: 0, duration: 0.18, ease: "power2.in" }, 0);
    return () => {
      timeline.kill();
    };
  }, [open, rendered]);

  useEffect(() => {
    if (!open) return;
    const timer = window.setTimeout(() => messageRef.current?.focus(), 100);
    return () => window.clearTimeout(timer);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  if (!rendered) return null;

  const trimmed = message.trim();
  const sending = status === "sending";
  const canSubmit = trimmed.length >= MIN_FEEDBACK_LENGTH && !sending && status !== "done";

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!canSubmit) return;
    setStatus("sending");
    setErrorMessage(null);
    try {
      await sendFeedback({
        type,
        message: trimmed,
        ...(email.trim() ? { email: email.trim() } : {}),
        nickname,
        context: {
          phase,
          years,
          mode,
          ...(roundId ? { round_id: roundId } : {}),
          viewport: `${window.innerWidth}x${window.innerHeight}`,
        },
        website,
      });
      setStatus("done");
    } catch (error) {
      setStatus("error");
      setErrorMessage(
        error instanceof Error && error.message
          ? error.message
          : t("feedback.errorGeneric"),
      );
    }
  };

  const displayError = errorMessage ? localizeError(errorMessage) ?? errorMessage : null;

  return (
    <div className="fb-overlay" ref={overlayRef} onMouseDown={onClose}>
      <section
        className="fb-sheet"
        ref={sheetRef}
        role="dialog"
        aria-modal="true"
        aria-label={t("feedback.aria")}
        onMouseDown={(event) => event.stopPropagation()}
      >
        <header className="fb-head">
          <div>
            <h2>{t("feedback.title")}</h2>
            <p>{t("feedback.desc")}</p>
          </div>
          <button type="button" className="fb-close" onClick={onClose} aria-label={t("feedback.close")}>
            ✕
          </button>
        </header>

        {status === "done" ? (
          <div className="fb-done">
            <span className="fb-done-icon" aria-hidden="true">
              ✓
            </span>
            <strong>{t("feedback.doneTitle")}</strong>
            <p>{t("feedback.doneBody")}</p>
            <button type="button" className="fb-submit" onClick={onClose}>
              {t("feedback.doneClose")}
            </button>
          </div>
        ) : (
          <form onSubmit={(event) => void handleSubmit(event)}>
            <div className="fb-types" role="group" aria-label={t("feedback.typesAria")}>
              {TYPES.map((option) => (
                <button
                  key={option.value}
                  type="button"
                  className={type === option.value ? "active" : ""}
                  aria-pressed={type === option.value}
                  onClick={() => setType(option.value)}
                >
                  {t(option.labelKey)}
                </button>
              ))}
            </div>

            <div className="fb-field">
              <label htmlFor="fb-message">{t("feedback.message")}</label>
              <textarea
                id="fb-message"
                ref={messageRef}
                value={message}
                onChange={(event) => setMessage(event.target.value)}
                maxLength={2000}
                rows={5}
                placeholder={t("feedback.placeholder")}
                aria-describedby="fb-count"
              />
              <div className="fb-count-row">
                {trimmed.length < MIN_FEEDBACK_LENGTH && (
                  <span className="fb-hint">
                    {t("feedback.minLength", { count: MIN_FEEDBACK_LENGTH })}
                  </span>
                )}
                <span id="fb-count" className="fb-count">
                  {trimmed.length} / 2000
                </span>
              </div>
            </div>

            <div className="fb-field">
              <label htmlFor="fb-email">{t("feedback.email")}</label>
              <input
                id="fb-email"
                type="email"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                placeholder={t("feedback.emailPlaceholder")}
                maxLength={200}
              />
            </div>

            <div className="fb-honeypot" aria-hidden="true">
              <label htmlFor="fb-website">{t("feedback.honeypot")}</label>
              <input
                id="fb-website"
                type="text"
                tabIndex={-1}
                autoComplete="off"
                value={website}
                onChange={(event) => setWebsite(event.target.value)}
              />
            </div>

            {displayError && (
              <p className="fb-error" role="alert">
                {displayError}
              </p>
            )}

            <button type="submit" className="fb-submit" disabled={!canSubmit}>
              {sending ? (
                <>
                  <span className="fb-spinner" aria-hidden="true" />
                  {t("feedback.sending")}
                </>
              ) : status === "error" ? (
                t("feedback.retry")
              ) : (
                t("feedback.send")
              )}
            </button>
            <p className="fb-note">{t("feedback.note")}</p>
          </form>
        )}
      </section>
    </div>
  );
}
