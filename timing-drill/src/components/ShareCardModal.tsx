import { useEffect, useRef, useState, type PointerEvent } from "react";
import { archetypePageUrl } from "../archetypes";
import { spawnButtonRipple } from "../motion/buttonRipple";
import { EASE, gsap, prefersReducedMotion } from "../motion/gsapSetup";
import { buildShareCard, type ShareCardData } from "../shareCard";

interface ShareCardModalProps {
  open: boolean;
  data: ShareCardData;
  onClose: () => void;
}

type ShareNavigator = Navigator & {
  canShare?: (payload: { files: File[] }) => boolean;
  share?: (payload: { files: File[]; title?: string }) => Promise<void>;
};

function summaryOf(data: ShareCardData): string {
  return [
    `타이밍 드릴 ${data.years}년 챌린지 · ${data.nickname || "아무개"}`,
    `${data.tier} ${data.isWin ? "승리" : "패배"} · 누적 ${data.totalReturnPct > 0 ? "+" : ""}${data.totalReturnPct.toFixed(2)}%`,
    `S&P 500 대비 ${data.alphaPct > 0 ? "+" : ""}${data.alphaPct.toFixed(2)}% · ${data.disposition.tag}`,
    data.disposition.message,
    data.siteUrl,
  ].join("\n");
}

