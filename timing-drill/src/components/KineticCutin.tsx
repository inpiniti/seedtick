import { useEffect, useRef } from "react";
import { gsap, prefersReducedMotion } from "../motion/gsapSetup";

export interface CutinEvent {
  id: number;
  label: string;
  sub?: string;
  tone: "hot" | "cool" | "win";
}

interface KineticCutinProps {
  event: CutinEvent | null;
  onDone: (id: number) => void;
}

/**
 * 0.78초 원샷 컷인. 카드·차트 위에만 얹히고 pointer-events가 없어 입력이 0ms로 유지된다.
 * 대박 익절 / 완벽 방어 / 챌린지 완주처럼 하드코어 임팩트가 필요한 세 지점에서만 쓴다.
 */
export function KineticCutin({ event, onDone }: KineticCutinProps) {
  const rootRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!event) return;
    const root = rootRef.current;
    if (!root) return;
    if (prefersReducedMotion()) {
      onDone(event.id);
      return;
    }

    const band = root.querySelector<HTMLElement>(".cutin-band");
    const text = root.querySelector<HTMLElement>(".cutin-text");
    const sub = root.querySelector<HTMLElement>(".cutin-sub");
    const timeline = gsap.timeline({ onComplete: () => onDone(event.id) });
    if (band) {
      timeline.fromTo(
        band,
        { scaleX: 0, opacity: 1 },
        { scaleX: 1, duration: 0.18, ease: "expo.out" },
        0,
      );
    }
    if (text) {
      timeline.fromTo(
        text,
        { x: -52, scale: 1.2, opacity: 0 },
        { x: 0, scale: 1, opacity: 1, duration: 0.2, ease: "back.out(2.2)" },
        0.05,
      );
    }
    if (sub) {
      timeline.fromTo(
        sub,
        { y: 10, opacity: 0 },
        { y: 0, opacity: 1, duration: 0.18, ease: "power2.out" },
        0.16,
      );
    }
    timeline.to(
      [band, text, sub].filter(Boolean),
      { opacity: 0, duration: 0.18, ease: "power2.in" },
      0.6,
    );
    return () => {
      timeline.kill();
    };
  }, [event, onDone]);

  if (!event) return null;

  return (
    <div className={`kinetic-cutin tone-${event.tone}`} ref={rootRef} aria-hidden="true">
      <div className="cutin-band">
        <span className="cutin-text">{event.label}</span>
        {event.sub && <span className="cutin-sub">{event.sub}</span>}
      </div>
    </div>
  );
}
