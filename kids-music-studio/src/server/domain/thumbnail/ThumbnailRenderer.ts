// 유튜브 썸네일(1280×720 PNG) 합성 — 선택한 이미지 위에 상단 타이틀 오버레이와 파스텔 음표 장식을 그린다.

import { loadImage } from '@napi-rs/canvas';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { THUMBNAIL_SIZE } from '../../../shared/presets.ts';
import { formatDurationKo } from '../../../shared/format.ts';
import type { Project } from '../../../shared/types.ts';
import { createThumbnailCanvas } from '../images/ImageService.ts';
import type { ProjectStore } from '../project/ProjectStore.ts';

const TITLE_COLOR = '#fff6d6';
const TITLE_STROKE = '#6b4a2b';
const ACCENT_NOTES = ['♪', '♫', '♩', '♬'];

export interface ThumbnailOptions {
  /** 어떤 이미지를 배경으로 쓸지 (지정 없으면 isThumbnail → 첫 이미지) */
  imageId?: string;
  /** 상단 타이틀 문구 (지정 없으면 timeline.overlayTitle 또는 plan.youtube.overlayTitle) */
  title?: string;
  /** 길이 배지(예: 45:00). 지정 없으면 타임라인 총 길이 */
  durationLabel?: string;
}

export async function renderThumbnailPng(
  store: ProjectStore,
  project: Project,
  options: ThumbnailOptions = {}
): Promise<{ png: Buffer; fileName: string; filePath: string }> {
  const image =
    (options.imageId ? project.images.find((item) => item.id === options.imageId) : undefined) ??
    project.images.find((item) => item.isThumbnail) ??
    project.images[0];
  if (!image) throw new Error('썸네일에 사용할 이미지가 없어요. 먼저 이미지를 올려 주세요.');

  const title =
    options.title?.trim() ||
    project.timeline.overlayTitle?.trim() ||
    project.plan?.youtube.overlayTitle?.trim() ||
    'cute happy music';

  const canvas = createThumbnailCanvas(THUMBNAIL_SIZE.width, THUMBNAIL_SIZE.height);
  const ctx = canvas.getContext('2d');

  // 배경: 16:9 비율 cover 크롭
  const imagePath = store.renameFile(project.id, 'images', image.fileName);
  const bytes = await readFile(imagePath);
  const bg = await loadImage(bytes);
  drawCover(ctx, bg, THUMBNAIL_SIZE.width, THUMBNAIL_SIZE.height);

  // 가독성을 위한 상단 부드러운 그라데이션
  const topGradient = ctx.createLinearGradient(0, 0, 0, THUMBNAIL_SIZE.height * 0.5);
  topGradient.addColorStop(0, 'rgba(255,255,255,0.34)');
  topGradient.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = topGradient;
  ctx.fillRect(0, 0, THUMBNAIL_SIZE.width, THUMBNAIL_SIZE.height * 0.5);

  // 파스텔 음표 장식
  drawNotes(ctx, THUMBNAIL_SIZE.width, THUMBNAIL_SIZE.height);

  // 상단 타이틀 (크림 옐로우 + 둥근 외곽선)
  drawOverlayTitle(ctx, title, THUMBNAIL_SIZE.width);

  // 우측 하단 길이 배지
  if (options.durationLabel) {
    drawDurationBadge(ctx, options.durationLabel, THUMBNAIL_SIZE.width, THUMBNAIL_SIZE.height);
  }

  const png = canvas.toBuffer('image/png');
  const outputsDir = store.outputsDir(project.id);
  const fileName = 'thumbnail.png';
  const filePath = join(outputsDir, fileName);
  await writeFile(filePath, png);
  return { png, fileName, filePath };
}

function drawCover(
  ctx: ReturnType<ReturnType<typeof createThumbnailCanvas>['getContext']>,
  image: Awaited<ReturnType<typeof loadImage>>,
  width: number,
  height: number
): void {
  const scale = Math.max(width / image.width, height / image.height);
  const drawWidth = image.width * scale;
  const drawHeight = image.height * scale;
  const offsetX = (width - drawWidth) / 2;
  const offsetY = (height - drawHeight) / 2;
  ctx.fillStyle = '#fdf6e3';
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(image, offsetX, offsetY, drawWidth, drawHeight);
}

