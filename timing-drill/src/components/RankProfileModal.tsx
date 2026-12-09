import { useEffect, useRef } from "react";
import { t, useLocale } from "../i18n";
import type { RankProfile } from "../types";
import { RankProfileCard } from "./RankProfileCard";

interface RankProfileModalProps {
  open: boolean;
  profile: RankProfile | null;
  onClose: () => void;
  /** 복구 코드 입력 모달로 이어서 이동한다. */
  onRecover: () => void;
}

/**
 * 상단바의 티어 뱃지에서 여는 랭크 상세 팝업.
 * 상세 카드가 로비 레이아웃을 밀어내지 않도록 이 팝업 안에서만 크게 보여준다.
 */
export function RankProfileModal({ open, profile, onClose, onRecover }: RankProfileModalProps) {
  useLocale();
  const closeRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const timer = window.setTimeout(() => closeRef.current?.focus(), 80);
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [open, onClose]);

  if (!open) return null;

  const registered = Boolean(profile?.registered);

  return (
    <div className="nickname-overlay" onMouseDown={onClose}>
      <section
        className="nickname-sheet rank-profile-sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby="rank-profile-title"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <header className="nickname-head">
          <div>
            <span className="nickname-eyebrow">{t("tier.eyebrow")}</span>
            <h2 id="rank-profile-title">{t("tier.modalTitle")}</h2>
            <p>
              {registered ? t("tier.modalDescRegistered") : t("tier.modalDescUnregistered")}
            </p>
          </div>
          <button
            type="button"
            ref={closeRef}
            className="nickname-close"
            onClick={onClose}
            aria-label={t("tier.modalCloseAria")}
          >
            ✕
          </button>
        </header>

        <RankProfileCard profile={profile} heading={t("tier.modalHeading")} onRecover={onRecover} />

        <button type="button" className="nickname-primary rank-profile-confirm" onClick={onClose}>
          {t("nickname.confirm")}
        </button>
      </section>
    </div>
  );
}
