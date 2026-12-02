import type { AnimalSpecies, SpeciesTheme } from '../species.ts';
import type { SceneStyle } from '../stageStyle.ts';
import type { EmoteIconId, SnowPuff } from './behaviorTypes.ts';

const TAU = Math.PI * 2;
const clamp = (v: number, min: number, max: number): number =>
  v < min ? min : v > max ? max : v;

/** 별도 눈 퍼프 풀 최대 개수. 기존 110개 눈송이와 합쳐도 경량을 유지한다. */
export const MAX_SNOW_PUFFS = 24;

/** 종별 머리 꼭대기 높이(접지점 기준 px). 감정 기호 y 위치 계산에 사용. */
export function getSpeciesHeadTop(species: AnimalSpecies): number {
  switch (species) {
    case 'deer':
      return 42;
    case 'rabbit':
      return 41;
    case 'hedgehog':
      return 29;
    case 'frog':
      return 26;
    default:
      return 36;
  }
}

/** 눈 퍼프 입자를 풀 상한(24개) 내에서 추가한다. */
export function spawnSnowPuffs(
  puffs: SnowPuff[],
  x: number,
  y: number,
  count: number,
  now: number,
  rng: () => number,
  spreadVx = 24,
  upVy = -26
): void {
  for (let i = 0; i < count; i++) {
    if (puffs.length >= MAX_SNOW_PUFFS) puffs.shift();
    const angle = (rng() - 0.5) * 2;
    puffs.push({
      x: x + (rng() - 0.5) * 6,
      y: y + (rng() - 0.5) * 3,
      vx: angle * spreadVx,
      vy: upVy * (0.65 + rng() * 0.65),
      r: 1.35 + rng() * 1.25,
      bornAt: now,
      durationMs: 420 + rng() * 260,
    });
  }
}

/** 눈 퍼프 물리 적분 및 만료 제거. */
export function stepSnowPuffs(
  puffs: SnowPuff[],
  dt: number,
  now: number,
  reducedMotion: boolean
): void {
  for (let i = puffs.length - 1; i >= 0; i--) {
    const p = puffs[i]!;
    if (now - p.bornAt >= p.durationMs) {
      puffs.splice(i, 1);
      continue;
    }
    if (reducedMotion) continue;
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    p.vx *= Math.max(0, 1 - dt * 2.8);
    p.vy += 58 * dt;
  }
}

/** 플랫 셀 채움 + 은은한 잉크 선의 눈 퍼프 입자(블러·그라디언트 금지: G3). */
export function drawSnowPuffs(
  ctx: CanvasRenderingContext2D,
  puffs: ReadonlyArray<SnowPuff>,
  now: number,
  s: SceneStyle
): void {
  if (puffs.length === 0) return;
  ctx.save();
  ctx.fillStyle = s.snow;
  ctx.strokeStyle = s.line;
  ctx.lineWidth = 0.9;
  for (const p of puffs) {
    const progress = clamp((now - p.bornAt) / p.durationMs, 0, 1);
    const alpha = 1 - progress;
    if (alpha <= 0.02) continue;
    const radius = p.r * (0.7 + 0.45 * (1 - progress));
    ctx.globalAlpha = alpha * 0.9;
    ctx.beginPath();
    ctx.arc(p.x, p.y, radius, 0, TAU);
    ctx.fill();
    ctx.stroke();
  }
  ctx.restore();
}

/**
 * 머리 위 벡터 감정 기호(G8: 이모지·폰트 금지, 말풍선과 같은 잉크 외곽선 + 셀 채움 문법).
 * G7: 선택 개체(colored)는 팔레트 포인트색, 비선택은 모노크롬/흰색.
 */
