import { useEffect, useMemo, useRef, useState } from "react";
import {
  displayNickname,
  dispositionTagLabel,
  formatInteger,
  formatSignedPct,
  formatYears,
  t,
  tierLabel,
  timingModeLabel,
  useLocale,
} from "../i18n";
import { spawnButtonRipple } from "../motion/buttonRipple";
import { EASE, gsap, prefersReducedMotion } from "../motion/gsapSetup";
import { buildShareUrl, type ShareCardData } from "../shareCard";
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

function signed(value: number): string {
  return formatSignedPct(value);
}

function summaryOf(data: ShareCardData, shareUrl: string): string {
  const name = displayNickname(data.nickname.trim() || "아무개");
  const rankLine =
    data.rank !== null && data.totalPlayers !== null
      ? t("share.summaryRank", {
          rank: formatInteger(data.rank),
          total: formatInteger(data.totalPlayers),
          pct: data.percentile ?? "—",
        })
      : data.percentile !== null
        ? t("share.summaryTop", { pct: data.percentile })
        : "";
  return [
    t("share.summaryTitle", {
      name,
      years: formatYears(data.years),
      mode: timingModeLabel(data.mode),
    }),
    t("share.summaryLine", {
      tier: tierLabel(data.tier),
      result: data.isWin ? t("result.win") : t("result.loss"),
      ret: signed(data.totalReturnPct),
      alpha: signed(data.alphaPct),
      rank: rankLine,
    }),
    t("share.summaryStyle", {
      tag: dispositionTagLabel(data.disposition.tag),
      trades: formatInteger(data.tradesCount),
      pct: data.winRatePct,
      mdd: data.mddPct.toFixed(1),
    }),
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
  ctx.fillText(t("share.imageBrand"), 72, 86);
  ctx.fillStyle = colors.sub;
  ctx.font = "500 20px Pretendard, sans-serif";
  ctx.fillText(
    t("share.imageSub", {
      years: formatYears(data.years),
      mode: timingModeLabel(data.mode),
    }),
    72,
    120,
  );

  ctx.fillStyle = colors.text;
  ctx.font = "800 52px Pretendard, sans-serif";
  ctx.fillText(playerName, 72, 204);

  ctx.fillStyle = data.isWin ? colors.up : colors.down;
  ctx.font = "800 76px Pretendard, sans-serif";
  ctx.fillText(
    t("share.imageResult", {
      result: data.isWin ? t("result.win") : t("result.loss"),
      ret: signed(data.totalReturnPct),
    }),
    72,
    300,
  );

  ctx.fillStyle = colors.sub;
  ctx.font = "600 24px Pretendard, sans-serif";
  ctx.fillText(
    t("share.imageMeta", {
      tier: tierLabel(data.tier),
      alpha: signed(data.alphaPct),
    }),
    72,
    344,
  );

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
    t("share.imageFoot", {
      tag: dispositionTagLabel(data.disposition.tag),
      trades: formatInteger(data.tradesCount),
      pct: data.winRatePct,
      mdd: data.mddPct.toFixed(1),
    }),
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
  useLocale();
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
  const playerName = displayNickname(data.nickname.trim() || "아무개");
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
      setError(t("share.copyLinkError"));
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
      setError(t("share.copyTextError"));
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
        aria-label={t("share.aria")}
        onClick={(event) => event.stopPropagation()}
      >
        <div className="share-sheet-head">
          <strong>{t("share.title")}</strong>
          <button type="button" className="share-close" onClick={onClose} aria-label={t("feedback.close")}>
            ✕
          </button>
        </div>
        <p className="share-sheet-note">{t("share.note")}</p>

        <div className="share-preview" aria-label={t("share.previewAria")}>
          <div className="share-preview-card">
            <div className="share-preview-top">
              <span>{t("share.previewTop", { years: formatYears(data.years) })}</span>
              <span className={`tier-badge ${tierClass(data.tier)}`}>{tierLabel(data.tier)}</span>
            </div>
            <strong className="share-preview-name">{playerName}</strong>
            <strong className={`share-preview-return ${data.isWin ? "up" : "down"}`}>
              {data.isWin ? t("result.win") : t("result.loss")} {signed(data.totalReturnPct)}
            </strong>
            <Sparkline
              values={data.equityCurve.map((point) => point.returnPct)}
              width={320}
              height={72}
              color={data.isWin ? "var(--up)" : "var(--down)"}
              ariaLabel={t("finish.equityAria")}
            />
            <div className="share-preview-foot">
              <span>{dispositionTagLabel(data.disposition.tag)}</span>
              <span>
                {t("share.summaryTrades", {
                  trades: formatInteger(data.tradesCount),
                  pct: data.winRatePct,
                })}
              </span>
            </div>
          </div>
          <p className="share-preview-hint">{t("share.previewHint")}</p>
        </div>

        <div className="share-controls">
          <div className="share-summary">
            <div className="share-summary-top">
              <span className="share-summary-player">
                {t("share.summaryPlayer", {
                  name: playerName,
                  years: formatYears(data.years),
                  mode: timingModeLabel(data.mode),
                })}
              </span>
              <span className={`tier-badge ${tierClass(data.tier)}`}>{tierLabel(data.tier)}</span>
            </div>
            <div className="share-summary-main">
              <strong className={`share-summary-return ${data.isWin ? "up" : "down"}`}>
                {data.isWin ? t("result.win") : t("result.loss")} {signed(data.totalReturnPct)}
              </strong>
              <span className="share-summary-alpha">
                {t("share.summaryAlpha", { pct: signed(data.alphaPct) })}
              </span>
            </div>
            <div className="share-summary-meta">
              <span>{dispositionTagLabel(data.disposition.tag)}</span>
              <span>
                {t("share.summaryTrades", {
                  trades: formatInteger(data.tradesCount),
                  pct: data.winRatePct,
                })}
              </span>
              <span>{t("share.summaryMdd", { pct: data.mddPct.toFixed(1) })}</span>
            </div>
          </div>

          {error && (
            <div className="share-error-inline" role="alert">
              {error}
            </div>
          )}

          <div className="share-link">
            <span className="share-link-label">{t("share.linkLabel")}</span>
            <div className="share-link-row">
              <input
                className="share-link-url"
                type="text"
                readOnly
                value={shareUrl}
                onFocus={(event) => event.currentTarget.select()}
                aria-label={t("share.linkAria")}
              />
              <button
                type="button"
                className="action-button secondary share-link-button"
                onPointerDown={(event) => spawnButtonRipple(event.currentTarget, event.clientX, event.clientY)}
                onClick={() => void copyLinkOnly()}
              >
                {linkCopied ? t("share.linkCopied") : t("share.copyLink")}
              </button>
            </div>
            <p className="share-link-note">{t("share.linkNote")}</p>
          </div>

          <div className="share-actions">
            {isDesktop && !supportsShare ? (
              <button
                type="button"
                className="action-button primary"
                onPointerDown={(event) => spawnButtonRipple(event.currentTarget, event.clientX, event.clientY)}
                onClick={handleSaveImage}
              >
                {imageSaved ? t("share.imageSaved") : t("share.saveImage")}
              </button>
            ) : (
              <button
                type="button"
                className="action-button primary"
                onPointerDown={(event) => spawnButtonRipple(event.currentTarget, event.clientX, event.clientY)}
                onClick={() => void handleShareLink()}
              >
                {t("share.shareLink")}
              </button>
            )}
            <button
              type="button"
              className="action-button secondary"
              onPointerDown={(event) => spawnButtonRipple(event.currentTarget, event.clientX, event.clientY)}
              onClick={() => void handleCopyText()}
            >
              {copied ? t("share.copied") : t("share.copyText")}
            </button>
            {isDesktop && !supportsShare && (
              <button
                type="button"
                className="action-button ghost"
                onClick={() => void handleShareLink()}
              >
                {t("share.shareLink")}
              </button>
            )}
          </div>
        </div>
      </section>
    </div>
  );
}
