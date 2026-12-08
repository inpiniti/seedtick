import { useEffect, useRef, type PointerEvent } from "react";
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
}

export function DecisionBar({
  status,
  busy,
  disabled = false,
  paused = false,
  slippagePct,
  mode,
  onDecide,
  onAdvance,
}: DecisionBarProps) {
  const { palette } = useTheme();
  const holding = status === "long";
  const blocked = busy || disabled || paused;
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

  const hint = paused
    ? "일시정지 중이에요. 이어서 본 뒤 매매해 주세요."
    : manual
      ? `수동 진행 · 전량 체결 · 슬리피지 ${slippagePct}%`
      : holding
        ? `현재가 기준 전량 매도 · 슬리피지 ${slippagePct}%`
        : `전량 체결 · 슬리피지 ${slippagePct}%`;

  return (
    <section className="decision" aria-label="매매 결정">
      <p className={`decision-hint ${paused ? "paused" : ""}`}>{hint}</p>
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
            다음 봉 넘기기 <kbd translate="no">→</kbd>
          </button>
          <span className="advance-note">버튼을 누를 때마다 다음 봉이 열려요</span>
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
          매수 <kbd translate="no">B</kbd>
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
          매도 <kbd translate="no">B</kbd>
        </button>
        <button
          type="button"
          className="action-button ghost"
          data-hotkey="pass"
          disabled={holding || blocked}
          onPointerDown={onRippleDown}
          onClick={() => onDecide("PASS")}
        >
          패스 <kbd translate="no">P</kbd>
        </button>
      </div>
    </section>
  );
}
