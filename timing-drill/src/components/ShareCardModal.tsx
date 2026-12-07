import { useEffect, useState } from "react";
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
  const [blob, setBlob] = useState<Blob | null>(null);
  const [url, setUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    let created: string | null = null;
    setError(null);
    setCopied(false);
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

  if (!open) return null;

  return (
    <div className="share-overlay" onClick={onClose}>
      <section
        className="share-sheet"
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
        <p className="share-sheet-note">카톡·인스타에 바로 보낼 수 있어요. 이미지를 길게 눌러 저장할 수도 있어요.</p>

        {error ? (
          <div className="share-error" role="alert">
            {error}
          </div>
        ) : url ? (
          <img className="share-image" src={url} alt="타이밍 드릴 결과 카드" />
        ) : (
          <div className="share-loading">카드를 만들고 있어요…</div>
        )}

        <div className="share-actions">
          <button
            type="button"
            className="action-button primary"
            onClick={() => void handleNativeShare()}
            disabled={!blob}
          >
            공유하기
          </button>
          <button
            type="button"
            className="action-button secondary"
            onClick={handleSave}
            disabled={!url}
          >
            이미지 저장하기
          </button>
          <button type="button" className="action-button ghost" onClick={() => void handleCopy()}>
            {copied ? "복사했어요" : "텍스트 복사하기"}
          </button>
        </div>
      </section>
    </div>
  );
}
