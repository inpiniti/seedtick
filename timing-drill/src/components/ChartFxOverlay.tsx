import { useEffect, useRef, type RefObject } from "react";
import { gsap, prefersReducedMotion } from "../motion/gsapSetup";
import { playSfx } from "../motion/sfx";
import type { ChartBridge, FxEvent } from "../motion/types";
import { useTheme } from "./ThemeProvider";

interface ChartFxOverlayProps {
  bridgeRef: RefObject<ChartBridge | null>;
  fx: FxEvent | null;
  active: boolean;
  tone: "up" | "down" | "";
}

const DEFAULT_LABEL: Record<FxEvent["type"], string> = {
  buy: "BUY",
  sell: "SELL",
  pass: "PASS",
};

/**
 * 캔들 좌표에 고정되는 레이더 비콘과 체결 쇼크웨이브·플로팅 텍스트.
 * lightweight-charts를 뜯지 않고 timeToCoordinate/priceToCoordinate 좌표만 빌려 쓴다.
 */
export function ChartFxOverlay({ bridgeRef, fx, active, tone }: ChartFxOverlayProps) {
  const { palette } = useTheme();
  const rootRef = useRef<HTMLDivElement | null>(null);
  const beaconRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    // 비활성 상태에서는 비콘 자체가 렌더링되지 않으므로 rAF 루프도 돌리지 않는다.
    if (!active) return;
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
  }, [bridgeRef, active]);

  useEffect(() => {
    const root = rootRef.current;
    if (!root || !fx || prefersReducedMotion()) return;
    const rgb = palette.fxRgb[fx.type];
    const critical = fx.intensity === "critical";
    const nodes: HTMLElement[] = [];
    let shake: gsap.core.Timeline | null = null;
    if (critical) playSfx("critical");

    const ring = document.createElement("span");
    ring.className = "fx-ring";
    ring.style.left = `${fx.point.x}px`;
    ring.style.top = `${fx.point.y}px`;
    ring.style.borderColor = `rgba(${rgb}, 0.85)`;
    root.appendChild(ring);
    nodes.push(ring);

    // 크리티컬 체결은 이중 쇼크웨이브로 한 박자 더 울린다.
    if (critical) {
      const echo = document.createElement("span");
      echo.className = "fx-ring is-echo";
      echo.style.left = `${fx.point.x}px`;
      echo.style.top = `${fx.point.y}px`;
      echo.style.borderColor = `rgba(255, 181, 71, 0.7)`;
      root.appendChild(echo);
      nodes.push(echo);
    }

    const particles = Array.from(
      { length: critical ? 18 : fx.type === "pass" ? 6 : 10 },
      (_, index) => {
        const particle = document.createElement("i");
        particle.className = "fx-particle";
        particle.style.left = `${fx.point.x}px`;
        particle.style.top = `${fx.point.y}px`;
        particle.style.backgroundColor = `rgba(${rgb}, 0.95)`;
        root.appendChild(particle);
        nodes.push(particle);
        return particle;
      },
    );

    // 체결 지점 위로 떠오르는 플로팅 라벨(BUY / SELL +12.4% / PASS)
    const width = root.clientWidth || 320;
    const height = root.clientHeight || 200;
    const clampedX = Math.max(52, Math.min(fx.point.x, width - 52));
    const clampedY = Math.max(36, Math.min(fx.point.y, height - 18));
    const floatTag = document.createElement("span");
    const toneClass = fx.tone ? `tone-${fx.tone}` : "";
    floatTag.className = `fx-float ${fx.type} ${toneClass}`.trim();
    floatTag.style.left = `${clampedX}px`;
    floatTag.style.top = `${clampedY}px`;
    floatTag.textContent = fx.label ?? DEFAULT_LABEL[fx.type];
    root.appendChild(floatTag);
    nodes.push(floatTag);

    const timeline = gsap.timeline({ onComplete: () => nodes.forEach((node) => node.remove()) });
    timeline.fromTo(
      ring,
      { scale: 0.15, opacity: 0.95 },
      { scale: 1, opacity: 0, duration: critical ? 0.68 : 0.55, ease: "power3.out" },
      0,
    );
    if (critical) {
      const echo = nodes.find((node) => node.classList.contains("is-echo"));
      if (echo) {
        timeline.fromTo(
          echo,
          { scale: 0.1, opacity: 0.85 },
          { scale: 1.35, opacity: 0, duration: 0.62, ease: "power2.out" },
          0.08,
        );
      }
      // 방향성 마이크로 셰이크: 차트 카드만 0.24초 흔들고 최종 위치로 복귀한다.
      const card = root.closest<HTMLElement>(".chart-card");
      if (card) {
        const axis = fx.tone === "down" || fx.type === "sell" ? "x" : "y";
        shake = gsap.timeline();
        shake
          .to(card, { [axis]: -4, duration: 0.045, ease: "power2.out" })
          .to(card, { [axis]: 3, duration: 0.055, ease: "power2.inOut" })
          .to(card, { [axis]: -2, duration: 0.05, ease: "power2.inOut" })
          .to(card, { [axis]: 0, duration: 0.06, ease: "power2.out", clearProps: "transform" });
      }
    }
    timeline.fromTo(
      floatTag,
      { y: -4, scale: 0.82, opacity: 0 },
      { y: -20, scale: 1.04, opacity: 1, duration: 0.16, ease: "back.out(2.2)" },
      0,
    );
    timeline.to(
      floatTag,
      { y: -44, scale: 0.96, opacity: 0, duration: 0.52, ease: "power2.out" },
      0.24,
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
      shake?.kill();
      nodes.forEach((node) => node.remove());
    };
  }, [fx, palette]);

  return (
    <div className={`chart-fx ${tone}`} ref={rootRef} aria-hidden="true">
      {active && <span className={`fx-beacon ${tone}`} ref={beaconRef} />}
    </div>
  );
}
