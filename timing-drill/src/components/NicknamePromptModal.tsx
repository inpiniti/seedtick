import { useEffect, useRef, useState } from "react";
import { checkNickname, recoverNickname } from "../api";
import { getClientId } from "../clientId";
import {
  displayNickname,
  formatInteger,
  localizeError,
  matchGradeLabel,
  t,
  tierLabel,
  tierPreviewMessage,
  useLocale,
} from "../i18n";
import { isDefaultNickname, tierClass } from "../tier";
import type {
  RankProfile,
  RecordResponse,
  TierPreview,
  TierUpdate,
} from "../types";

interface NicknamePromptModalProps {
  open: boolean;
  /** 결과 화면에서 열면 register, 로비·통계에서 복구만 할 때는 recover. */
  mode: "register" | "recover";
  pendingPreview: TierPreview | null;
  busy: boolean;
  error: string | null;
  onClose: () => void;
  /** 닉네임 등록. 실패하면 null을 돌려준다. */
  onRegister: (name: string) => Promise<RecordResponse | null>;
  /** 등록·복구 뒤 내 랭크를 다시 불러온다. */
  onProfileChanged: () => void | Promise<void>;
}

type View = "form" | "success";

type SuccessState = {
  kind: "registered" | "recovered";
  nickname: string;
  recoveryCode: string | null;
  tierUpdate: TierUpdate | null;
  profile: RankProfile | null;
};

type CheckState = {
  status: "idle" | "checking" | "available" | "unavailable" | "error";
  message: string | null;
};

const IDLE_CHECK: CheckState = { status: "idle", message: null };

function signedLp(value: number): string {
  return `${value > 0 ? "+" : ""}${value} LP`;
}

function isDefaultName(name: string): boolean {
  return isDefaultNickname(name);
}

/**
 * 디폴트 닉네임으로 완주했을 때 티어를 이어갈 닉네임을 묻는 모달.
 * 취소하면 아무개로 남고 이번 판은 티어에 반영되지 않는다.
 */
