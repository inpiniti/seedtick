import type { AnimalSpecies, SpeciesTheme } from '../species.ts';
import { PERSPECTIVE_Y, type SceneStyle } from '../stageStyle.ts';
import type { Vec2 } from '../types.ts';
import type { BehaviorGroundProp, FishingPoseState, IceHoleProp } from './behaviorTypes.ts';

const TAU = Math.PI * 2;
const clamp = (v: number, min: number, max: number): number =>
  v < min ? min : v > max ? max : v;

/** 얼음 구멍이 뚫린 뒤 완전히 열리는 시간(ms)과 낚시 종료 후 사라지는 시간(ms). */
export const ICE_HOLE_OPEN_MS = 620;
export const ICE_HOLE_FADE_MS = 3000;

/** 종별 앞발(손 소품 부착점) 로컬 오프셋(접지점 기준). */
function getHandAnchor(species: AnimalSpecies, sideDir: 1 | -1, sit: number): Vec2 {
  const sitDrop = sit * 4.0;
  switch (species) {
    case 'frog':
      return { x: sideDir * 7.8, y: -5.6 + sitDrop * 0.4 };
    case 'hedgehog':
      return { x: sideDir * 8.2, y: -7.5 + sitDrop * 0.55 };
    case 'elephant':
      return { x: sideDir * 10.2, y: -9.2 + sitDrop * 0.75 };
    case 'deer':
      return { x: sideDir * 7.2, y: -11.2 + sitDrop * 0.85 };
    case 'owl':
      return { x: sideDir * 8.4, y: -9.8 + sitDrop * 0.75 };
    default:
      return { x: sideDir * 7.6, y: -9.4 + sitDrop * 0.8 };
  }
}

/**
 * 바닥에 뚫린 작은 얼음 낚시 구멍을 그린다(기존 drawSeaIcePond의 축소판 문법).
 * G3/G5/G7: 바닥 소품은 텐트·깃발과 동일하게 SceneStyle 팔레트를 따른다.
 */
export function drawIceHole(
  ctx: CanvasRenderingContext2D,
  hole: IceHoleProp,
  now: number,
  reducedMotion: boolean,
  s: SceneStyle
): void {
  const openT = reducedMotion ? 1 : clamp((now - hole.bornAt) / ICE_HOLE_OPEN_MS, 0, 1);
  const openEase = openT * openT * (3 - 2 * openT);
  const fadeAlpha =
    hole.fadeStartedAt > 0
      ? clamp(1 - (now - hole.fadeStartedAt) / ICE_HOLE_FADE_MS, 0, 1)
      : 1;
  if (openEase <= 0.04 || fadeAlpha <= 0.02) return;

  const rx = 9.2 * openEase;
  const ry = rx * PERSPECTIVE_Y;
  const wallH = Math.max(1.8, ry * 0.42);

  ctx.save();
  ctx.globalAlpha = fadeAlpha;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  // 1. 구멍 주변에 살짝 밀려난 도톰한 눈 턱(외곽선 없이 설원과 이어짐)
  ctx.fillStyle = s.snow;
  ctx.beginPath();
  ctx.ellipse(hole.x, hole.y, rx * 1.24, ry * 1.28, 0, 0, TAU);
  ctx.fill();

  // 2. 구멍 내부 클리핑: 차분한 2톤 바닷물 + 위쪽 얼음 단면 벽 + 윤슬 1줄
  ctx.save();
  ctx.beginPath();
  ctx.ellipse(hole.x, hole.y, rx, ry, 0, 0, TAU);
  ctx.clip();

  ctx.fillStyle = s.waterLight;
  ctx.fillRect(hole.x - rx - 2, hole.y - ry - 2, rx * 2 + 4, ry * 2 + 4);

  ctx.fillStyle = s.waterDeep;
  ctx.beginPath();
  ctx.ellipse(hole.x, hole.y + wallH * 0.7, rx * 0.96, ry * 0.92, 0, 0, TAU);
  ctx.fill();

  // 위쪽 해빙 단면 띠
  ctx.beginPath();
  ctx.ellipse(hole.x, hole.y, rx, ry, 0, 0, TAU);
  ctx.ellipse(hole.x, hole.y + wallH, rx, ry, 0, 0, TAU);
  ctx.fillStyle = s.iceSide;
  ctx.fill('evenodd');

  ctx.strokeStyle = s.line;
  ctx.lineWidth = 0.9;
  ctx.beginPath();
  ctx.ellipse(hole.x, hole.y + wallH, rx, ry, 0, Math.PI * 1.08, Math.PI * 1.92);
  ctx.stroke();

  // 잔잔한 수면 윤슬 호 1개
  const glintPulse = reducedMotion ? 0.65 : 0.45 + 0.35 * Math.sin(now * 0.0024 + hole.id);
  ctx.strokeStyle = s.ripple;
  ctx.globalAlpha = fadeAlpha * glintPulse;
  ctx.lineWidth = 1.1;
  ctx.beginPath();
  ctx.moveTo(hole.x - rx * 0.36, hole.y + ry * 0.18);
  ctx.quadraticCurveTo(hole.x, hole.y + ry * 0.04, hole.x + rx * 0.36, hole.y + ry * 0.18);
  ctx.stroke();

  ctx.restore();

  // 3. 다크모드 외곽 림(G2) + 둥근 잉크 테두리(G1)
  if (s.dark) {
    ctx.strokeStyle = s.outerRim;
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.ellipse(hole.x, hole.y, rx, ry, 0, 0, TAU);
    ctx.stroke();
  }
  ctx.strokeStyle = s.outline;
  ctx.lineWidth = 1.35;
  ctx.beginPath();
  ctx.ellipse(hole.x, hole.y, rx, ry, 0, 0, TAU);
  ctx.stroke();

  ctx.restore();
}

