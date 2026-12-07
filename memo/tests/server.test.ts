import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ensureStore } from '../src/core/store.ts';
import { createServer } from '../src/server/index.ts';

let dataDir: string;
let app: ReturnType<typeof createServer>;

beforeEach(async () => {
  dataDir = await mkdtemp(join(tmpdir(), 'memo-server-'));
  await ensureStore(dataDir);
  app = createServer({ dataDir });
});

afterEach(async () => {
  await rm(dataDir, { recursive: true, force: true });
});

function request(path: string, init?: RequestInit): Promise<Response> {
  return app.handle(new Request(`http://127.0.0.1${path}`, init));
}

describe('로컬 BFF', () => {
  it('웹 UI와 헬스체크를 제공한다', async () => {
    const health = await request('/api/health');
    expect(await health.json()).toEqual({ ok: true });
    const page = await request('/');
    expect(page.status).toBe(200);
    expect(await page.text()).toContain('memo');
  });

  it('그래프·기본 뷰·태그 사전을 읽는다', async () => {
    expect((await (await request('/api/graph')).json()).graph.nodes).toEqual({});
    const view = await (await request('/api/view')).json();
    expect(view.markdown).toContain('아직 메모가 없어요');
    const tags = await (await request('/api/tags')).json();
    expect(tags.tags['남은 할일'].aliases).toContain('할일');
  });

  it('내용 없는 미리보기와 되돌리기는 안내를 반환한다', async () => {
    const preview = await request('/api/memo/preview', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    expect(preview.status).toBe(400);
    const undo = await request('/api/undo', { method: 'POST' });
    expect(undo.status).toBe(400);
  });

  it('볼트 조회는 별칭이 없으면 404를 반환한다', async () => {
    expect((await request('/api/secret/%40secret_999')).status).toBe(404);
  });

  it('검색과 관계 조회는 LLM 없이 동작한다', async () => {
    expect((await (await request('/api/find?q=없음')).json()).nodes).toEqual([]);
    expect((await (await request('/api/relations/memo_1')).json()).outgoing).toEqual([]);
  });
});