function drawNotes(
  ctx: ReturnType<ReturnType<typeof createThumbnailCanvas>['getContext']>,
  width: number,
  height: number
): void {
  const notes = [
    { x: width * 0.06, y: height * 0.62, size: 84, color: '#ffb3c7', rot: -0.22 },
    { x: width * 0.91, y: height * 0.34, size: 76, color: '#a8d8ff', rot: 0.2 },
    { x: width * 0.84, y: height * 0.78, size: 64, color: '#ffe08a', rot: -0.12 },
    { x: width * 0.12, y: height * 0.86, size: 58, color: '#b8f0c6', rot: 0.16 },
    { x: width * 0.76, y: height * 0.58, size: 50, color: '#d9c2ff', rot: 0.1 },
  ];
  for (let i = 0; i < notes.length; i += 1) {
    const note = notes[i];
    ctx.save();
    ctx.translate(note.x, note.y);
    ctx.rotate(note.rot);
    ctx.font = `bold ${note.size}px "Segoe UI Symbol", "Apple Symbols", "Noto Sans Symbols", sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineWidth = Math.max(4, note.size * 0.09);
    ctx.strokeStyle = 'rgba(255,255,255,0.92)';
    ctx.strokeText(ACCENT_NOTES[i % ACCENT_NOTES.length], 0, 0);
    ctx.fillStyle = note.color;
    ctx.fillText(ACCENT_NOTES[i % ACCENT_NOTES.length], 0, 0);
    ctx.restore();
  }
}

function drawOverlayTitle(
  ctx: ReturnType<ReturnType<typeof createThumbnailCanvas>['getContext']>,
  title: string,
  width: number
): void {
  const maxWidth = width * 0.84;
  let fontSize = 108;
  let text = title;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  // 폰트 크기를 줄여가며 폭에 맞춘다
  for (; fontSize >= 44; fontSize -= 4) {
    ctx.font = `900 ${fontSize}px "Arial Rounded MT Bold", "Nunito", "Segoe UI", "Apple SD Gothic Neo", "Malgun Gothic", sans-serif`;
    const measured = ctx.measureText(text).width;
    if (measured <= maxWidth) break;
  }
  const y = Math.max(fontSize * 0.55 + 18, 118);
  ctx.lineJoin = 'round';
  ctx.miterLimit = 2;
  ctx.lineWidth = Math.max(10, fontSize * 0.16);
  ctx.strokeStyle = TITLE_STROKE;
  ctx.strokeText(text, width / 2, y);
  ctx.lineWidth = Math.max(4, fontSize * 0.06);
  ctx.strokeStyle = '#fffdf5';
  ctx.strokeText(text, width / 2, y);
  ctx.fillStyle = TITLE_COLOR;
  ctx.fillText(text, width / 2, y);
  void text;
}

function drawDurationBadge(
  ctx: ReturnType<ReturnType<typeof createThumbnailCanvas>['getContext']>,
  label: string,
  width: number,
  height: number
): void {
  const fontSize = 40;
  ctx.font = `800 ${fontSize}px "Segoe UI", "Apple SD Gothic Neo", "Malgun Gothic", sans-serif`;
  const textWidth = ctx.measureText(label).width;
  const paddingX = 22;
  const badgeWidth = textWidth + paddingX * 2;
  const badgeHeight = fontSize + 24;
  const x = width - badgeWidth - 34;
  const y = height - badgeHeight - 30;
  ctx.fillStyle = 'rgba(25, 31, 40, 0.82)';
  roundedRect(ctx, x, y, badgeWidth, badgeHeight, 16);
  ctx.fill();
  ctx.fillStyle = '#ffffff';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, x + badgeWidth / 2, y + badgeHeight / 2 + 1);
}

function roundedRect(
  ctx: ReturnType<ReturnType<typeof createThumbnailCanvas>['getContext']>,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number
): void {
  const r = Math.min(radius, width / 2, height / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + width, y, x + width, y + height, r);
  ctx.arcTo(x + width, y + height, x, y + height, r);
  ctx.arcTo(x, y + height, x, y, r);
  ctx.arcTo(x, y, x + width, y, r);
  ctx.closePath();
}

export function defaultDurationLabel(durationSec: number): string {
  if (!Number.isFinite(durationSec) || durationSec <= 0) return '';
  const rounded = Math.round(durationSec);
  const hours = Math.floor(rounded / 3600);
  const minutes = Math.floor((rounded % 3600) / 60);
  const seconds = rounded % 60;
  const pad = (v: number) => String(v).padStart(2, '0');
  return hours > 0 ? `${hours}:${pad(minutes)}:${pad(seconds)}` : `${minutes}:${pad(seconds)}`;
}

export { formatDurationKo };