export function NicknamePromptModal({
  open,
  mode,
  pendingPreview,
  busy,
  error,
  onClose,
  onRegister,
  onProfileChanged,
}: NicknamePromptModalProps) {
  useLocale();
  const [view, setView] = useState<View>("form");
  const [tab, setTab] = useState<"register" | "recover">(mode);
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const [check, setCheck] = useState<CheckState>(IDLE_CHECK);
  const [localError, setLocalError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [copied, setCopied] = useState(false);
  const [success, setSuccess] = useState<SuccessState | null>(null);
  const nameRef = useRef<HTMLInputElement | null>(null);
  const codeRef = useRef<HTMLInputElement | null>(null);

  const trimmed = name.trim();
  const nameLength = [...trimmed].length;
  const canRegister = mode === "register";
  const activeTab = canRegister ? tab : "recover";

  useEffect(() => {
    if (!open) return;
    setView("form");
    setTab(mode === "recover" || !canRegister ? "recover" : "register");
    setName("");
    setCode("");
    setCheck(IDLE_CHECK);
    setLocalError(null);
    setSubmitting(false);
    setCopied(false);
    setSuccess(null);
    const timer = window.setTimeout(() => nameRef.current?.focus(), 120);
    return () => window.clearTimeout(timer);
    // 모달을 열 때마다 새 입력으로 시작한다.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !submitting) onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose, submitting]);

  // 입력이 멈추면 서버에 닉네임 사용 가능 여부를 확인한다.
  useEffect(() => {
    if (!open || view !== "form" || activeTab !== "register") return;
    if (nameLength < 2) {
      setCheck(IDLE_CHECK);
      return;
    }
    if (isDefaultName(trimmed)) {
      setCheck({
        status: "unavailable",
        message: t("nickname.defaultUnavailable"),
      });
      return;
    }

    let cancelled = false;
    setCheck({ status: "checking", message: null });
    const timer = window.setTimeout(() => {
      void getClientId()
        .then((clientId) => checkNickname(trimmed, clientId))
        .then((res) => {
          if (cancelled) return;
          setCheck({
            status: res.available ? "available" : "unavailable",
            message: localizeError(res.reason),
          });
        })
        .catch((err: unknown) => {
          if (cancelled) return;
          setCheck({
            status: "error",
            message:
              localizeError(err instanceof Error ? err.message : null) ?? t("nickname.checkError"),
          });
        });
    }, 380);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [open, view, activeTab, trimmed, nameLength]);

  if (!open) return null;

  const switchTab = (next: "register" | "recover") => {
    setTab(next);
    setLocalError(null);
    setCheck(IDLE_CHECK);
    window.setTimeout(() => {
      if (next === "recover") codeRef.current?.focus();
      else nameRef.current?.focus();
    }, 0);
  };

  const handleRegister = async () => {
    if (submitting || busy) return;
    setLocalError(null);
    if (nameLength < 2) {
      setLocalError(t("nickname.tooShort"));
      return;
    }
    if (isDefaultName(trimmed)) {
      setLocalError(t("nickname.defaultNotAllowed"));
      return;
    }
    setSubmitting(true);
    try {
      const response = await onRegister(trimmed);
      if (!response) {
        setLocalError(t("nickname.saveError"));
        return;
      }
      setSuccess({
        kind: "registered",
        nickname: response.record.nickname,
        recoveryCode: response.recovery_code ?? null,
        // 이미 티어가 반영된 판에서 이름만 바꾼 경우 지난 변동을 다시 보여주지 않는다.
        tierUpdate: pendingPreview ? (response.tier_update ?? null) : null,
        profile: null,
      });
      setView("success");
      void onProfileChanged();
    } finally {
      setSubmitting(false);
    }
  };

  const handleRecover = async () => {
    if (submitting || busy) return;
    setLocalError(null);
    if (nameLength < 2) {
      setLocalError(t("nickname.recoverNameShort"));
      return;
    }
    if (code.trim().length < 8) {
      setLocalError(t("nickname.recoverCodeRequired"));
      return;
    }
    setSubmitting(true);
    try {
      const clientId = await getClientId();
      const recovered = await recoverNickname(trimmed, code.trim().toUpperCase(), clientId);
      if (!recovered.ok || !recovered.profile) {
        setLocalError(localizeError(recovered.message) ?? t("nickname.recoverMismatch"));
        return;
      }

      // 결과 화면에서 복구했다면 이번 판의 보류된 티어도 같은 닉네임으로 반영한다.
      let applied: RecordResponse | null = null;
      if (pendingPreview) {
        applied = await onRegister(recovered.profile.nickname ?? trimmed);
      }
      setSuccess({
        kind: "recovered",
        nickname: recovered.profile.nickname ?? trimmed,
        recoveryCode: null,
        tierUpdate: applied?.tier_update ?? null,
        profile: recovered.profile,
      });
      setView("success");
      await onProfileChanged();
    } catch (err) {
      setLocalError(
        localizeError(err instanceof Error ? err.message : null) ?? t("nickname.recoverError"),
      );
    } finally {
      setSubmitting(false);
    }
  };

  const copyCode = async () => {
    if (!success?.recoveryCode) return;
    try {
      await navigator.clipboard.writeText(success.recoveryCode);
      setCopied(true);
    } catch {
      setLocalError(t("nickname.copyError"));
    }
  };

  const pendingLp = pendingPreview?.lp_delta ?? 0;
  const shownError = localizeError(localError ?? error);

  return (
    <div
      className="nickname-overlay"
      onMouseDown={() => {
        if (!submitting) onClose();
      }}
    >
      <section
        className="nickname-sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby="nickname-title"
        onMouseDown={(event) => event.stopPropagation()}
      >
        {view === "success" && success ? (
          <div className="nickname-success">
            <span className="nickname-success-icon" aria-hidden="true">
              ✓
            </span>
            <h2 id="nickname-title">
              {success.kind === "registered"
                ? t("nickname.registeredTitle")
                : t("nickname.recoveredTitle")}
            </h2>
            <p>{t("nickname.successBody", { name: displayNickname(success.nickname) })}</p>

            {success.tierUpdate && (
              <div className="nickname-tier-summary">
                <div className="nickname-tier-row">
                  <span className={`tier-badge ${tierClass(success.tierUpdate.tier_before)}`}>
                    {tierLabel(success.tierUpdate.tier_before)}
                  </span>
                  <span aria-hidden="true">→</span>
                  <span className={`tier-badge ${tierClass(success.tierUpdate.tier_after)}`}>
                    {tierLabel(success.tierUpdate.tier_after)}
                  </span>
                  <strong className={success.tierUpdate.lp_delta >= 0 ? "up" : "down"}>
                    {signedLp(success.tierUpdate.lp_delta)}
                  </strong>
                </div>
                <small>
                  {t("nickname.tierSummary", {
                    grade: matchGradeLabel(success.tierUpdate.grade),
                    rating: formatInteger(success.tierUpdate.rating_after),
                  })}
                  {success.tierUpdate.promoted ? t("nickname.promotedSuffix") : ""}
                </small>
              </div>
            )}

            {!success.tierUpdate && success.profile && (
              <div className="nickname-tier-summary">
                <div className="nickname-tier-row">
                  <span className={`tier-badge ${tierClass(success.profile.tier)}`}>
                    {tierLabel(success.profile.tier)}
                  </span>
                  <strong>{t("lb.lp", { value: formatInteger(success.profile.rating) })}</strong>
                </div>
                <small>
                  {success.profile.tier_rank !== null
                    ? t("nickname.profileRank", {
                        rank: formatInteger(success.profile.tier_rank),
                        total: formatInteger(success.profile.total_players),
                      })
                    : t("nickname.firstRank")}
                </small>
              </div>
            )}

            {success.recoveryCode && (
              <div className="nickname-recovery-code">
                <span>{t("nickname.recoveryCodeLabel")}</span>
                <strong translate="no">{success.recoveryCode}</strong>
                <button type="button" className="nickname-copy" onClick={() => void copyCode()}>
                  {copied ? t("nickname.copied") : t("nickname.copy")}
                </button>
              </div>
            )}

            {shownError && (
              <p className="nickname-error" role="alert">
                {shownError}
              </p>
            )}

            <button type="button" className="nickname-primary" onClick={onClose}>
              {t("nickname.confirm")}
            </button>
          </div>
        ) : (
          <>
            <header className="nickname-head">
              <div>
                <span className="nickname-eyebrow">{t("tier.eyebrow")}</span>
                <h2 id="nickname-title">
                  {activeTab === "register"
                    ? pendingPreview
                      ? t("nickname.registerTitle")
                      : t("nickname.changeTitle")
                    : t("nickname.recoverTitle")}
                </h2>
                <p>
                  {activeTab === "register"
                    ? pendingPreview
                      ? t("nickname.registerDesc")
                      : t("nickname.changeDesc")
                    : t("nickname.recoverDesc")}
                </p>
              </div>
              <button
                type="button"
                className="nickname-close"
                onClick={onClose}
                aria-label={t("nickname.closeAria")}
                disabled={submitting}
              >
                ✕
              </button>
            </header>

            {canRegister && (
              <div className="nickname-tabs" role="tablist" aria-label={t("nickname.tabsAria")}>
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === "register"}
                  className={activeTab === "register" ? "active" : ""}
                  onClick={() => switchTab("register")}
                >
                  {t("nickname.newTab")}
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === "recover"}
                  className={activeTab === "recover" ? "active" : ""}
                  onClick={() => switchTab("recover")}
                >
                  {t("nickname.recoverTab")}
                </button>
              </div>
            )}

            {activeTab === "register" ? (
              <>
                {pendingPreview && (
                  <div className="nickname-preview">
                    <div className="nickname-preview-top">
                      <span className="nickname-preview-grade">
                        {matchGradeLabel(pendingPreview.grade)}
                      </span>
                      <strong className={pendingLp >= 0 ? "up" : "down"}>{signedLp(pendingLp)}</strong>
                    </div>
                    <div className="nickname-preview-tiers">
                      <span className={`tier-badge ${tierClass(pendingPreview.tier_before)}`}>
                        {tierLabel(pendingPreview.tier_before)}
                      </span>
                      <span aria-hidden="true">→</span>
                      <span className={`tier-badge ${tierClass(pendingPreview.tier_after)}`}>
                        {tierLabel(pendingPreview.tier_after)}
                      </span>
                    </div>
                    <p>{tierPreviewMessage(pendingPreview.message, pendingLp)}</p>
                  </div>
                )}

                <label className="nickname-field" htmlFor="nickname-input">
                  <span>{t("nickname.nameLabel")}</span>
                  <input
                    id="nickname-input"
                    ref={nameRef}
                    type="text"
                    value={name}
                    onChange={(event) => setName(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") void handleRegister();
                    }}
                    maxLength={12}
                    placeholder={t("nickname.namePlaceholder")}
                    autoComplete="nickname"
                    aria-describedby="nickname-check"
                  />
                  <small
                    id="nickname-check"
                    className={`nickname-check ${check.status}`}
                    aria-live="polite"
                  >
                    {check.status === "checking"
                      ? t("nickname.checking")
                      : check.message ??
                        (nameLength > 0 && nameLength < 2 ? t("nickname.tooShort") : " ")}
                  </small>
                </label>

                {shownError && (
                  <p className="nickname-error" role="alert">
                    {shownError}
                  </p>
                )}

                <div className="nickname-actions">
                  <button
                    type="button"
                    className="nickname-secondary"
                    onClick={onClose}
                    disabled={submitting}
                  >
                    {t("nickname.later")}
                  </button>
                  <button
                    type="button"
                    className="nickname-primary"
                    onClick={() => void handleRegister()}
                    disabled={
                      submitting ||
                      busy ||
                      nameLength < 2 ||
                      isDefaultName(trimmed) ||
                      check.status === "checking" ||
                      check.status === "unavailable"
                    }
                  >
                    {submitting ? t("nickname.registering") : t("nickname.register")}
                  </button>
                </div>
                <p className="nickname-note">
                  {pendingPreview ? t("nickname.laterNote") : t("nickname.changeNote")}
                </p>
              </>
            ) : (
              <>
                <label className="nickname-field" htmlFor="nickname-recover-name">
                  <span>{t("nickname.nameLabel")}</span>
                  <input
                    id="nickname-recover-name"
                    ref={nameRef}
                    type="text"
                    value={name}
                    onChange={(event) => setName(event.target.value)}
                    maxLength={12}
                    placeholder={t("nickname.recoverNamePlaceholder")}
                    autoComplete="nickname"
                  />
                </label>

                <label className="nickname-field" htmlFor="nickname-recover-code">
                  <span>{t("nickname.recoveryCodeField")}</span>
                  <input
                    id="nickname-recover-code"
                    ref={codeRef}
                    type="text"
                    value={code}
                    onChange={(event) => setCode(event.target.value.toUpperCase())}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") void handleRecover();
                    }}
                    maxLength={16}
                    placeholder="TD-123456-K"
                    autoComplete="one-time-code"
                    spellCheck={false}
                    translate="no"
                  />
                  <small className="nickname-check">{t("nickname.codeHint")}</small>
                </label>

                {shownError && (
                  <p className="nickname-error" role="alert">
                    {shownError}
                  </p>
                )}

                <div className="nickname-actions">
                  <button
                    type="button"
                    className="nickname-secondary"
                    onClick={onClose}
                    disabled={submitting}
                  >
                    {t("nickname.cancel")}
                  </button>
                  <button
                    type="button"
                    className="nickname-primary"
                    onClick={() => void handleRecover()}
                    disabled={submitting || nameLength < 2 || code.trim().length < 8}
                  >
                    {submitting ? t("nickname.recovering") : t("nickname.recoverCta")}
                  </button>
                </div>
                <p className="nickname-note">{t("nickname.recoverNote")}</p>
              </>
            )}
          </>
        )}
      </section>
    </div>
  );
}
