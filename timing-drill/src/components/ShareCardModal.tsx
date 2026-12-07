import { useEffect, useMemo, useRef, useState } from "react";
import { spawnButtonRipple } from "../motion/buttonRipple";
import { EASE, gsap, prefersReducedMotion } from "../motion/gsapSetup";
import { buildShareUrl, MODE_LABELS, type ShareCardData } from "../shareCard";
import { tierClass } from "../tier";
import type { ThemePalette } from "../theme";
import { useMediaQuery } from "../useMediaQuery";
import { Sparkline } from "./Sparkline";
import { useTheme } from "./ThemeProvider";

interface ShareCardModalProps {
  open: boolean;
  data: ShareCardData;
  onClose: () => void;
}

type ShareNavigator = Navigator & {
  share?: (payload: { title?: string; text?: string; url?: string }) => Promise<void>;
  canShare?: (payload: { files?: File[] }) => boolean;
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

/** 데스크탑에서 공유 시트가 없을 때 쓰는 로컬 PNG 저장. */
function saveShareImage(data: ShareCardData, playerName: string, palette: ThemePalette): void {
  const canvas = document.createElement("canvas");
  canvas.width = 1200;
  canvas.height = 630;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  const colors = palette.canvas;
  const background = ctx.createLinearGradient(0, 0, 1200, 630);
  background.addColorStop(0, colors.bg0);
  background.addColorStop(1, colors.bg1);
  ctx.fillStyle = background;
  ctx.fillRect(0, 0, 1200, 630);
  ctx.fillStyle = colors.primary;
  ctx.fillRect(0, 0, 1200, 8);

  ctx.fillStyle = colors.muted;
  ctx.font = "600 24px Pretendard, sans-serif";
  ctx.fillText("타이밍 드릴", 72, 86);
  ctx.fillStyle = colors.sub;
  ctx.font = "500 20px Pretendard, sans-serif";
  ctx.fillText(`${data.years}년 챌린지 · ${MODE_LABELS[data.mode]}`, 72, 120);

  ctx.fillStyle = colors.text;
  ctx.font = "800 52px Pretendard, sans-serif";
  ctx.fillText(playerName, 72, 204);

  ctx.fillStyle = data.isWin ? colors.up : colors.down;
  ctx.font = "800 76px Pretendard, sans-serif";
  ctx.fillText(`${data.isWin ? "승리" : "패배"} ${signed(data.totalReturnPct)}`, 72, 300);

  ctx.fillStyle = colors.sub;
  ctx.font = "600 24px Pretendard, sans-serif";
  ctx.fillText(`${data.tier} · S&P 500 대비 ${signed(data.alphaPct)}`, 72, 344);

  const curve = data.equityCurve.map((point) => point.returnPct).filter(Number.isFinite);
  if (curve.length >= 2) {
    const min = Math.min(...curve);
    const max = Math.max(...curve);
    const span = max - min || 1;
    ctx.strokeStyle = data.isWin ? colors.up : colors.down;
    ctx.lineWidth = 4;
    ctx.lineJoin = "round";
    ctx.beginPath();
    curve.forEach((value, index) => {
      const x = 72 + (index / (curve.length - 1)) * 1056;
      const y = 500 - ((value - min) / span) * 120;
      if (index === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.stroke();
  }

  ctx.fillStyle = colors.muted;
  ctx.font = "500 20px Pretendard, sans-serif";
  ctx.fillText(
    `매매 성향 ${data.disposition.tag} · 거래 ${data.tradesCount}회(승률 ${data.winRatePct}%) · MDD -${data.mddPct.toFixed(1)}%`,
    72,
    578,
  );

  canvas.toBlob((blob) => {
    if (!blob) return;
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `timing-drill-${data.years}year-${playerName}.png`;
    anchor.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }, "image/png");
}

/** 플레이 기록이 담긴 공유 링크와 요약 텍스트를 공유·복사한다. */
export function ShareCardModal({ open, data, onClose }: ShareCardModalProps) {
  const { palette } = useTheme();
  const [rendered, setRendered] = useState(open);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [linkCopied, setLinkCopied] = useState(false);
  const [imageSaved, setImageSaved] = useState(false);
  const overlayRef = useRef<HTMLDivElement | null>(null);
  const sheetRef = useRef<HTMLElement | null>(null);
  const isDesktop = useMediaQuery("(min-width: 1024px)");
  const shareUrl = useMemo(() => buildShareUrl(data), [data]);
  const playerName = data.nickname.trim() || "아무개";
  const supportsShare =
    typeof navigator !== "undefined" &&
    typeof (navigator as ShareNavigator).canShare === "function";

  useEffect(() => {
    if (open) setRendered(true);
  }, [open]);

  // 모바일은 아래→위 드로어, 데스크탑은 중앙 팝인으로 여닫는다.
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
        .fromTo(overlay, { opacity: 0 }, { opacity: 1, duration: 0.24, ease: "power2.out" }, 0);
      if (isDesktop) {
        timeline.fromTo(
          sheet,
          { yPercent: 0, scale: 0.92, opacity: 0 },
          { scale: 1, opacity: 1, duration: 0.32, ease: EASE.slide, clearProps: "transform,opacity" },
          0,
        );
      } else {
        timeline.fromTo(
          sheet,
          { yPercent: 100 },
          { yPercent: 0, duration: 0.36, ease: EASE.slide, clearProps: "transform" },
          0,
        );
      }
      return () => {
        timeline.kill();
      };
    }

    const timeline = gsap.timeline({ onComplete: () => setRendered(false) });
    timeline.to(overlay, { opacity: 0, duration: 0.2, ease: "power2.in" }, 0);
    if (isDesktop) {
      timeline.to(sheet, { scale: 0.96, opacity: 0, duration: 0.2, ease: "power2.in" }, 0);
    } else {
      timeline.to(sheet, { yPercent: 100, duration: 0.22, ease: "power2.in" }, 0);
    }
    return () => {
      timeline.kill();
    };
  }, [open, rendered, isDesktop]);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setCopied(false);
    setLinkCopied(false);
    setImageSaved(false);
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
        // iOS 공유 시트 → 카카오톡에서 title/text가 별도 말풍선으로 갈라지거나
        // 링크 미리보기가 억제되는 문제가 있어 순수 URL만 전달한다.
        await nav.share({ url: shareUrl });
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

  const handleSaveImage = () => {
    saveShareImage(data, playerName, palette);
    setImageSaved(true);
    setError(null);
    window.setTimeout(() => setImageSaved(false), 2000);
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

        <div className="share-preview" aria-label="공유 카드 미리보기">
          <div className="share-preview-card">
            <div className="share-preview-top">
              <span>타이밍 드릴 · {data.years}년</span>
              <span className={`tier-badge ${tierClass(data.tier)}`}>{data.tier}</span>
            </div>
            <strong className="share-preview-name">{playerName}</strong>
            <strong className={`share-preview-return ${data.isWin ? "up" : "down"}`}>
              {data.isWin ? "승리" : "패배"} {signed(data.totalReturnPct)}
            </strong>
            <Sparkline
              values={data.equityCurve.map((point) => point.returnPct)}
              width={320}
              height={72}
              color={data.isWin ? "var(--up)" : "var(--down)"}
              ariaLabel="누적 수익률 곡선"
            />
            <div className="share-preview-foot">
              <span>{data.disposition.tag}</span>
              <span>거래 {data.tradesCount}회 · 승률 {data.winRatePct}%</span>
            </div>
          </div>
          <p className="share-preview-hint">카톡에 붙여넣으면 성향 미리보기와 함께 내 기록이 열려요.</p>
        </div>

        <div className="share-controls">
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
            <p className="share-link-note">카톡으로 보내면 결과 미리보기와 함께 내 기록이 열려요.</p>
          </div>

          <div className="share-actions">
            {isDesktop && !supportsShare ? (
              <button
                type="button"
                className="action-button primary"
                onPointerDown={(event) => spawnButtonRipple(event.currentTarget, event.clientX, event.clientY)}
                onClick={handleSaveImage}
              >
                {imageSaved ? "저장했어요" : "이미지 저장하기"}
              </button>
            ) : (
              <button
                type="button"
                className="action-button primary"
                onPointerDown={(event) => spawnButtonRipple(event.currentTarget, event.clientX, event.clientY)}
                onClick={() => void handleShareLink()}
              >
                링크 공유하기
              </button>
            )}
            <button
              type="button"
              className="action-button secondary"
              onPointerDown={(event) => spawnButtonRipple(event.currentTarget, event.clientX, event.clientY)}
              onClick={() => void handleCopyText()}
            >
              {copied ? "복사했어요" : "요약 텍스트 복사하기"}
            </button>
            {isDesktop && !supportsShare && (
              <button
                type="button"
                className="action-button ghost"
                onClick={() => void handleShareLink()}
              >
                링크 공유하기
              </button>
            )}
          </div>
        </div>
      </section>
    </div>
  );
}
