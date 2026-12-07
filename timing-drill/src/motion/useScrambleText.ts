import { useEffect, useRef } from "react";
import { gsap, motionDuration } from "./gsapSetup";

const GLYPHS = "ABCDEFGHJKLMNPQRSTUVWXYZ0123456789#@$%&";

/** ??? → 티커·연도로 풀리는 디크립트 연출. 텍스트를 직접 갱신해 리렌더가 없다. */
export function useScrambleText(target: string, active: boolean) {
  const ref = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    if (!active || motionDuration(0.001) === 0 || target.length === 0) {
      element.textContent = target;
      return;
    }

    const proxy = { progress: 0 };
    const tween = gsap.to(proxy, {
      progress: 1,
      duration: 0.55,
      ease: "power2.out",
      onUpdate: () => {
        const locked = Math.floor(proxy.progress * target.length);
        let output = target.slice(0, locked);
        for (let i = locked; i < target.length; i += 1) {
          output += GLYPHS[Math.floor(Math.random() * GLYPHS.length)];
        }
        element.textContent = output;
      },
      onComplete: () => {
        element.textContent = target;
      },
    });
    return () => {
      tween.kill();
      element.textContent = target;
    };
  }, [target, active]);

  return ref;
}
