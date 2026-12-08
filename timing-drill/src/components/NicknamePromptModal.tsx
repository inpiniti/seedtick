import { useEffect, useRef, useState } from "react";
import { checkNickname, recoverNickname } from "../api";
import { getClientId } from "../clientId";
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
        message: "디폴트 닉네임으로는 티어가 쌓이지 않아요. 다른 이름을 입력해 주세요.",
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
            message: res.reason,
          });
        })
        .catch((err: unknown) => {
          if (cancelled) return;
          setCheck({
            status: "error",
            message:
              err instanceof Error ? err.message : "닉네임을 확인하지 못했어요. 다시 시도해 주세요.",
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
      setLocalError("닉네임은 2자 이상 입력해 주세요.");
      return;
    }
    if (isDefaultName(trimmed)) {
      setLocalError("디폴트 닉네임은 사용할 수 없어요. 다른 이름을 입력해 주세요.");
      return;
    }
    setSubmitting(true);
    try {
      const response = await onRegister(trimmed);
      if (!response) {
        setLocalError("닉네임을 저장하지 못했어요. 잠시 뒤 다시 시도해 주세요.");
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
      setLocalError("복구할 닉네임을 2자 이상 입력해 주세요.");
      return;
    }
    if (code.trim().length < 8) {
      setLocalError("복구 코드를 입력해 주세요. 예: TD-123456-K");
      return;
    }
    setSubmitting(true);
    try {
      const clientId = await getClientId();
      const recovered = await recoverNickname(trimmed, code.trim().toUpperCase(), clientId);
      if (!recovered.ok || !recovered.profile) {
        setLocalError(recovered.message || "닉네임 또는 복구 코드가 맞지 않아요.");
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
        err instanceof Error ? err.message : "복구하지 못했어요. 잠시 뒤 다시 시도해 주세요.",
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
      setLocalError("복사하지 못했어요. 코드를 직접 적어 주세요.");
    }
  };

  const pendingLp = pendingPreview?.lp_delta ?? 0;
  const shownError = localError ?? error;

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
              {success.kind === "registered" ? "닉네임 설정 완료" : "티어 연결 완료"}
            </h2>
            <p>
              <strong>{success.nickname}</strong> 님의 티어와 전적이 이 기기에 연결됐어요.
            </p>

            {success.tierUpdate && (
              <div className="nickname-tier-summary">
                <div className="nickname-tier-row">
                  <span className={`tier-badge ${tierClass(success.tierUpdate.tier_before)}`}>
                    {success.tierUpdate.tier_before}
                  </span>
                  <span aria-hidden="true">→</span>
                  <span className={`tier-badge ${tierClass(success.tierUpdate.tier_after)}`}>
                    {success.tierUpdate.tier_after}
                  </span>
                  <strong className={success.tierUpdate.lp_delta >= 0 ? "up" : "down"}>
                    {signedLp(success.tierUpdate.lp_delta)}
                  </strong>
                </div>
                <small>
                  {success.tierUpdate.grade} · 누적 {success.tierUpdate.rating_after} LP
                  {success.tierUpdate.promoted ? " · 승급!" : ""}
                </small>
              </div>
            )}

            {!success.tierUpdate && success.profile && (
              <div className="nickname-tier-summary">
                <div className="nickname-tier-row">
                  <span className={`tier-badge ${tierClass(success.profile.tier)}`}>
                    {success.profile.tier}
                  </span>
                  <strong>{success.profile.rating} LP</strong>
                </div>
                <small>
                  {success.profile.tier_rank !== null
                    ? `${success.profile.total_players.toLocaleString("ko-KR")}명 중 ${success.profile.tier_rank}위`
                    : "첫 랭크"}
                </small>
              </div>
            )}

            {success.recoveryCode && (
              <div className="nickname-recovery-code">
                <span>복구 코드 · 새 기기에서 필요해요</span>
                <strong translate="no">{success.recoveryCode}</strong>
                <button type="button" className="nickname-copy" onClick={() => void copyCode()}>
                  {copied ? "복사됨" : "복사하기"}
                </button>
              </div>
            )}

            {shownError && (
              <p className="nickname-error" role="alert">
                {shownError}
              </p>
            )}

            <button type="button" className="nickname-primary" onClick={onClose}>
              확인
            </button>
          </div>
        ) : (
          <>
            <header className="nickname-head">
              <div>
                <span className="nickname-eyebrow">누적 티어</span>
                <h2 id="nickname-title">
                  {activeTab === "register"
                    ? pendingPreview
                      ? "닉네임을 등록할까요?"
                      : "닉네임 변경"
                    : "기존 닉네임 복구"}
                </h2>
                <p>
                  {activeTab === "register"
                    ? pendingPreview
                      ? "닉네임을 정하면 이번 판부터 티어와 전적이 닉네임을 따라다녀요."
                      : "새 닉네임으로 바꾸면 이 기기의 티어와 전적도 함께 이동해요."
                    : "새 기기에서 복구 코드로 누적 티어를 이어갈 수 있어요."}
                </p>
              </div>
              <button
                type="button"
                className="nickname-close"
                onClick={onClose}
                aria-label="닉네임 등록 닫기"
                disabled={submitting}
              >
                ✕
              </button>
            </header>

            {canRegister && (
              <div className="nickname-tabs" role="tablist" aria-label="닉네임 설정 방식">
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === "register"}
                  className={activeTab === "register" ? "active" : ""}
                  onClick={() => switchTab("register")}
                >
                  새 닉네임
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === "recover"}
                  className={activeTab === "recover" ? "active" : ""}
                  onClick={() => switchTab("recover")}
                >
                  복구 코드
                </button>
              </div>
            )}

            {activeTab === "register" ? (
              <>
                {pendingPreview && (
                  <div className="nickname-preview">
                    <div className="nickname-preview-top">
                      <span className="nickname-preview-grade">{pendingPreview.grade}</span>
                      <strong className={pendingLp >= 0 ? "up" : "down"}>{signedLp(pendingLp)}</strong>
                    </div>
                    <div className="nickname-preview-tiers">
                      <span className={`tier-badge ${tierClass(pendingPreview.tier_before)}`}>
                        {pendingPreview.tier_before}
                      </span>
                      <span aria-hidden="true">→</span>
                      <span className={`tier-badge ${tierClass(pendingPreview.tier_after)}`}>
                        {pendingPreview.tier_after}
                      </span>
                    </div>
                    <p>{pendingPreview.message}</p>
                  </div>
                )}

                <label className="nickname-field" htmlFor="nickname-input">
                  <span>닉네임</span>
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
                    placeholder="2~12자, 예: 차트장인"
                    autoComplete="nickname"
                    aria-describedby="nickname-check"
                  />
                  <small
                    id="nickname-check"
                    className={`nickname-check ${check.status}`}
                    aria-live="polite"
                  >
                    {check.status === "checking"
                      ? "사용 가능한지 확인하고 있어요…"
                      : check.message ??
                        (nameLength > 0 && nameLength < 2 ? "2자 이상 입력해 주세요." : " ")}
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
                    나중에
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
                    {submitting ? "등록 중…" : "닉네임 등록"}
                  </button>
                </div>
                <p className="nickname-note">
                  {pendingPreview ? (
                    <>
                      나중에를 누르면 이번 판은 <strong>아무개</strong>로 남고 티어에 반영되지 않아요.
                    </>
                  ) : (
                    "변경한 닉네임은 이번 완주 기록과 누적 티어에 함께 반영돼요."
                  )}
                </p>
              </>
            ) : (
              <>
                <label className="nickname-field" htmlFor="nickname-recover-name">
                  <span>닉네임</span>
                  <input
                    id="nickname-recover-name"
                    ref={nameRef}
                    type="text"
                    value={name}
                    onChange={(event) => setName(event.target.value)}
                    maxLength={12}
                    placeholder="복구할 닉네임"
                    autoComplete="nickname"
                  />
                </label>

                <label className="nickname-field" htmlFor="nickname-recover-code">
                  <span>복구 코드</span>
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
                  <small className="nickname-check">
                    닉네임을 처음 등록할 때 한 번만 보여주는 코드예요.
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
                    취소
                  </button>
                  <button
                    type="button"
                    className="nickname-primary"
                    onClick={() => void handleRecover()}
                    disabled={submitting || nameLength < 2 || code.trim().length < 8}
                  >
                    {submitting ? "확인 중…" : "티어 연결"}
                  </button>
                </div>
                <p className="nickname-note">
                  복구 코드를 잃어버렸다면 이 기기에서는 새 닉네임으로 다시 시작해야 해요.
                </p>
              </>
            )}
          </>
        )}
      </section>
    </div>
  );
}