/** 스마트폰에서 프리뷰 → 네이티브 공유 → 이미지 저장 → 텍스트 복사 순으로 제공한다. */
export function ShareCardModal({ open, data, onClose }: ShareCardModalProps) {
  const [rendered, setRendered] = useState(open);
  const [blob, setBlob] = useState<Blob | null>(null);
  const [url, setUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [linkCopied, setLinkCopied] = useState(false);
  const overlayRef = useRef<HTMLDivElement | null>(null);
  const sheetRef = useRef<HTMLElement | null>(null);
  const cardStageRef = useRef<HTMLDivElement | null>(null);
  const pageUrl = archetypePageUrl(data.disposition.tag);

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
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    let created: string | null = null;
    setError(null);
    setCopied(false);
    setLinkCopied(false);
    buildShareCard(data)
      .then((image) => {
        if (cancelled) return;
        created = URL.createObjectURL(image);
        setBlob(image);
        setUrl(created);
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err instanceof Error ? err.message : "카드를 만들지 못했어요.");
      });
    return () => {
      cancelled = true;
      if (created) URL.revokeObjectURL(created);
      setBlob(null);
      setUrl(null);
    };
  }, [open, data]);

  const handleCardMove = (event: PointerEvent<HTMLDivElement>) => {
    if (prefersReducedMotion()) return;
    const stage = cardStageRef.current;
    if (!stage) return;
    const rect = stage.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const nx = (event.clientX - rect.left) / rect.width - 0.5;
    const ny = (event.clientY - rect.top) / rect.height - 0.5;
    stage.style.setProperty("--rx", `${(-ny * 9).toFixed(2)}deg`);
    stage.style.setProperty("--ry", `${(nx * 9).toFixed(2)}deg`);
    stage.style.setProperty("--hx", `${((nx + 0.5) * 100).toFixed(1)}%`);
    stage.style.setProperty("--hy", `${((ny + 0.5) * 100).toFixed(1)}%`);
    stage.style.setProperty("--holo-o", "1");
  };

  const handleCardLeave = () => {
    const stage = cardStageRef.current;
    if (!stage) return;
    stage.style.setProperty("--rx", "0deg");
    stage.style.setProperty("--ry", "0deg");
    stage.style.setProperty("--holo-o", "0");
  };

  const handleNativeShare = async () => {
    if (!blob) return;
    const file = new File([blob], `timing-drill-${data.years}년.png`, { type: "image/png" });
    const nav = navigator as ShareNavigator;
    if (!nav.canShare?.({ files: [file] }) || !nav.share) {
      setError("이 브라우저에서는 바로 공유할 수 없어요. 이미지를 저장해 공유해 주세요.");
      return;
    }
    try {
      await nav.share({ files: [file], title: "타이밍 드릴 결과" });
    } catch (err) {
      // 공유 시트를 닫은 경우는 취소로 처리한다.
      if (err instanceof Error && err.name === "AbortError") return;
      setError("공유하지 못했어요. 이미지를 저장해서 공유해 주세요.");
    }
  };

  const handleSave = () => {
    if (!url) return;
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `timing-drill-${data.years}년.png`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
  };

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(summaryOf(data));
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setError("클립보드에 복사하지 못했어요.");
    }
  };

  // 카톡에서는 링크를 붙이면 고정 성향 페이지의 미리보기 이미지가 함께 나온다.
  const handleShareLink = async () => {
    const nav = navigator as Navigator & {
      share?: (payload: { title: string; text: string; url: string }) => Promise<void>;
    };
    if (nav.share) {
      try {
        await nav.share({
          title: "타이밍 드릴 내 매매 성향",
          text: `나는 ${data.disposition.tag}!`,
          url: pageUrl,
        });
        return;
      } catch (err) {
        if (err instanceof Error && err.name === "AbortError") return;
        // 공유 시트를 쓸 수 없으면 아래 클립보드 복사로 폴백한다.
      }
    }
    try {
      await navigator.clipboard.writeText(pageUrl);
      setLinkCopied(true);
      window.setTimeout(() => setLinkCopied(false), 2000);
    } catch {
      setError("링크를 복사하지 못했어요. 주소를 길게 눌러 복사해 주세요.");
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
        aria-label="결과 공유 카드"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="share-sheet-head">
          <strong>결과 카드 공유하기</strong>
          <button type="button" className="share-close" onClick={onClose} aria-label="닫기">
            ✕
          </button>
        </div>
        <p className="share-sheet-note">이미지를 바로 보내거나, 아래 성향 페이지 링크를 카톡에 붙여넣을 수 있어요.</p>

        {error ? (
          <div className="share-error" role="alert">
            {error}
          </div>
        ) : url ? (
          <div
            className="share-card-stage"
            ref={cardStageRef}
            onPointerMove={handleCardMove}
            onPointerLeave={handleCardLeave}
          >
            <img className="share-image" src={url} alt="타이밍 드릴 결과 카드" />
            <span className="share-holo-sheen" aria-hidden="true" />
          </div>
        ) : (
          <div className="share-loading">카드를 만들고 있어요…</div>
        )}

        <div className="share-link">
          <span className="share-link-label">내 매매 성향 페이지</span>
          <div className="share-link-row">
            <input
              className="share-link-url"
              type="text"
              readOnly
              value={pageUrl}
              onFocus={(event) => event.currentTarget.select()}
              aria-label="공유할 성향 페이지 주소"
            />
            <button
              type="button"
              className="action-button secondary share-link-button"
              onClick={() => void handleShareLink()}
            >
              {linkCopied ? "복사했어요" : "링크 공유"}
            </button>
          </div>
          <p className="share-link-note">카톡에 붙여넣으면 성향 미리보기가 함께 나와요.</p>
        </div>

        <div className="share-actions">
          <button
            type="button"
            className="action-button primary"
            onPointerDown={(event) => spawnButtonRipple(event.currentTarget, event.clientX, event.clientY)}
            onClick={() => void handleNativeShare()}
            disabled={!blob}
          >
            이미지 공유하기
          </button>
          <button
            type="button"
            className="action-button secondary"
            onPointerDown={(event) => spawnButtonRipple(event.currentTarget, event.clientX, event.clientY)}
            onClick={handleSave}
            disabled={!url}
          >
            이미지 저장하기
          </button>
          <button
            type="button"
            className="action-button ghost"
            onPointerDown={(event) => spawnButtonRipple(event.currentTarget, event.clientX, event.clientY)}
            onClick={() => void handleCopy()}
          >
            {copied ? "복사했어요" : "텍스트 복사하기"}
          </button>
        </div>
      </section>
    </div>
  );
}
