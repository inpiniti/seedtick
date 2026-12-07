import { useRef } from "react";
import { EASE, gsap, prefersReducedMotion, useGSAP } from "../motion/gsapSetup";
import { playSfx } from "../motion/sfx";
import type { DecisionResult } from "../types";

interface VerdictStampProps {
  result: DecisionResult | null;
  visible: boolean;
}

function stampLabel(result: DecisionResult): string {
  const sold = result.action === "SELL" || result.action === "AUTO_SELL";
  if (result.tone === "good") return sold ? "PERFECT EXIT" : "CLUTCH DODGE";
  if (result.tone === "miss") return sold ? "MISSED RALLY" : "BAD DODGE";
  return "SOLID CALL";
}

/** 백엔드 verdict/tone을 차트 위 HUD 스탬프로 때려 박는다. 차트 높이는 1px도 뺏지 않는다. */
export function VerdictStamp({ result, visible }: VerdictStampProps) {
  const scope = useRef<HTMLDivElement | null>(null);

  useGSAP(
    () => {
      if (!visible || !result || !scope.current || prefersReducedMotion()) return;
      const stamp = scope.current.querySelector(".verdict-stamp");
      const line = scope.current.querySelector(".verdict-line");
      if (!stamp || !line) return;
      const timeline = gsap.timeline();
      timeline
        .fromTo(
          stamp,
          { scale: 2.3, opacity: 0, rotation: -18 },
          { scale: 1, opacity: 1, rotation: -6, duration: 0.42, ease: EASE.slam },
          0.55,
        )
        .fromTo(
          line,
          { x: -20, opacity: 0 },
          { x: 0, opacity: 1, duration: 0.38, ease: "power3.out" },
          0.76,
        );
      const impact = window.setTimeout(() => playSfx("stamp"), 600);
      return () => window.clearTimeout(impact);
    },
    { scope, dependencies: [result, visible] },
  );

  if (!visible || !result) return null;

  return (
    <div className={`verdict-stamp-wrap tone-${result.tone}`} ref={scope}>
      <strong className="verdict-stamp">{stampLabel(result)}</strong>
      <span className="verdict-line">{result.verdict}</span>
    </div>
  );
}
