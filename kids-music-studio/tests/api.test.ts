import { afterEach, describe, expect, test } from 'bun:test';
import { createCanvas } from '@napi-rs/canvas';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApiHandler, createServices } from '../src/server/app.ts';
import { loadServerEnv } from '../src/server/config/env.ts';
import { buildYoutubePack, buildUploadPackText } from '../src/server/domain/youtube/YoutubePack.ts';
import type { Project } from '../src/shared/types.ts';

const tempDirs: string[] = [];

function makeEnv() {
  const dir = mkdtempSync(join(tmpdir(), 'kids-music-test-'));
  tempDirs.push(dir);
  return loadServerEnv({ KIDS_DATA_DIR: dir, REPORTIST_AI_GATEWAY_SECRET: '' }, dir);
}

function makePng(width: number, height: number): Uint8Array<ArrayBuffer> {
  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#bfe3ff';
  ctx.fillRect(0, 0, width, height);
  const buffer = canvas.toBuffer('image/png');
  return new Uint8Array(buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength) as ArrayBuffer);
}

async function call(handler: (request: Request) => Promise<Response>, path: string, init?: RequestInit) {
  const response = await handler(new Request(`http://local${path}`, init));
  const text = await response.text();
  let body: unknown = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = text;
  }
  return { status: response.status, body: body as any, response };
}

