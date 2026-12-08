import { useEffect, type RefObject } from "react";
import { triggerHotkeyFeedback } from "../motion/buttonRipple";
import type { TimingMode, UserAction } from "../types";

interface UseDrillHotkeysOptions {
  rootRef: RefObject<HTMLElement | null>;
  activePage: string;
  feedbackOpen: boolean;
  phase: string;
  busy: boolean;
  pauseBusy: boolean;
  paused: boolean;
  hasRecovery: boolean;
  hasRound: boolean;
  roundMode: TimingMode | undefined;
  revealed: boolean;
  hasResult: boolean;
  gameOver: boolean;
  finishStep: "chart" | "result";
  onDecide: (action: UserAction) => void;
  onAdvance: () => void;
  onTogglePause: () => void;
  onNextRound: () => void;
  onFinishResult: () => void;
}

/** 아케이드 단축키(B/Space, P, →, Enter, K)와 버튼 물리 피드백을 연결한다. */
export function useDrillHotkeys({
  rootRef,
  activePage,
  feedbackOpen,
  phase,
  busy,
  pauseBusy,
  paused,
  hasRecovery,
  hasRound,
  roundMode,
  revealed,
  hasResult,
  gameOver,
  finishStep,
  onDecide,
  onAdvance,
  onTogglePause,
  onNextRound,
  onFinishResult,
}: UseDrillHotkeysOptions) {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        event.repeat ||
        event.altKey ||
        event.ctrlKey ||
        event.metaKey ||
        activePage !== "game" ||
        feedbackOpen
      ) {
        return;
      }
      const target = event.target;
      if (
        target instanceof HTMLElement &&
        (target.isContentEditable ||
          ["INPUT", "TEXTAREA", "BUTTON", "SELECT"].includes(target.tagName))
      ) {
        return;
      }

      const key = event.key.toLowerCase();
      const playable =
        (phase === "playing" || phase === "long") &&
        !busy &&
        !paused &&
        !hasRecovery &&
        hasRound;

      if (key === "b" || event.code === "Space") {
        if (!playable) return;
        event.preventDefault();
        triggerHotkeyFeedback(rootRef.current, phase === "long" ? "sell" : "buy");
        onDecide(phase === "long" ? "SELL" : "BUY");
      } else if (key === "p") {
        if (!playable || phase === "long") return;
        event.preventDefault();
        triggerHotkeyFeedback(rootRef.current, "pass");
        onDecide("PASS");
      } else if (event.key === "ArrowRight") {
        if (!playable || roundMode !== "manual") return;
        event.preventDefault();
        triggerHotkeyFeedback(rootRef.current, "advance");
        onAdvance();
      } else if (event.key === "Enter") {
        if (!revealed || !hasResult) return;
        if (gameOver) {
          if (finishStep !== "chart") return;
          event.preventDefault();
          triggerHotkeyFeedback(rootRef.current, "next");
          onFinishResult();
          return;
        }
        event.preventDefault();
        triggerHotkeyFeedback(rootRef.current, "next");
        onNextRound();
      } else if (key === "k") {
        if (
          !hasRound ||
          busy ||
          pauseBusy ||
          hasRecovery ||
          roundMode === "manual" ||
          (phase !== "playing" && phase !== "long")
        ) {
          return;
        }
        event.preventDefault();
        triggerHotkeyFeedback(rootRef.current, "pause");
        onTogglePause();
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    rootRef,
    activePage,
    feedbackOpen,
    phase,
    busy,
    pauseBusy,
    paused,
    hasRecovery,
    hasRound,
    roundMode,
    revealed,
    hasResult,
    gameOver,
    finishStep,
    onDecide,
    onAdvance,
    onTogglePause,
    onNextRound,
    onFinishResult,
  ]);
}
