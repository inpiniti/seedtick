// ImageService — 사용자가 Gemini 등에서 만든 이미지를 업로드/붙여넣기로 받아 프로젝트에 저장한다.
// 파일은 data/projects/<id>/images/ 에 원본 그대로 저장하고, 크기·대표(썸네일) 이미지 여부를 project.json에 기록한다.

import { randomBytes } from 'node:crypto';
import { readFile, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { MAX_IMAGE_UPLOAD_BYTES } from '../../../shared/presets.ts';
import type { ImageAsset } from '../../../shared/types.ts';
import type { EventBus } from '../project/EventBus.ts';
import { ProjectNotFoundError, type ProjectStore } from '../project/ProjectStore.ts';

export interface SaveImageInput {
  bytes: Uint8Array;
  originalName?: string;
  labelKo?: string;
  promptEn?: string;
  mimeType?: string;
}

export interface SaveImageResult {
  image: ImageAsset;
  skipped?: boolean;
  reason?: string;
}

const ALLOWED_MIME: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
  bmp: 'image/bmp',
};

function detectExtension(bytes: Uint8Array, mimeType?: string): string | null {
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    return 'png';
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'jpg';
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
    bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50
  ) {
    return 'webp';
  }
  if (bytes.length >= 6 && bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46) return 'gif';
  if (bytes.length >= 2 && bytes[0] === 0x42 && bytes[1] === 0x4d) return 'bmp';
  if (mimeType) {
    const subtype = mimeType.split('/')[1]?.toLowerCase() ?? '';
    if (ALLOWED_MIME[subtype]) return subtype;
  }
  return null;
}

/** PNG/JPEG/WebP/GIF/BMP 이미지를 해석해 실제 크기를 돌려준다. 지원하지 않으면 null */
export async function readImageSize(bytes: Uint8Array): Promise<{ width: number; height: number } | null> {
  try {
    const image = await loadImage(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength));
    return { width: image.width, height: image.height };
  } catch {
    return null;
  }
}

export class ImageService {
  constructor(
    private readonly store: ProjectStore,
    private readonly bus: EventBus
  ) {}

  async addImage(projectId: string, input: SaveImageInput): Promise<SaveImageResult> {
    if (input.bytes.byteLength === 0) {
      return { image: emptyAsset(), skipped: true, reason: '빈 이미지 파일이에요.' };
    }
    if (input.bytes.byteLength > MAX_IMAGE_UPLOAD_BYTES) {
      return { image: emptyAsset(), skipped: true, reason: '이미지는 20MB 이하만 올릴 수 있어요.' };
    }
    const extension = detectExtension(input.bytes, input.mimeType);
    if (!extension) {
      return { image: emptyAsset(), skipped: true, reason: 'PNG, JPEG, WebP 이미지 파일만 올릴 수 있어요.' };
    }
    const size = await readImageSize(input.bytes);
    if (!size) {
      return { image: emptyAsset(), skipped: true, reason: '이미지를 읽을 수 없어요.' };
    }

    const project = this.store.load(projectId);
    const index = project.images.length;
    const fileName = `scene-${String(index + 1).padStart(2, '0')}-${randomBytes(3).toString('hex')}.${extension}`;
    const filePath = join(this.store.imagesDir(projectId), fileName);
    await writeFile(filePath, input.bytes);

    const asset: ImageAsset = {
      id: `image-${index + 1}-${randomBytes(3).toString('hex')}`,
      fileName,
      originalName: input.originalName,
      labelKo: input.labelKo?.trim() || `장면 ${index + 1}`,
      promptEn: input.promptEn?.trim() || '',
      width: size.width,
      height: size.height,
      isThumbnail: index === 0 && !project.images.some((image) => image.isThumbnail),
      createdAt: new Date().toISOString(),
      clip: null,
    };

    this.store.update(projectId, (draft) => {
      // 혹시 이전 세션 도중 남아 있는 파일과 충돌하지 않도록 그냥 추가한다.
      draft.images.push(asset);
    });
    this.emit(projectId);
    return { image: asset };
  }

