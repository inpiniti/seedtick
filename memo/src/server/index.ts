// M2 로컬 BFF — GATEWAY_SECRET은 서버에만 두고 브라우저에 절대 노출하지 않는다.
// 설계 근거: docs/architecture.md 7~8절, docs/roadmap.md M2.

import { join } from 'node:path';
import { Elysia } from 'elysia';
import { categoryTree, findCategoryByName, suggestMergeTargets } from '../core/categories.ts';
import { Gateway, type GatewayClient, gatewayConfigFromEnv } from '../core/gateway.ts';
import { lookupSecret } from '../core/masker.ts';
import {
  type CategoryChange,
  type VocabChange,
  buildCategoryPatch,
  buildClassifyPatch,
  buildEditPatch,
  buildLinkPatch,
  buildMergePatch,
  buildStatusPatch,
  buildTagPatch,
  buildVocabPatch,
  commitPatch,
  suggestTagMerges,
} from '../core/patcher.ts';
import {
  clearRenderCache,
  renderBriefing,
  renderDefault,
  renderKnowledge,
} from '../core/renderer.ts';
import { findNodes, findSimilar } from '../core/retriever.ts';
import type { RelationType } from '../core/schemas.ts';
import {
  buildUndoPatch,
  ensureMigrated,
  readConfirmedPatches,
  readGraph,
  readVault,
  replay,
  resolveDataDir,
} from '../core/store.ts';
import {
  answerDraft,
  commitDraft,
  mergeDraft,
  pendingEvents,
  retryPending,
  startDraft,
} from '../core/workflow.ts';

export interface ServerOptions {
  port?: number;
  hostname?: string;
  dataDir?: string;
}

interface PreviewBody {
  text?: string;
  quick?: boolean;
  draftId?: string;
  mergeInto?: string;
  answers?: Array<{ id: string; answer: string }>;
}

interface ApproveBody {
  draftId?: string;
}

interface NodeActionBody {
  content?: string;
  add?: string[];
  remove?: string[];
  to?: string;
  type?: RelationType;
  status?: 'done' | 'open' | 'archived';
}

interface TextBody {
  text?: string;
}

interface MergeBody {
  content?: string;
}

interface VocabBody extends VocabChange {}

interface RetryBody {
  eventId?: string;
}

const publicDir = join(import.meta.dir, 'public');

function staticFile(name: string, contentType: string): Response {
  return new Response(Bun.file(join(publicDir, name)), {
    headers: { 'Content-Type': contentType },
  });
}

function parseTags(value: string | undefined): string[] {
  if (!value) return [];
  return value
    .split(',')
    .map((tag) => tag.trim())
    .filter(Boolean);
}

