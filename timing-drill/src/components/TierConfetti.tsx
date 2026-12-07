import { useEffect, useRef } from "react";
import { prefersReducedMotion } from "../motion/gsapSetup";
import type { Tier } from "../types";

interface TierConfettiProps {
  tier: Tier;
  isWin: boolean;
  /** 값이 바뀔 때마다 한 번 발사한다. 0이면 대기. */
  trigger: number;
}

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  angle: number;
  spin: number;
  size: number;
  shape: 0 | 1 | 2;
  color: string;
  at: number;
}

const TOP_TIERS: readonly Tier[] = ["챌린저", "마스터"];
const HIGH_TIERS: readonly Tier[] = ["다이아몬드", "플래티넘"];
const TOP_COLORS = ["#ffd76a", "#ffffff", "#7ad6ff", "#8f8bff"];
const HIGH_COLORS = ["#7ad6ff", "#bfe9ff", "#d8e5f2"];

function makeParticle(originX: number, originY: number, color: string, at: number, index: number, total: number): Particle {
  const angle = (index / total) * Math.PI * 2 + Math.random() * 0.3;
  const speed = 180 + Math.random() * 210;
  return {
    x: originX,
    y: originY,
    vx: Math.cos(angle) * speed,
    vy: Math.sin(angle) * speed - 110,
    angle: Math.random() * Math.PI,
    spin: (Math.random() - 0.5) * 11,
    size: 3 + Math.random() * 4,
    shape: (index % 3) as 0 | 1 | 2,
    color,
    at,
  };
}

/** 상위 티어 완주 전용 원샷 캔버스 버스트. 외부 라이브러리 없이 rAF를 1.8초 뒤 완전히 종료한다. */
export function TierConfetti({ tier, isWin, trigger }: TierConfettiProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const eligible = isWin && (TOP_TIERS.includes(tier) || HIGH_TIERS.includes(tier));

  useEffect(() => {
    if (trigger === 0 || !eligible) return;
    const canvas = canvasRef.current;
    if (!canvas || prefersReducedMotion()) return;
    const context = canvas.getContext("2d");
    if (!context) return;

    const rect = canvas.getBoundingClientRect();
    const width = Math.max(1, rect.width);
    const height = Math.max(1, rect.height);
    const ratio = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
    context.setTransform(ratio, 0, 0, ratio, 0, 0);

    const top = TOP_TIERS.includes(tier);
    const colors = top ? TOP_COLORS : HIGH_COLORS;
    const count = top ? 36 : 24;
    const originX = width / 2;
    const originY = 16;
    const particles: Particle[] = [];
    for (let index = 0; index < count; index += 1) {
      particles.push(makeParticle(originX, originY, colors[index % colors.length], 0, index, count));
    }
    if (top) {
      for (let index = 0; index < 12; index += 1) {
        particles.push(makeParticle(originX, originY, colors[index % colors.length], 180, index, 12));
      }
    }

    const started = performance.now();
    let previous = started;
    let frame = 0;
    const draw = (now: number) => {
      const elapsed = now - started;
      const dt = Math.min(0.04, (now - previous) / 1000);
      previous = now;
      context.clearRect(0, 0, width, height);
      particles.forEach((particle) => {
        const age = (elapsed - particle.at) / 1000;
        if (age < 0 || age > 1.8) return;
        particle.vy += 420 * dt;
        particle.vx *= 0.986;
        particle.x += particle.vx * dt;
        particle.y += particle.vy * dt;
        particle.angle += particle.spin * dt;
        const fade = Math.max(0, 1 - age / 1.8);
        context.save();
        context.globalAlpha = fade;
        context.translate(particle.x, particle.y);
        context.rotate(particle.angle);
        context.fillStyle = particle.color;
        if (particle.shape === 0) {
          context.fillRect(-particle.size / 2, -particle.size / 2, particle.size, particle.size * 0.6);
        } else if (particle.shape === 1) {
          context.beginPath();
          context.moveTo(0, -particle.size);
          context.lineTo(particle.size * 0.7, 0);
          context.lineTo(0, particle.size);
          context.lineTo(-particle.size * 0.7, 0);
          context.closePath();
          context.fill();
        } else {
          context.fillRect(-particle.size * 0.35, -particle.size * 1.6, particle.size * 0.7, particle.size * 3.2);
        }
        context.restore();
      });
      if (elapsed < 2050) {
        frame = window.requestAnimationFrame(draw);
      } else {
        context.clearRect(0, 0, width, height);
      }
    };
    frame = window.requestAnimationFrame(draw);
    return () => {
      window.cancelAnimationFrame(frame);
      context.clearRect(0, 0, width, height);
    };
  }, [trigger, tier, eligible]);

  if (!eligible) return null;
  return <canvas className="tier-confetti" ref={canvasRef} aria-hidden="true" />;
}
