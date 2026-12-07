import type { RefObject } from "react";
import { gsap, prefersReducedMotion, useGSAP } from "./gsapSetup";

interface FinishChoreographyOptions {
  /** 완주 결과 카드(`.finish-card`)를 감싸는 ref. */
  scopeRef: RefObject<HTMLElement | null>;
  /** 상위 % 카운트업이 텍스트를 직접 갱신할 span. */
  percentileRef?: RefObject<HTMLSpanElement | null>;
  isWin: boolean;
  percentile: number | null;
  mineRace: number;
  benchRace: number;
  winWidth: number;
  lossWidth: number;
  /** 티어 배지가 착지하는 0.35초 지점에 호출한다. 컨페티 트리거로 쓴다. */
  onTierSlam?: () => void;
}

/**
 * 앱 완주 화면과 `/r` 공유 결과 화면이 같은타임라인으로 연출되도록 분리한 피날레 훅.
 * 기존 FinishPanel에 있던 연출을 그대로 옮겨 두 화면에서 재사용한다.
 */
export function useFinishChoreography({
  scopeRef,
  percentileRef,
  isWin,
  percentile,
  mineRace,
  benchRace,
  winWidth,
  lossWidth,
  onTierSlam,
}: FinishChoreographyOptions) {
  useGSAP(
    () => {
      const card = scopeRef.current;
      if (!card || prefersReducedMotion()) return;
      const timeline = gsap.timeline();
      timeline
        .fromTo(
          card.querySelectorAll(".race-fill.mine"),
          { width: "0%" },
          { width: `${mineRace}%`, duration: 1, ease: "power3.out" },
          0,
        )
        .fromTo(
          card.querySelectorAll(".race-fill.bench"),
          { width: "0%" },
          { width: `${benchRace}%`, duration: 1, ease: "power3.out" },
          0.08,
        )
        .fromTo(
          card.querySelector(".tier-badge.large"),
          { scale: 2.2, opacity: 0, rotation: -14 },
          { scale: 1, opacity: 1, rotation: 0, duration: 0.5, ease: "back.out(2.2)" },
          0.3,
        )
        .fromTo(
          card.querySelectorAll(".tier-spark"),
          { scale: 0, opacity: 1 },
          { scale: 1.5, opacity: 0, duration: 0.65, stagger: 0.045, ease: "power2.out" },
          0.55,
        )
        .fromTo(
          card.querySelectorAll(".hold-fill.win"),
          { width: "0%" },
          { width: `${winWidth}%`, duration: 0.68, ease: "power3.out" },
          0.62,
        )
        .fromTo(
          card.querySelectorAll(".hold-fill.loss"),
          { width: "0%" },
          { width: `${lossWidth}%`, duration: 0.68, ease: "power3.out" },
          0.7,
        );
      if (onTierSlam) timeline.call(onTierSlam, undefined, 0.35);
      if (isWin) {
        timeline.fromTo(
          card.querySelector(".alpha-flash"),
          { opacity: 0, scaleX: 0.6 },
          { opacity: 1, scaleX: 1, duration: 0.24, yoyo: true, repeat: 1 },
          0.85,
        );
      }
      if (percentile !== null && percentileRef?.current) {
        const proxy = { value: 100 };
        const target = percentileRef.current;
        timeline.to(
          proxy,
          {
            value: percentile,
            duration: 0.9,
            ease: "power2.out",
            onUpdate: () => {
              target.textContent = String(Math.round(proxy.value));
            },
            onComplete: () => {
              target.textContent = String(percentile);
            },
          },
          0.4,
        );
      }
    },
    {
      scope: scopeRef,
      dependencies: [isWin, percentile, mineRace, benchRace, winWidth, lossWidth, onTierSlam],
      revertOnUpdate: true,
    },
  );
}