function jsonInit(method: string, body: unknown): RequestInit {
  return { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) };
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('kids-music-studio API', () => {
  test('health, system, project create/list/get/patch/delete', async () => {
    const env = makeEnv();
    const handler = createApiHandler({ env });

    const health = await call(handler, '/api/health');
    expect(health.status).toBe(200);

    const system = await call(handler, '/api/system');
    expect(system.status).toBe(200);
    expect(system.body.gatewayConfigured).toBe(false);
    expect(typeof system.body.ffmpeg.available).toBe('boolean');

    const created = await call(handler, '/api/projects', jsonInit('POST', { name: '테스트' }));
    expect(created.status).toBe(201);
    const id = created.body.project.id;

    const list = await call(handler, '/api/projects');
    expect(list.body.projects).toHaveLength(1);

    const patched = await call(
      handler,
      `/api/projects/${id}`,
      jsonInit('PATCH', {
        themeKo: '바다 음악',
        timeline: { loopMode: 'repeat', repeatCount: 5, beatsPerSlide: 8, crossfadeSec: 2, showOverlay: false },
        output: { resolution: '720p', crf: 24 },
      })
    );
    expect(patched.status).toBe(200);
    expect(patched.body.project.timeline.loopMode).toBe('repeat');
    expect(patched.body.project.timeline.repeatCount).toBe(5);
    expect(patched.body.project.output.resolution).toBe('720p');

    const removed = await call(handler, `/api/projects/${id}`, { method: 'DELETE' });
    expect(removed.status).toBe(200);
    const missing = await call(handler, `/api/projects/${id}`);
    expect(missing.status).toBe(404);
  });

  test('plan falls back without gateway secret', async () => {
    const env = makeEnv();
    const handler = createApiHandler({ env });
    const created = await call(handler, '/api/projects', jsonInit('POST', {}));
    const id = created.body.project.id;
    const planned = await call(handler, `/api/projects/${id}/plan`, jsonInit('POST', { themeKo: '숲속 음악회', trackCount: 5, sceneCount: 5 }));
    expect(planned.status).toBe(200);
    expect(planned.body.plan.source).toBe('fallback');
    expect(planned.body.project.tracks).toHaveLength(5);
    expect(planned.body.project.themeKo).toBe('숲속 음악회');
  });

  test('image upload (multipart), reorder, thumbnail, delete', async () => {
    const env = makeEnv();
    const handler = createApiHandler({ env });
    const created = await call(handler, '/api/projects', jsonInit('POST', {}));
    const id = created.body.project.id;

    const form = new FormData();
    form.append('files', new File([makePng(1920, 1080)], 'scene-a.png', { type: 'image/png' }));
    form.append('files', new File([makePng(1280, 720)], 'scene-b.png', { type: 'image/png' }));
    const uploaded = await call(handler, `/api/projects/${id}/images`, { method: 'POST', body: form });
    expect(uploaded.status).toBe(200);
    expect(uploaded.body.images).toHaveLength(2);
    expect(uploaded.body.images[0].width).toBe(1920);
    expect(uploaded.body.images[0].isThumbnail).toBe(true);

    const [first, second] = uploaded.body.images;
    const reordered = await call(handler, `/api/projects/${id}/images/reorder`, jsonInit('POST', { order: [second.id, first.id] }));
    expect(reordered.status).toBe(200);

    const thumb = await call(handler, `/api/projects/${id}/thumbnail`, jsonInit('POST', { title: 'cute happy music' }));
    expect(thumb.status).toBe(200);
    const thumbFile = await handler(new Request(`http://local${thumb.body.url}`));
    const bytes = new Uint8Array(await thumbFile.arrayBuffer());
    expect(bytes[0]).toBe(0x89);
    expect(bytes[1]).toBe(0x50);

    const deleted = await call(handler, `/api/projects/${id}/images/${first.id}`, { method: 'DELETE' });
    expect(deleted.status).toBe(200);
    const project = await call(handler, `/api/projects/${id}`);
    expect(project.body.project.images).toHaveLength(1);
  });

  test('rejects invalid image uploads and unknown routes', async () => {
    const env = makeEnv();
    const handler = createApiHandler({ env });
    const created = await call(handler, '/api/projects', jsonInit('POST', {}));
    const id = created.body.project.id;

    const bad = await call(handler, `/api/projects/${id}/images`, jsonInit('POST', { dataUrl: 'data:image/png;base64,AAAA' }));
    expect(bad.status).toBe(400);

    const unknown = await call(handler, '/api/nope');
    expect(unknown.status).toBe(404);

    const badId = await call(handler, '/api/projects/BAD%20ID');
    expect(badId.status).toBe(400);
  });

  test('youtube pack includes chapter timestamps from actual tracks', async () => {
    const env = makeEnv();
    const services = createServices({ env });
    const project = services.store.create('팩 테스트');
    services.store.update(project.id, (draft) => {
      draft.themeKo = '바다 음악';
      draft.plan = {
        music: { masterStyleEn: '', tracks: [] },
        images: { masterArtStyleEn: '', scenes: [], geminiGuidePrompt: '' },
        youtube: {
          overlayTitle: 'happy ocean',
          titleCandidates: ['제목 1', '제목 2', '제목 3'],
          descriptionIntroKo: '바다 친구들과 함께하는 음악이에요.',
          tags: ['바다', '키즈'],
          pinnedCommentKo: '즐거운 시간 보내요!',
        },
        source: 'llm',
        generatedAt: new Date().toISOString(),
      };
      draft.tracks = [
        { id: 't1', index: 0, titleKo: '첫 곡', titleEn: 'A', promptEn: 'p', seconds: 10, status: 'done', actualSeconds: 10, bpm: 120, fileName: 'a.mp3' },
        { id: 't2', index: 1, titleKo: '둘째 곡', titleEn: 'B', promptEn: 'p', seconds: 10, status: 'done', actualSeconds: 10, bpm: 120, fileName: 'b.mp3' },
      ];
      draft.timeline = { ...draft.timeline, loopMode: 'repeat', repeatCount: 2, overlayTitle: 'happy ocean' };
    });
    const loaded = services.store.load(project.id) as Project;
    const pack = buildYoutubePack(loaded);
    expect(pack.chapters.length).toBe(4);
    expect(pack.description).toContain('00:00 첫 곡 (1회차)');
    expect(pack.description).toContain('00:08 둘째 곡 (1회차)');
    expect(pack.description).toContain('00:18 첫 곡 (2회차)');
    expect(pack.durationLabel).toBe('00:37');
    const text = buildUploadPackText(loaded, pack);
    expect(text).toContain('## 제목 후보');
    expect(text).toContain('happy ocean');
  });
});