/** 모든 바닥 행동 소품을 설원 바닥 레이어 직후에 그린다. */
export function drawBehaviorGroundProps(
  ctx: CanvasRenderingContext2D,
  groundProps: ReadonlyArray<BehaviorGroundProp>,
  now: number,
  reducedMotion: boolean,
  s: SceneStyle
): void {
  for (const prop of groundProps) {
    if (prop.kind === 'ice-hole') {
      drawIceHole(ctx, prop, now, reducedMotion, s);
    }
  }
}

/**
 * 낚시 손 소품(낚싯대 · 낚싯줄 · 찌 · 수면 파문 · 튀어오르는 물고기)을 그린다.
 * G1~G7: 비선택 동물은 회색조(theme), 선택/화자 동물은 SceneStyle 포인트색.
 */
export function drawFishingProp(
  ctx: CanvasRenderingContext2D,
  agentX: number,
  agentY: number,
  species: AnimalSpecies,
  sit: number,
  lift: number,
  fishing: FishingPoseState,
  theme: SpeciesTheme,
  s: SceneStyle,
  colored: boolean,
  now: number,
  reducedMotion: boolean
): void {
  if (fishing.stage === 'drill' && !fishing.usesPond) return;

  const sideDir = fishing.sideDir;
  const handOffset = getHandAnchor(species, sideDir, sit);
  const handX = agentX + handOffset.x;
  const handY = agentY + handOffset.y + lift;

  const packScale = fishing.stage === 'pack' ? 1 - fishing.stageT : 1;
  if (packScale <= 0.05) return;

  // 낚싯대 길이 ≤ 22px (G6). 한눈에 알아볼 수 있도록 기존 16.5px에서 20.5px로 키운다.
  const rodSpanX = 20.5 * packScale;
  const rodSpanY = (13.2 - fishing.rodBend * 5.2) * packScale;
  const tipX = handX + sideDir * rodSpanX;
  const tipY = handY - rodSpanY;
  const ctrlX = (handX + tipX) * 0.5 + sideDir * 1.4;
  const ctrlY = Math.min(handY, tipY) - (3.2 - fishing.rodBend * 1.1) * packScale;

  const outline = theme.outline;
  const handleFill = colored ? s.tentShade : theme.coat;
  const bobberTopFill = colored ? s.stripe : theme.mask;
  const bobberBottomFill = s.dark ? s.pole : '#ffffff';
  const fishFill = colored ? s.iceSide : theme.belly;
  const fishTailFill = colored ? s.iceSideDeep : theme.mask;

  const waterX = fishing.waterPoint.x;
  const waterY = fishing.waterPoint.y + fishing.bobberOffset;

  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  // 1. 수면 파문 & 찌 (wait / bite 구간)
  const lineInWater = fishing.stage === 'wait' || fishing.stage === 'bite';
  if (lineInWater) {
    const rippleT = reducedMotion
      ? 0.45
      : ((now * (fishing.stage === 'bite' ? 0.0022 : 0.00095)) % 1);
    const rippleR = 4.2 + rippleT * (fishing.stage === 'bite' ? 7.2 : 5.4);
    ctx.strokeStyle = s.ripple;
    ctx.lineWidth = 1.1;
    ctx.globalAlpha = (1 - rippleT) * 0.85;
    ctx.beginPath();
    ctx.ellipse(waterX, fishing.waterPoint.y, rippleR, rippleR * PERSPECTIVE_Y, 0, 0, TAU);
    ctx.stroke();
    ctx.globalAlpha = 1;

    // 낚싯줄(tip → bobber)
    const lineSag = fishing.stage === 'bite' ? 0.4 : 2.6;
    ctx.strokeStyle = s.line;
    ctx.lineWidth = 1.0;
    ctx.beginPath();
    ctx.moveTo(tipX, tipY);
    ctx.quadraticCurveTo(
      (tipX + waterX) * 0.5 - sideDir * lineSag,
      (tipY + waterY) * 0.5 + lineSag,
      waterX,
      waterY - 1.2
    );
    ctx.stroke();

    // 찌 (둥근 2톤 찌 + 잉크 외곽선)
    const bobR = 2.8;
    if (theme.dark) {
      ctx.strokeStyle = theme.outerRim;
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.arc(waterX, waterY - 0.8, bobR, 0, TAU);
      ctx.stroke();
    }
    ctx.fillStyle = bobberBottomFill;
    ctx.beginPath();
    ctx.arc(waterX, waterY - 0.8, bobR, 0, TAU);
    ctx.fill();
    ctx.fillStyle = bobberTopFill;
    ctx.beginPath();
    ctx.arc(waterX, waterY - 0.8, bobR, Math.PI, TAU);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = outline;
    ctx.lineWidth = 1.15;
    ctx.beginPath();
    ctx.arc(waterX, waterY - 0.8, bobR, 0, TAU);
    ctx.stroke();
  } else if (fishing.stage === 'catch' || fishing.stage === 'miss') {
    // 줄이 당겨 올라온 상태
    const dangleX = tipX + sideDir * 0.8;
    const dangleY = tipY + (fishing.holdingFish ? 7.5 : 5.5);
    ctx.strokeStyle = s.line;
    ctx.lineWidth = 1.0;
    ctx.beginPath();
    ctx.moveTo(tipX, tipY);
    ctx.lineTo(dangleX, dangleY);
    ctx.stroke();
  }

  // 2. 낚싯대 본체 (다크모드 outerRim → 잉크 외곽선 → 손잡이 캡슐)
  const traceRod = (): void => {
    ctx.beginPath();
    ctx.moveTo(handX - sideDir * 1.8, handY + 1.1);
    ctx.quadraticCurveTo(ctrlX, ctrlY, tipX, tipY);
  };
  if (theme.dark) {
    traceRod();
    ctx.strokeStyle = theme.outerRim;
    ctx.lineWidth = 2.55;
    ctx.stroke();
  }
  traceRod();
  ctx.strokeStyle = outline;
  ctx.lineWidth = 1.4;
  ctx.stroke();

  // 손잡이 캡슐
  const gripAngle = Math.atan2(ctrlY - handY, ctrlX - handX);
  ctx.save();
  ctx.translate(handX, handY);
  ctx.rotate(gripAngle);
  ctx.fillStyle = handleFill;
  ctx.strokeStyle = outline;
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.roundRect(-2.2, -1.35, 4.8, 2.7, 1.3);
  ctx.fill();
  ctx.stroke();
  ctx.restore();

  // 3. 튀어오르거나 잡힌 작은 물고기 (~7.5px, G6)
  if (fishing.fishArcT !== null || fishing.holdingFish) {
    let fx: number;
    let fy: number;
    let fAngle: number;

    if (fishing.fishArcT !== null) {
      const u = clamp(fishing.fishArcT, 0, 1);
      const endX = tipX + sideDir * 0.8;
      const endY = tipY + 9.5;
      fx = waterX + (endX - waterX) * u;
      fy = waterY + (endY - waterY) * u - Math.sin(u * Math.PI) * 19;
      fAngle = sideDir * (-0.9 + u * 1.8);
    } else {
      const sway = reducedMotion ? 0 : Math.sin(now * 0.008) * 0.14;
      fx = tipX + sideDir * 0.8;
      fy = tipY + 10.2;
      fAngle = Math.PI * 0.5 + sway;
    }

    ctx.save();
    ctx.translate(fx, fy);
    ctx.scale(1.3, 1.3);
    ctx.translate(-fx, -fy);
    drawMiniFish(ctx, fx, fy, fAngle, sideDir, fishFill, fishTailFill, outline, theme, s);
    ctx.restore();
  }

  ctx.restore();
}

