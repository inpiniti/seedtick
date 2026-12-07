import { useEffect, useRef, type PointerEvent } from "react";
import { EASE, gsap, prefersReducedMotion } from "../motion/gsapSetup";
import { spawnButtonRipple } from "../motion/buttonRipple";
import type { TimingMode, UserAction } from "../types";
import { useTheme } from "./ThemeProvider";

interface DecisionBarProps {
  status: "playing" | "long";
  busy: boolean;
  /** 라운드 연결이 끊긴 등 요청을 받지 못하는 상태에서는 모든 결정을 잠근다. */
  disabled?: boolean;
  /** 일시정지 중에는 멈춘 차트를 보고 매매하지 않도록 버튼을 잠근다. */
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

  // 매수 후 매도 상태("long")로 전환되면 활성화된 매도 버튼에 네온 포커스 팝인을 준다.
  useEffect(() => {
    const wasHolding = prevHoldingRef.current;
    prevHoldingRef.current = holding;
    if (!wasHolding && holding && sellBtnRef.current && !prefersReducedMotion()) {
      gsap.fromTo(
        sellBtnRef.current,
        { scale: 0.92, boxShadow: `0 0 0 0 rgba(${palette.glowRgb}, 0)` },
        {
          scale: 1,
          boxShadow: `0 0 24px rgba(${palette.glowRgb}, ${palette.glowAlpha})`,
          duration: 0.36,
          ease: EASE.slam,
          clearProps: "transform,boxShadow",
        },
      );
    }
  }, [holding]);

  const onRippleDown = (event: PointerEvent<HTMLButtonElement>) => {
    spawnButtonRipple(event.currentTarget, event.clientX, event.clientY);
  };

  const baseHint = paused
    ? "일시정지 중에는 매매할 수 없어요. 차트를 확인한 뒤 이어서 보기를 눌러 주세요."
    : holding
      ? `지금 가격에서 ${slippagePct}% 슬리피지를 반영해 전량 매도해요.`
      : `지금 가격에서 ${slippagePct}% 슬리피지를 반영해 전량 매수하거나, 그냥 넘어갈 수 있어요.`;
  const hint = manual && !paused ? `수동 모드 · 시간은 흐르지 않아요. ${baseHint}` : baseHint;

  return (
    <section className="decision" aria-label="매매 결정">
      <p className={`decision-hint ${paused ? "paused" : ""}`}>{hint}</p>
      {manual && (
        <div className="advance-row">
          <button
            type="button"
            className="action-button advance-button"
            data-hotkey="advance"
            disabled={blocked}
            onPointerDown={onRippleDown}
            onClick={onAdvance}
          >
            {blocked ? <span className="button-dot" aria-hidden="true" /> : null}
            다음 봉 넘기기 <kbd>→</kbd>
          </button>
          <span className="advance-note">버튼을 누를 때만 다음 봉이 열려요</span>
        </div>
      )}
      <div className="decision-buttons">
        <button
          type="button"
          className={`action-button ${holding ? "secondary" : "primary"}`}
          data-hotkey="buy"
          disabled={holding || blocked}
          onPointerDown={onRippleDown}
          onClick={() => onDecide("BUY")}
        >
          {blocked && !holding ? <span className="button-dot" aria-hidden="true" /> : null}
          매수 <kbd>B</kbd>
        </button>
        <button
          ref={sellBtnRef}
          type="button"
          className={`action-button ${holding ? "primary" : "secondary"}`}
          data-hotkey="sell"
          disabled={!holding || blocked}
          onPointerDown={onRippleDown}
          onClick={() => onDecide("SELL")}
        >
          {blocked && holding ? <span className="button-dot" aria-hidden="true" /> : null}
          매도 <kbd>B</kbd>
        </button>
        <button
          type="button"
          className="action-button ghost"
          data-hotkey="pass"
          disabled={holding || blocked}
          onPointerDown={onRippleDown}
          onClick={() => onDecide("PASS")}
        >
          패스 <kbd>P</kbd>
        </button>
      </div>
    </section>
  );
}
