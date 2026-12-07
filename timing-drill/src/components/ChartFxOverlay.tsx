import { useEffect, useRef, type RefObject } from "react";
import { gsap, prefersReducedMotion } from "../motion/gsapSetup";
import type { ChartBridge, FxEvent } from "../motion/types";

interface ChartFxOverlayProps {
  bridgeRef: RefObject<ChartBridge | null>;
  fx: FxEvent | null;
  active: boolean;
  tone: "up" | "down" | "";
}

const FX_RGB: Record<FxEvent["type"], string> = {
  buy: "58, 130, 246",
  sell: "255, 86, 105",
  pass: "148, 163, 184",
};

/**
 * 캔들 좌표에 고정되는 레이더 비콘과 체결 쇼크웨이브.
 * lightweight-charts를 뜯지 않고 timeToCoordinate/priceToCoordinate 좌표만 빌려 쓴다.
 */
export function ChartFxOverlay({ bridgeRef, fx, active, tone }: ChartFxOverlayProps) {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const beaconRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    let frame = 0;
    let raf = 0;
    const tick = () => {
      frame += 1;
      // 봉은 초 단위로 늘어나므로 4프레임에 한 번만 좌표를 읽어도 충분하다.
      if (frame % 4 === 0) {
        const latest = bridgeRef.current?.getGeometry()?.latest ?? null;
        const beacon = beaconRef.current;
        if (beacon) {
          if (latest) {
            beacon.style.transform = `translate3d(${latest.x - 6}px, ${latest.y - 6}px, 0)`;
            beacon.style.opacity = "1";
          } else {
            beacon.style.opacity = "0";
          }
        }
      }
      raf = window.requestAnimationFrame(tick);
    };
    raf = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(raf);
  }, [bridgeRef]);

  useEffect(() => {
    const root = rootRef.current;
    if (!root || !fx || prefersReducedMotion()) return;
    const rgb = FX_RGB[fx.type];
    const nodes: HTMLElement[] = [];

    const ring = document.createElement("span");
    ring.className = "fx-ring";
    ring.style.left = `${fx.point.x}px`;
    ring.style.top = `${fx.point.y}px`;
    ring.style.borderColor = `rgba(${rgb}, 0.85)`;
    root.appendChild(ring);
    nodes.push(ring);

    const particles = Array.from({ length: fx.type === "pass" ? 6 : 10 }, (_, index) => {
      const particle = document.createElement("i");
      particle.className = "fx-particle";
      particle.style.left = `${fx.point.x}px`;
      particle.style.top = `${fx.point.y}px`;
      particle.style.backgroundColor = `rgba(${rgb}, 0.95)`;
      root.appendChild(particle);
      nodes.push(particle);
      return particle;
    });

    const timeline = gsap.timeline({ onComplete: () => nodes.forEach((node) => node.remove()) });
    timeline.fromTo(
      ring,
      { scale: 0.15, opacity: 0.95 },
      { scale: 1, opacity: 0, duration: 0.55, ease: "power3.out" },
      0,
    );
    particles.forEach((particle, index) => {
      const angle = (index / particles.length) * Math.PI * 2 + 0.2;
      const distance = 34 + (index % 3) * 16;
      timeline.fromTo(
        particle,
        { x: 0, y: 0, scale: 1.2, opacity: 1 },
        {
          x: Math.cos(angle) * distance,
          y: Math.sin(angle) * distance,
          scale: 0.2,
          opacity: 0,
          duration: 0.48 + (index % 4) * 0.05,
          ease: "power3.out",
        },
        0,
      );
    });

    return () => {
      timeline.kill();
      nodes.forEach((node) => node.remove());
    };
  }, [fx]);

  return (
    <div className={`chart-fx ${tone}`} ref={rootRef} aria-hidden="true">
      {active && <span className={`fx-beacon ${tone}`} ref={beaconRef} />}
    </div>
  );
}
