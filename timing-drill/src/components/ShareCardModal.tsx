import { useEffect, useMemo, useRef, useState } from "react";
import { spawnButtonRipple } from "../motion/buttonRipple";
import { EASE, gsap, prefersReducedMotion } from "../motion/gsapSetup";
import { buildShareUrl, MODE_LABELS, type ShareCardData } from "../shareCard";
import { tierClass } from "../tier";

interface ShareCardModalProps {
  open: boolean;
  data: ShareCardData;
  onClose: () => void;
}

type ShareNavigator = Navigator & {
  share?: (payload: { title?: string; text?: string; url?: string }) => Promise<void>;
};

function signed(value: number, suffix = "%"): string {
  return `${value > 0 ? "+" : ""}${value.toFixed(2)}${suffix}`;
}

function summaryOf(data: ShareCardData, shareUrl: string): string {
  const name = data.nickname.trim() || "아무개";
  const rankLine =
    data.rank !== null && data.totalPlayers !== null
      ? ` · ${data.rank}위/${data.totalPlayers.toLocaleString("ko-KR")}명(상위 ${data.percentile ?? "—"}%)`
      : data.percentile !== null
        ? ` · 상위 ${data.percentile}%`
        : "";
  return [
    `[타이밍 드릴] ${name}님의 ${data.years}년 챌린지 (${MODE_LABELS[data.mode]})`,
    `${data.tier} · ${data.isWin ? "승리" : "패배"} ${signed(data.totalReturnPct)} (S&P 500 대비 ${signed(data.alphaPct)})${rankLine}`,
    `매매 성향 ${data.disposition.tag} · 거래 ${data.tradesCount}회(승률 ${data.winRatePct}%) · MDD -${data.mddPct.toFixed(1)}%`,
    shareUrl,
  ].join("\n");
}

/** 플레이 기록이 담긴 공유 링크와 요약 텍스트를 공유·복사한다. */
export function ShareCardModal({ open, data, onClose }: ShareCardModalProps) {
  const [rendered, setRendered] = useState(open);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [linkCopied, setLinkCopied] = useState(false);
  const overlayRef = useRef<HTMLDivElement | null>(null);
  const sheetRef = useRef<HTMLElement | null>(null);
  const shareUrl = useMemo(() => buildShareUrl(data), [data]);
  const playerName = data.nickname.trim() || "아무개";

  useEffect(() => {
    if (open) setRendered(true);
  }, [open]);

  // 바텀시트 형태에 맞춰 아래→위 드로어 슬라이드와 백드롭 디졸브로 여닫는다.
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
        .fromTo(overlay, { opacity: 0 }, { opacity: 1, duration: 0.24, ease: "power2.out" }, 0)
        .fromTo(
          sheet,
          { yPercent: 100 },
          { yPercent: 0, duration: 0.36, ease: EASE.slide, clearProps: "transform" },
          0,
        );
      return () => {
        timeline.kill();
      };
    }

    const timeline = gsap.timeline({ onComplete: () => setRendered(false) });
    timeline
      .to(overlay, { opacity: 0, duration: 0.2, ease: "power2.in" }, 0)
      .to(sheet, { yPercent: 100, duration: 0.22, ease: "power2.in" }, 0);
    return () => {
      timeline.kill();
    };
  }, [open, rendered]);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setCopied(false);
    setLinkCopied(false);
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  const copyLinkOnly = async () => {
    try {
      await navigator.clipboard.writeText(shareUrl);
      setLinkCopied(true);
      setError(null);
      window.setTimeout(() => setLinkCopied(false), 2000);
    } catch {
      setError("링크를 복사하지 못했어요. 주소를 길게 눌러 복사해 주세요.");
    }
  };

  const handleShareLink = async () => {
    const nav = navigator as ShareNavigator;
    if (nav.share) {
      try {
        await nav.share({
          title: `${playerName}님의 타이밍 드릴 결과 · ${data.disposition.tag}`,
          text: `${data.years}년 챌린지 ${data.isWin ? "승리" : "패배"} ${signed(data.totalReturnPct)} (${data.tier})`,
          url: shareUrl,
        });
        return;
      } catch (err) {
        if (err instanceof Error && err.name === "AbortError") return;
        // 공유 시트를 열 수 없으면 클립보드 복사로 폴백한다.
      }
    }
    await copyLinkOnly();
  };

  const handleCopyText = async () => {
    try {
      await navigator.clipboard.writeText(summaryOf(data, shareUrl));
      setCopied(true);
      setError(null);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setError("클립보드에 복사하지 못했어요.");
    }
  };

  if (!rendered) return null;

  return (
    <div className="share-overlay" ref={overlayRef} onClick={onClose}>
      <section
        className="share-sheet"
        ref={sheetRef}
        role="dialog"
        aria-modal="true"
        aria-label="결과 공유하기"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="share-sheet-head">
          <strong>결과 공유하기</strong>
          <button type="button" className="share-close" onClick={onClose} aria-label="닫기">
            ✕
          </button>
        </div>
        <p className="share-sheet-note">
          링크를 공유하면 내 완주 기록과 매매 성향 리포트를 함께 볼 수 있어요.
        </p>

        <div className="share-summary">
          <div className="share-summary-top">
            <span className="share-summary-player">
              <strong>{playerName}</strong> · {data.years}년 챌린지 ({MODE_LABELS[data.mode]})
            </span>
            <span className={`tier-badge ${tierClass(data.tier)}`}>{data.tier}</span>
          </div>
          <div className="share-summary-main">
            <strong className={`share-summary-return ${data.isWin ? "up" : "down"}`}>
              {data.isWin ? "승리" : "패배"} {signed(data.totalReturnPct)}
            </strong>
            <span className="share-summary-alpha">S&amp;P 500 대비 {signed(data.alphaPct)}</span>
          </div>
          <div className="share-summary-meta">
            <span>{data.disposition.tag}</span>
            <span>
              거래 {data.tradesCount}회 · 승률 {data.winRatePct}%
            </span>
            <span>MDD -{data.mddPct.toFixed(1)}%</span>
          </div>
        </div>

        {error && (
          <div className="share-error-inline" role="alert">
            {error}
          </div>
        )}

        <div className="share-link">
          <span className="share-link-label">공유할 결과 링크</span>
          <div className="share-link-row">
            <input
              className="share-link-url"
              type="text"
              readOnly
              value={shareUrl}
              onFocus={(event) => event.currentTarget.select()}
              aria-label="공유할 결과 페이지 주소"
            />
            <button
              type="button"
              className="action-button secondary share-link-button"
              onPointerDown={(event) => spawnButtonRipple(event.currentTarget, event.clientX, event.clientY)}
              onClick={() => void copyLinkOnly()}
            >
              {linkCopied ? "복사했어요" : "링크 복사"}
            </button>
          </div>
          <p className="share-link-note">카톡에 붙여넣으면 성향 미리보기와 함께 내 기록이 열려요.</p>
        </div>

        <div className="share-actions">
          <button
            type="button"
            className="action-button primary"
            onPointerDown={(event) => spawnButtonRipple(event.currentTarget, event.clientX, event.clientY)}
            onClick={() => void handleShareLink()}
          >
            링크 공유하기
          </button>
          <button
            type="button"
            className="action-button secondary"
            onPointerDown={(event) => spawnButtonRipple(event.currentTarget, event.clientX, event.clientY)}
            onClick={() => void handleCopyText()}
          >
            {copied ? "복사했어요" : "요약 텍스트 복사하기"}
          </button>
        </div>
      </section>
    </div>
  );
}
