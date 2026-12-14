import { useEffect, useRef } from "react";
import { useLocale } from "../i18n";
import { gsap, motionDuration } from "./gsapSetup";

/**
 * 숫자를 React 리렌더 없이 직접 텍스트로 트윈한다.
 * 자산·수익률·남은 봉처럼 매 틱 바뀌는 값에 쓴다.
 */
export function useOdometer(
  value: number,
  format: (value: number) => string,
  initialValue?: number,
  durationSeconds = 0.72,
) {
  const locale = useLocale();
  const ref = useRef<HTMLElement | null>(null);
  const formatRef = useRef(format);
  formatRef.current = format;
  const previousRef = useRef(initialValue ?? value);

  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const from = previousRef.current;
    previousRef.current = value;
    const print = (current: number) => {
      element.textContent = formatRef.current(current);
    };

    if (from === value || motionDuration(0.001) === 0) {
      print(value);
      return;
    }
    const proxy = { current: from };
    const tween = gsap.to(proxy, {
      current: value,
      duration: durationSeconds,
      ease: "power3.out",
      onUpdate: () => print(proxy.current),
      onComplete: () => print(value),
    });
    return () => {
      tween.kill();
      print(value);
    };
  }, [value, locale, durationSeconds]);

  return ref;
}