export function drawEmoteIcon(
  ctx: CanvasRenderingContext2D,
  id: EmoteIconId,
  x: number,
  y: number,
  t: number,
  theme: SpeciesTheme,
  s: SceneStyle,
  colored: boolean,
  reducedMotion: boolean
): void {
  const fadeIn = clamp(t / 0.18, 0, 1);
  const fadeOut = clamp((1 - t) / 0.22, 0, 1);
  const alpha = reducedMotion ? 0.95 : Math.min(fadeIn, fadeOut);
  if (alpha <= 0.02) return;

  const floatY = reducedMotion ? 0 : t * (id === 'sleep-z' ? 10 : 5.5);
  const scale = reducedMotion ? 1 : 0.78 + 0.22 * fadeIn;

  const lightFill = s.dark ? s.pole : '#ffffff';
  const stroke = theme.outline;

  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.translate(x, y - floatY);
  ctx.scale(scale, scale);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  const strokeWithRim = (trace: () => void, fill: string, lineWidth = 1.25): void => {
    if (theme.dark) {
      trace();
      ctx.strokeStyle = theme.outerRim;
      ctx.lineWidth = lineWidth + 1.15;
      ctx.stroke();
    }
    trace();
    ctx.fillStyle = fill;
    ctx.fill();
    ctx.strokeStyle = stroke;
    ctx.lineWidth = lineWidth;
    ctx.stroke();
  };

  switch (id) {
    case 'bang': {
      // 느낌표(!) — 둥근 상단 막대 + 하단 점
      strokeWithRim(
        () => {
          ctx.beginPath();
          ctx.roundRect(-1.35, -7.2, 2.7, 5.2, 1.3);
        },
        lightFill,
        1.25
      );
      strokeWithRim(
        () => {
          ctx.beginPath();
          ctx.arc(0, 0.2, 1.25, 0, TAU);
        },
        lightFill,
        1.2
      );
      break;
    }

    case 'question': {
      // 물음표(?) — 두꺼운 잉크 외곽선 + 안쪽 밝은 선 (폰트 미사용)
      const traceQ = (): void => {
        ctx.beginPath();
        ctx.moveTo(-2.1, -5.8);
        ctx.bezierCurveTo(-2.1, -8.2, 2.3, -8.2, 2.3, -5.6);
        ctx.bezierCurveTo(2.3, -4.0, 0, -3.7, 0, -2.0);
      };
      if (theme.dark) {
        traceQ();
        ctx.strokeStyle = theme.outerRim;
        ctx.lineWidth = 4.2;
        ctx.stroke();
      }
      traceQ();
      ctx.strokeStyle = stroke;
      ctx.lineWidth = 3.0;
      ctx.stroke();
      traceQ();
      ctx.strokeStyle = lightFill;
      ctx.lineWidth = 1.3;
      ctx.stroke();
      strokeWithRim(
        () => {
          ctx.beginPath();
          ctx.arc(0, 0.4, 1.15, 0, TAU);
        },
        lightFill,
        1.15
      );
      break;
    }

    case 'heart': {
      const heartFill = colored ? s.stripe : theme.mask;
      strokeWithRim(
        () => {
          ctx.beginPath();
          ctx.moveTo(0, 1.6);
          ctx.bezierCurveTo(-4.4, -1.2, -4.4, -5.2, -1.9, -5.2);
          ctx.bezierCurveTo(-0.6, -5.2, 0, -4.2, 0, -3.5);
          ctx.bezierCurveTo(0, -4.2, 0.6, -5.2, 1.9, -5.2);
          ctx.bezierCurveTo(4.4, -5.2, 4.4, -1.2, 0, 1.6);
          ctx.closePath();
        },
        heartFill,
        1.2
      );
      break;
    }

    case 'sleep-z': {
      // 벡터 지그재그 Z 2개(대/소)
      const drawZ = (ox: number, oy: number, size: number): void => {
        const traceZ = (): void => {
          ctx.beginPath();
          ctx.moveTo(ox - size, oy - size);
          ctx.lineTo(ox + size, oy - size);
          ctx.lineTo(ox - size, oy + size);
          ctx.lineTo(ox + size, oy + size);
        };
        if (theme.dark) {
          traceZ();
          ctx.strokeStyle = theme.outerRim;
          ctx.lineWidth = 3.6;
          ctx.stroke();
        }
        traceZ();
        ctx.strokeStyle = stroke;
        ctx.lineWidth = 2.6;
        ctx.stroke();
        traceZ();
        ctx.strokeStyle = lightFill;
        ctx.lineWidth = 1.15;
        ctx.stroke();
      };
      drawZ(-1.8, 0.4, 2.0);
      drawZ(2.6, -4.2, 2.5);
      break;
    }

    case 'sweat': {
      const dropFill = colored ? s.iceTop : theme.belly;
      strokeWithRim(
        () => {
          ctx.beginPath();
          ctx.moveTo(0, -6.4);
          ctx.bezierCurveTo(2.9, -2.5, 2.8, 0.9, 0, 1.2);
          ctx.bezierCurveTo(-2.8, 0.9, -2.9, -2.5, 0, -6.4);
          ctx.closePath();
        },
        dropFill,
        1.2
      );
      ctx.fillStyle = s.hi;
      ctx.beginPath();
      ctx.arc(-0.7, -1.8, 0.65, 0, TAU);
      ctx.fill();
      break;
    }

    case 'sparkle': {
      const starFill = colored ? s.flagA : lightFill;
      strokeWithRim(
        () => {
          ctx.beginPath();
          ctx.moveTo(0, -5.6);
          ctx.quadraticCurveTo(0.8, -2.5, 3.6, -2.0);
          ctx.quadraticCurveTo(0.8, -1.5, 0, 1.6);
          ctx.quadraticCurveTo(-0.8, -1.5, -3.6, -2.0);
          ctx.quadraticCurveTo(-0.8, -2.5, 0, -5.6);
          ctx.closePath();
        },
        starFill,
        1.15
      );
      break;
    }
  }

  ctx.restore();
}
