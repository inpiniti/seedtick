// 렌더용 프레임 합성 — 업로드 이미지를 영상 해상도(16:9)로 cover 크롭하고 상단 타이틀 오버레이를 얹는다.
// FFmpeg drawtext의 폰트 의존성을 피하기 위해 @napi-rs/canvas로 미리 PNG 프레임을 만든다.

import { createCanvas, loadImage } from '@napi-rs/canvas';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const TITLE_COLOR = '#fff6d6';
const TITLE_STROKE = '#6b4a2b';

export interface ComposeFrameOptions {
  imagePath: string;
  outputPath: string;
  width: number;
  height: number;
  /** 빈 문자열이면 타이틀을 그리지 않는다 */
  title: string;
}

export async function composeFrame(options: ComposeFrameOptions): Promise<void> {
  const { imagePath, outputPath, width, height } = options;
  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext('2d');

  const bytes = await readFile(imagePath);
  const image = await loadImage(bytes);

  // cover 크롭
  const scale = Math.max(width / image.width, height / image.height);
  const drawWidth = image.width * scale;
  const drawHeight = image.height * scale;
  const offsetX = (width - drawWidth) / 2;
  const offsetY = (height - drawHeight) / 2;
  ctx.fillStyle = '#fdf6e3';
  ctx.fillRect(0, 0, width, height);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(image, offsetX, offsetY, drawWidth, drawHeight);

  const title = options.title.trim();
  if (title) {
    // 상단 가독성용 부드러운 밝은 그라데이션
    const gradient = ctx.createLinearGradient(0, 0, 0, height * 0.34);
    gradient.addColorStop(0, 'rgba(255,255,255,0.26)');
    gradient.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, width, height * 0.34);

    const baseSize = Math.round(height * 0.1);
    const maxWidth = width * 0.84;
    let fontSize = baseSize;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (; fontSize >= 28; fontSize -= 2) {
      ctx.font = `900 ${fontSize}px "Arial Rounded MT Bold", "Nunito", "Segoe UI", "Apple SD Gothic Neo", "Malgun Gothic", sans-serif`;
      if (ctx.measureText(title).width <= maxWidth) break;
    }
    const y = Math.max(fontSize * 0.55 + height * 0.03, height * 0.11);
    ctx.lineJoin = 'round';
    ctx.miterLimit = 2;
    ctx.lineWidth = Math.max(8, fontSize * 0.16);
    ctx.strokeStyle = TITLE_STROKE;
    ctx.strokeText(title, width / 2, y);
    ctx.lineWidth = Math.max(3, fontSize * 0.06);
    ctx.strokeStyle = '#fffdf5';
    ctx.strokeText(title, width / 2, y);
    ctx.fillStyle = TITLE_COLOR;
    ctx.fillText(title, width / 2, y);
  }

  await writeFile(outputPath, canvas.toBuffer('image/png'));
}

/** 프레임 캐시 경로 */
export function frameCachePath(workDir: string, imageId: string, width: number, height: number, withTitle: boolean): string {
  return join(workDir, `frame-${imageId}-${width}x${height}${withTitle ? '-title' : ''}.png`);
}