function drawMiniFish(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  angle: number,
  sideDir: 1 | -1,
  bodyFill: string,
  tailFill: string,
  outline: string,
  theme: SpeciesTheme,
  s: SceneStyle
): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  ctx.scale(sideDir, 1);

  const traceFish = (): void => {
    ctx.beginPath();
    ctx.moveTo(3.8, 0);
    ctx.bezierCurveTo(2.4, -2.5, -1.6, -2.3, -3.2, -0.3);
    ctx.lineTo(-5.2, -1.9);
    ctx.quadraticCurveTo(-4.6, 0, -5.2, 1.9);
    ctx.lineTo(-3.2, 0.3);
    ctx.bezierCurveTo(-1.6, 2.3, 2.4, 2.5, 3.8, 0);
    ctx.closePath();
  };

  if (theme.dark) {
    traceFish();
    ctx.strokeStyle = theme.outerRim;
    ctx.lineWidth = 2.35;
    ctx.stroke();
  }

  traceFish();
  ctx.fillStyle = bodyFill;
  ctx.fill();

  // 꼬리 음영
  ctx.beginPath();
  ctx.moveTo(-3.1, -0.3);
  ctx.lineTo(-5.2, -1.9);
  ctx.quadraticCurveTo(-4.6, 0, -5.2, 1.9);
  ctx.lineTo(-3.1, 0.3);
  ctx.closePath();
  ctx.fillStyle = tailFill;
  ctx.fill();

  // 상단 광택 호 1개 (G4)
  ctx.strokeStyle = s.hi;
  ctx.lineWidth = 0.95;
  ctx.beginPath();
  ctx.arc(0.4, 0.2, 2.1, Math.PI * 1.15, Math.PI * 1.65);
  ctx.stroke();

  traceFish();
  ctx.strokeStyle = outline;
  ctx.lineWidth = 1.25;
  ctx.stroke();

  // 콩알 눈
  ctx.fillStyle = '#141922';
  ctx.beginPath();
  ctx.arc(1.7, -0.45, 0.65, 0, TAU);
  ctx.fill();

  ctx.restore();
}