function searchMarkdown(graph: Awaited<ReturnType<typeof readGraph>>, query: string): string {
  const nodes = findNodes(graph, query);
  if (nodes.length === 0) return '찾는 지식이 없어요. 다른 단어로 검색해 보세요.';
  return [
    `# 검색: ${query}`,
    '',
    `**${nodes.length}건**`,
    '',
    ...nodes.map(
      (node) =>
        `- **${node.title || node.content.split('\n')[0]}** · \`${node.id}\`  \n  ${node.summary || node.content.slice(0, 160)}`
    ),
  ].join('\n');
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function createServer(options: ServerOptions = {}) {
  const dataDir = options.dataDir ?? resolveDataDir();
  let gateway: GatewayClient | null = null;
  const ai = (): GatewayClient => {
    if (!gateway) gateway = new Gateway(gatewayConfigFromEnv());
    return gateway;
  };

  return new Elysia()
    .get('/', () => staticFile('index.html', 'text/html; charset=utf-8'))
    .get('/app.js', () => staticFile('app.js', 'text/javascript; charset=utf-8'))
    .get('/styles.css', () => staticFile('styles.css', 'text/css; charset=utf-8'))
    .get('/api/health', () => ({ ok: true }))
    .get('/api/graph', async () => ({ graph: await readGraph(dataDir) }))
    .get('/api/categories', async () => {
      const graph = await readGraph(dataDir);
      return { tree: categoryTree(graph), categories: graph.categories };
    })
    .get('/api/knowledge', async ({ query }) => {
      const graph = await readGraph(dataDir);
      const category = query.category
        ? (findCategoryByName(graph, query.category) ??
          (graph.categories[query.category] ? graph.categories[query.category] : undefined))
        : undefined;
      const markdown = query.q
        ? searchMarkdown(graph, query.q)
        : renderKnowledge(graph, category?.id, { includeDescendants: query.descendants !== '0' });
      return { markdown, categoryId: category?.id ?? null };
    })
    .get('/api/view', async ({ query, set }) => {
      try {
        const tags = parseTags(query.tags);
        if (tags.length > 0) return { markdown: renderDefault(await readGraph(dataDir), tags) };
        return { markdown: renderKnowledge(await readGraph(dataDir), query.category) };
      } catch (error) {
        set.status = 400;
        return { error: errorMessage(error) };
      }
    })
    .get('/api/briefing', async ({ query, set }) => {
      try {
        const result = await renderBriefing({
          graph: await readGraph(dataDir),
          tags: parseTags(query.tags),
          gateway: ai(),
          dataDir,
        });
        return result;
      } catch (error) {
        set.status = 502;
        return { error: errorMessage(error) };
      }
    })
    .post('/api/memo/preview', async ({ body, set }) => {
      try {
        const input = body as PreviewBody;
        if (!input.text && !input.draftId) {
          set.status = 400;
          return { error: '메모 내용을 입력해 주세요.' };
        }
        const deps = { dataDir, gateway: ai() };
        const draft =
          input.draftId && input.mergeInto
            ? await mergeDraft(input.draftId, input.mergeInto, deps)
            : input.draftId
              ? await answerDraft(input.draftId, input.answers ?? [], deps)
              : await startDraft(input.text ?? '', deps, {
                  quick: Boolean(input.quick),
                  mergeInto: input.mergeInto,
                });
        return {
          draftId: draft.draftId,
          status: draft.status,
          similar: draft.similar,
          questions: draft.questions,
          maskedText: draft.maskedText,
          secretRefs: draft.secretRefs,
          reason: draft.reason,
          diff: draft.diff,
          warnings: draft.warnings,
          patchId: draft.patch?.patchId ?? null,
        };
      } catch (error) {
        set.status = 502;
        return { error: errorMessage(error) };
      }
    })
    .post('/api/memo/approve', async ({ body, set }) => {
      try {
        const input = body as ApproveBody;
        if (!input.draftId) {
          set.status = 400;
          return { error: '승인할 메모를 찾을 수 없어요.' };
        }
        const patch = await commitDraft(input.draftId, { dataDir, gateway: ai() });
        return { patchId: patch.patchId, graph: await readGraph(dataDir) };
      } catch (error) {
        set.status = 400;
        return { error: errorMessage(error) };
      }
    })
    .get('/api/pending', async () => ({ events: await pendingEvents(dataDir) }))
    .post('/api/retry', async ({ body, set }) => {
      try {
        const input = body as RetryBody;
        const pending = await pendingEvents(dataDir);
        const event = input.eventId
          ? pending.find((item) => item.eventId === input.eventId)
          : pending[0];
        if (!event) {
          set.status = 400;
          return {
            error: event === undefined ? '보류 메모가 없어요.' : '해당 보류 메모를 찾을 수 없어요.',
          };
        }
        const draft = await retryPending(event.eventId, { dataDir, gateway: ai() });
        return {
          draftId: draft.draftId,
          status: draft.status,
          diff: draft.diff,
          reason: draft.reason,
          patchId: draft.patch?.patchId ?? null,
        };
      } catch (error) {
        set.status = 502;
        return { error: errorMessage(error) };
      }
    })
    .post('/api/nodes/:id/done', async ({ params, set }) => {
      try {
        const patch = buildStatusPatch(await readGraph(dataDir), params.id, 'done');
        await commitPatch(patch, dataDir);
        return { ok: true };
      } catch (error) {
        set.status = 400;
        return { error: errorMessage(error) };
      }
    })
    .post('/api/nodes/:id/archive', async ({ params, set }) => {
      try {
        const patch = buildStatusPatch(await readGraph(dataDir), params.id, 'archived');
        await commitPatch(patch, dataDir);
        return { ok: true };
      } catch (error) {
        set.status = 400;
        return { error: errorMessage(error) };
      }
    })
    .post('/api/nodes/:id/edit', async ({ params, body, set }) => {
      try {
        const content = (body as NodeActionBody).content?.trim();
        if (!content) {
          set.status = 400;
          return { error: '새 내용을 입력해 주세요.' };
        }
        await commitPatch(buildEditPatch(await readGraph(dataDir), params.id, content), dataDir);
        return { ok: true };
      } catch (error) {
        set.status = 400;
        return { error: errorMessage(error) };
      }
    })
    .post('/api/nodes/:id/tag', async ({ params, body, set }) => {
      try {
        const input = body as NodeActionBody;
        await commitPatch(
          buildTagPatch(await readGraph(dataDir), params.id, input.add ?? [], input.remove ?? []),
          dataDir
        );
        return { ok: true };
      } catch (error) {
        set.status = 400;
        return { error: errorMessage(error) };
      }
    })
    .post('/api/nodes/:id/link', async ({ params, body, set }) => {
      try {
        const input = body as NodeActionBody;
        if (!input.to) {
          set.status = 400;
          return { error: '연결할 노드를 지정해 주세요.' };
        }
        await commitPatch(
          buildLinkPatch(await readGraph(dataDir), params.id, input.to, input.type ?? 'references'),
          dataDir
        );
        return { ok: true };
      } catch (error) {
        set.status = 400;
        return { error: errorMessage(error) };
      }
    })
    .post('/api/undo', async ({ set }) => {
      try {
        const graph = await readGraph(dataDir);
        const patch = buildUndoPatch(await readConfirmedPatches(dataDir), graph);
        if (!patch) {
          set.status = 400;
          return { error: '되돌릴 변경이 없어요.' };
        }
        await commitPatch(patch, dataDir);
        return { ok: true };
      } catch (error) {
        set.status = 400;
        return { error: errorMessage(error) };
      }
    })
    .post('/api/replay', async () => {
      const result = await replay(dataDir);
      return { patches: result.patches, graph: result.graph };
    })
    .get('/api/find', async ({ query }) => ({
      nodes: findNodes(await readGraph(dataDir), query.q ?? ''),
    }))
    .post('/api/similar', async ({ body }) => ({
      items: findSimilar(await readGraph(dataDir), (body as TextBody).text ?? ''),
    }))
    .get('/api/secret/:ref', async ({ params, set }) => {
      const value = lookupSecret(await readVault(dataDir), params.ref);
      if (value === null) {
        set.status = 404;
        return { error: '해당 별칭을 찾을 수 없어요.' };
      }
      return { value };
    })
    .get('/api/tags', async () => {
      const graph = await readGraph(dataDir);
      return { tags: graph.tags, mergeSuggestions: suggestTagMerges(graph) };
    })
    .post('/api/tags', async ({ body, set }) => {
      try {
        const input = body as VocabBody;
        if (!input.type || !input.name) {
          set.status = 400;
          return { error: '태그 사전 변경 내용을 확인해 주세요.' };
        }
        await commitPatch(buildVocabPatch(await readGraph(dataDir), input), dataDir);
        return { ok: true };
      } catch (error) {
        set.status = 400;
        return { error: errorMessage(error) };
      }
    })
    .post('/api/categories', async ({ body, set }) => {
      try {
        const input = body as CategoryChange;
        if (!input.type || (!input.name && input.type !== 'reclassify')) {
          set.status = 400;
          return { error: '카테고리 변경 내용을 확인해 주세요.' };
        }
        await commitPatch(buildCategoryPatch(await readGraph(dataDir), input), dataDir);
        return { ok: true };
      } catch (error) {
        set.status = 400;
        return { error: errorMessage(error) };
      }
    })
    .post('/api/nodes/:id/classify', async ({ params, body, set }) => {
      try {
        const kind = (body as { kind?: string }).kind;
        if (kind !== 'note' && kind !== 'task' && kind !== 'credential') {
          set.status = 400;
          return { error: '지식/할일/계정정보 중에서 골라 주세요.' };
        }
        await commitPatch(buildClassifyPatch(await readGraph(dataDir), params.id, kind), dataDir);
        return { ok: true };
      } catch (error) {
        set.status = 400;
        return { error: errorMessage(error) };
      }
    })
    .post('/api/nodes/:id/merge', async ({ params, body, set }) => {
      try {
        const content = (body as MergeBody).content?.trim();
        if (!content) {
          set.status = 400;
          return { error: '병합할 내용을 입력해 주세요.' };
        }
        const patch = buildMergePatch(await readGraph(dataDir), params.id, content);
        await commitPatch(patch, dataDir);
        return { ok: true, patchId: patch.patchId };
      } catch (error) {
        set.status = 400;
        return { error: errorMessage(error) };
      }
    })
    .get('/api/merge-suggestions', async ({ query }) => ({
      items: suggestMergeTargets(await readGraph(dataDir), query.q ?? '', 5),
    }))
    .get('/api/relations/:id', async ({ params }) => {
      const graph = await readGraph(dataDir);
      const outgoing = graph.nodes[params.id]?.relations ?? [];
      const incoming = Object.values(graph.nodes)
        .filter((node) => node.relations.some((rel) => rel.target === params.id))
        .map((node) => ({
          id: node.id,
          relations: node.relations.filter((rel) => rel.target === params.id),
        }));
      return { outgoing, incoming };
    })
    .post('/api/cache/clear', async () => {
      await clearRenderCache(dataDir);
      return { ok: true };
    });
}

export async function startServer(options: ServerOptions = {}): Promise<void> {
  await ensureMigrated(options.dataDir ?? resolveDataDir());
  const app = createServer(options);
  const hostname = options.hostname ?? process.env.MEMO_HOST ?? '127.0.0.1';
  const port = options.port ?? Number(process.env.MEMO_PORT ?? 8787);
  app.listen({ hostname, port });
  process.stdout.write(`memo 서버를 열었어요: http://${hostname}:${port}\n`);
}

if (import.meta.main) {
  await startServer();
}