  async removeImage(projectId: string, imageId: string): Promise<boolean> {
    let removed: ImageAsset | null = null;
    this.store.update(projectId, (draft) => {
      const target = draft.images.find((image) => image.id === imageId);
      if (!target) return;
      removed = target;
      draft.images = draft.images.filter((image) => image.id !== imageId);
      if (target.isThumbnail && draft.images.length > 0) {
        draft.images[0].isThumbnail = true;
      }
    });
    if (!removed) return false;
    const asset = removed as ImageAsset;
    await this.removeFile(projectId, 'images', asset.fileName);
    if (asset.clip?.fileName) await this.removeFile(projectId, 'clips', asset.clip.fileName);
    this.emit(projectId);
    return true;
  }

  updateImage(
    projectId: string,
    imageId: string,
    patch: { labelKo?: string; promptEn?: string; isThumbnail?: boolean }
  ): ImageAsset | null {
    let updated: ImageAsset | null = null;
    this.store.update(projectId, (draft) => {
      const target = draft.images.find((image) => image.id === imageId);
      if (!target) return;
      if (typeof patch.labelKo === 'string') target.labelKo = patch.labelKo.trim() || target.labelKo;
      if (typeof patch.promptEn === 'string') target.promptEn = patch.promptEn.trim();
      if (patch.isThumbnail === true) {
        for (const image of draft.images) image.isThumbnail = image.id === imageId;
      }
      updated = target;
    });
    this.emit(projectId);
    return updated;
  }

  reorder(projectId: string, order: string[]): void {
    this.store.update(projectId, (draft) => {
      const byId = new Map(draft.images.map((image) => [image.id, image]));
      const next: ImageAsset[] = [];
      for (const id of order) {
        const image = byId.get(id);
        if (image && !next.includes(image)) next.push(image);
      }
      for (const image of draft.images) {
        if (!next.includes(image)) next.push(image);
      }
      draft.images = next;
    });
    this.emit(projectId);
  }

  setClip(projectId: string, imageId: string, clip: ImageAsset['clip']): ImageAsset | null {
    let updated: ImageAsset | null = null;
    this.store.update(projectId, (draft) => {
      const target = draft.images.find((image) => image.id === imageId);
      if (!target) return;
      target.clip = clip;
      updated = target;
    });
    this.emit(projectId);
    return updated;
  }

  /** 업로드된 이미지를 data URL로 읽는다(영상 루프 생성용). */
  async readImageAsDataUrl(projectId: string, imageId: string): Promise<{ dataUrl: string; mimeType: string } | null> {
    const project = this.store.load(projectId);
    const image = project.images.find((item) => item.id === imageId);
    if (!image) return null;
    const filePath = this.store.renameFile(projectId, 'images', image.fileName);
    const bytes = await readFile(filePath);
    const ext = image.fileName.split('.').pop()?.toLowerCase() ?? 'png';
    const mime = ALLOWED_MIME[ext] ?? 'image/png';
    return { dataUrl: `data:${mime};base64,${bytes.toString('base64')}`, mimeType: mime };
  }

  async removeFile(projectId: string, subdir: 'images' | 'clips' | 'audio', fileName: string): Promise<void> {
    try {
      await unlink(this.store.renameFile(projectId, subdir, fileName));
    } catch {
      // 이미 삭제됨
    }
  }

  private emit(projectId: string): void {
    try {
      this.bus.publish(projectId, 'project', this.store.load(projectId));
    } catch (error) {
      if (!(error instanceof ProjectNotFoundError)) {
        // 이벤트 전송 실패는 무시한다
      }
    }
  }
}

function emptyAsset(): ImageAsset {
  return {
    id: '',
    fileName: '',
    labelKo: '',
    promptEn: '',
    width: 0,
    height: 0,
    isThumbnail: false,
    createdAt: new Date().toISOString(),
    clip: null,
  };
}

/** 1280×720 썸네일 합성용 캔버스 헬퍼 (서버에서 @napi-rs/canvas로 렌더) */
export function createThumbnailCanvas(width: number, height: number) {
  return createCanvas(width, height);
}

export async function loadImageFromFile(filePath: string) {
  return loadImage(filePath);
}
