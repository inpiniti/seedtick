import { useLayoutEffect, useRef, type DependencyList, type RefObject } from "react";
import { gsap, prefersReducedMotion } from "./gsapSetup";

/**
 * 선택 그룹 안의 `.sliding-pill`을 현재 활성 항목 위치로 부드럽게 이동시킨다.
 * 가로 1줄뿐 아니라 모바일 2x2 그리드 줄바꿈과 리사이즈에도 x/y/크기를 함께 맞춘다.
 */
export function useSlidingIndicator(
  containerRef: RefObject<HTMLElement | null>,
  activeSelector: string,
  deps: DependencyList,
) {
  const pillRef = useRef<HTMLSpanElement | null>(null);
  const lastPillNodeRef = useRef<HTMLSpanElement | null>(null);

  useLayoutEffect(() => {
    const container = containerRef.current;
    const pill = pillRef.current;
    if (!container || !pill) return;

    const sameNode = lastPillNodeRef.current === pill;
    lastPillNodeRef.current = pill;

    const place = (animate: boolean) => {
      const target = container.querySelector<HTMLElement>(activeSelector);
      if (!target) {
        gsap.set(pill, { opacity: 0 });
        return;
      }
      const next = {
        x: target.offsetLeft,
        y: target.offsetTop,
        width: target.offsetWidth,
        height: target.offsetHeight,
        opacity: 1,
      };
      if (!animate || prefersReducedMotion()) {
        gsap.killTweensOf(pill);
        gsap.set(pill, next);
        return;
      }
      gsap.to(pill, {
        ...next,
        duration: 0.28,
        ease: "expo.out",
        overwrite: "auto",
      });
    };

    place(sameNode);

    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => place(false));
    observer.observe(container);
    return () => observer.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);

  return pillRef;
}
