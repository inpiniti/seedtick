import { useGSAP } from "@gsap/react";
import { gsap } from "gsap";
import { ScrambleTextPlugin } from "gsap/ScrambleTextPlugin";

// useGSAP은 React 생명주기 정리를, ScrambleText는 해답 공개 디크립트에 쓴다.
gsap.registerPlugin(useGSAP, ScrambleTextPlugin);

export { gsap, useGSAP };

export const EASE = {
  slide: "expo.out",
  slam: "back.out(2.2)",
  spring: "elastic.out(1, 0.5)",
} as const;

export function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

/** 모션 감소 설정에서는 연출 시간을 0으로 만들어 즉시 최종 상태에 도달시킨다. */
export function motionDuration(seconds: number): number {
  return prefersReducedMotion() ? 0 : seconds;
}
