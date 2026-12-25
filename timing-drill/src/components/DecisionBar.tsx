import { memo, useEffect, useRef, type PointerEvent } from "react";
import { t, useLocale } from "../i18n";
import { spawnButtonRipple } from "../motion/buttonRipple";
import { EASE, gsap, prefersReducedMotion } from "../motion/gsapSetup";
import type { TimingMode, UserAction } from "../types";
import { useTheme } from "./ThemeProvider";

interface DecisionBarProps {
  status: "playing" | "long";
  busy: boolean;
  disabled?: boolean;
  paused?: boolean;
  slippagePct: number;
  mode: TimingMode;
  onDecide: (action: UserAction) => void;
  onAdvance: () => void;
  aiEnabled?: boolean;
  aiProbProfit20d?: number | null;
  aiExpectedRet20dNet?: number | null;
  aiProbUp5d?: number | null;
  aiExpectedRet5dPct?: number | null;
  aiProbWinCompound?: number | null;
  aiExpectedLogRetPct?: number | null;
  aiLlmVerdict?: string | null;
  onToggleAi?: () => void;
}

export const DecisionBar = memo(function DecisionBar({
  status,
  busy,
  disabled = false,
  paused = false,
  slippagePct,
  mode,
  onDecide,
  onAdvance,
  aiEnabled = false,
  aiProbProfit20d = null,
  aiExpectedRet20dNet = null,
  aiProbUp5d = null,
  aiExpectedRet5dPct = null,
  aiProbWinCompound = null,
  aiExpectedLogRetPct = null,
  aiLlmVerdict = null,
  onToggleAi,
}: DecisionBarProps) {
  useLocale();
  const { palette } = useTheme();
  const holding = status === "long";
  const blocked = busy || disabled || paused || aiEnabled;
  const manual = mode === "manual";
  const sellBtnRef = useRef<HTMLButtonElement | null>(null);
  const prevHoldingRef = useRef(holding);

  // 매수 후 매도 상태("long")로 전환되면 매도 버튼에 포커스 팝인 모션을 준다.
  useEffect(() => {
    const wasHolding = prevHoldingRef.current;
    prevHoldingRef.current = holding;
    if (!wasHolding && holding && sellBtnRef.current && !prefersReducedMotion()) {
      gsap.fromTo(
        sellBtnRef.current,
        { scale: 0.92, boxShadow: `0 0 0 0 rgba(${palette.fxRgb.sell}, 0)` },
        {
          scale: 1,
          boxShadow: `0 0 20px rgba(${palette.fxRgb.sell}, 0.35)`,
          duration: 0.36,
          ease: EASE.slam,
          clearProps: "transform,boxShadow",
        },
      );
    }
  }, [holding, palette.fxRgb.sell]);

  const onRippleDown = (event: PointerEvent<HTMLButtonElement>) => {
    spawnButtonRipple(event.currentTarget, event.clientX, event.clientY);
  };

  const llmVerdictLabel =
    aiLlmVerdict === "BUY_OK"
      ? t("decision.aiLlmBuyOk")
      : aiLlmVerdict === "BUY_BLOCKED"
        ? t("decision.aiLlmBuyBlocked")
        : aiLlmVerdict === "SELL_OK"
          ? t("decision.aiLlmSellOk")
          : aiLlmVerdict === "HOLD"
            ? t("decision.aiLlmHold")
            : aiLlmVerdict === "ABSTAIN"
              ? t("decision.aiLlmAbstain")
              : null;
  const aiCompoundExpText =
    aiExpectedLogRetPct !== null
      ? `${aiExpectedLogRetPct >= 0 ? "+" : ""}${aiExpectedLogRetPct.toFixed(2)}%`
      : null;
  const aiCompoundProbText =
    aiProbWinCompound !== null ? `${(aiProbWinCompound * 100).toFixed(1)}%` : null;
  const aiRet5dText =
    aiExpectedRet5dPct !== null
      ? `${aiExpectedRet5dPct >= 0 ? "+" : ""}${aiExpectedRet5dPct.toFixed(2)}%`
      : null;
  const aiProb5dText = aiProbUp5d !== null ? `${(aiProbUp5d * 100).toFixed(1)}%` : null;
  const aiStatusText = `${
    aiCompoundExpText !== null && aiCompoundProbText !== null
      ? t("decision.aiHintCompound", { prob: aiCompoundProbText, exp: aiCompoundExpText })
      : aiRet5dText !== null
      ? aiProb5dText !== null
        ? t("decision.aiHintRatio5WithProb", { prob: aiProb5dText, exp: aiRet5dText })
        : t("decision.aiHintRatio5", { exp: aiRet5dText })
      : aiProbProfit20d !== null && aiExpectedRet20dNet !== null
        ? t("decision.aiHint", {
            prob: `${Math.round(aiProbProfit20d * 100)}%`,
            exp: `${aiExpectedRet20dNet >= 0 ? "+" : ""}${(aiExpectedRet20dNet * 100).toFixed(1)}%`,
          })
        : t("decision.aiWaiting")
  }${llmVerdictLabel ? ` · ${llmVerdictLabel}` : ""}`;
  const hint = paused
    ? t("decision.pausedHint")
    : aiEnabled
      ? aiStatusText
      : manual
        ? t("decision.manualHint", { slippage: slippagePct })
        : holding
          ? t("decision.sellHint", { slippage: slippagePct })
          : t("decision.buyHint", { slippage: slippagePct });

  return (
    <section className="decision" aria-label={t("decision.aria")}>
      <p className={`decision-hint ${paused ? "paused" : ""}`}>{hint}</p>
      <div className="ai-toggle-row">
        <button
          type="button"
          className={`action-button ${aiEnabled ? "primary" : "secondary"}`}
          onClick={onToggleAi}
          aria-pressed={aiEnabled}
        >
          {aiEnabled ? t("decision.aiStop") : t("decision.aiPlay")}
        </button>
      </div>
      {manual && (
        <div className="advance-row">
          <button
            type="button"
            className="action-button primary advance-button"
            data-hotkey="advance"
            disabled={blocked}
            onPointerDown={onRippleDown}
            onClick={onAdvance}
          >
            {blocked ? <span className="button-dot" aria-hidden="true" /> : null}
            {t("decision.advance")} <kbd translate="no">→</kbd>
          </button>
          <span className="advance-note">{t("decision.advanceNote")}</span>
        </div>
      )}
      <div className="decision-buttons">
        <button
          type="button"
          className={`action-button ${holding ? "secondary" : "trade-buy"}`}
          data-hotkey="buy"
          disabled={holding || blocked}
          onPointerDown={onRippleDown}
          onClick={() => onDecide("BUY")}
        >
          {blocked && !holding ? <span className="button-dot" aria-hidden="true" /> : null}
          {t("decision.buy")} <kbd translate="no">B</kbd>
        </button>
        <button
          ref={sellBtnRef}
          type="button"
          className={`action-button ${holding ? "trade-sell" : "secondary"}`}
          data-hotkey="sell"
          disabled={!holding || blocked}
          onPointerDown={onRippleDown}
          onClick={() => onDecide("SELL")}
        >
          {blocked && holding ? <span className="button-dot" aria-hidden="true" /> : null}
          {t("decision.sell")} <kbd translate="no">B</kbd>
        </button>
        <button
          type="button"
          className="action-button ghost"
          data-hotkey="pass"
          disabled={holding || blocked}
          onPointerDown={onRippleDown}
          onClick={() => onDecide("PASS")}
        >
          {t("decision.pass")} <kbd translate="no">P</kbd>
        </button>
      </div>
    </section>
  );
});
