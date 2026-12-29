import { timingSafeEqual } from 'node:crypto';
import { existsSync, statSync } from 'node:fs';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { Elysia, t } from 'elysia';
import { getAuditReport } from '../../pipeline/src/audit.ts';
import { enabledSources, getSourceConfig } from '../../pipeline/src/registry.ts';
import type {
  DrillMode,
  DrillNextRequest,
  OverrideRequest,
  SubmitRequest,
} from '../../shared/types.ts';
import { config } from './config.ts';
import { countAtoms, getAtomDetail, listAtoms, listDomainNodes } from './db/atoms.ts';
import { searchAtoms } from './db/atoms.ts';
import { getDb } from './db/index.ts';
import { countAllQuestions } from './db/questions.ts';
import { getDueCounts } from './db/reviews.ts';
import {
  getLLMSettingsView,
  getLearningSettings,
  saveLLMConfig,
  saveLearningSettings,
} from './db/settings.ts';
import {
  getIngestJob,
  getSource,
  listDroppedItems,
  listIngestJobs,
  listSources,
} from './db/sources.ts';
import { llmAvailable, pingProvider } from './llm/index.ts';
import { getClinicData } from './services/clinic.ts';
import { getDashboard } from './services/dashboard.ts';
import { nextDrill, overrideCard, submitAnswer } from './services/drill.ts';
import {
  checkAndSyncSources,
  getAutoSyncState,
  isAutoSyncChecking,
  isSourceSyncing,
  syncSourceInBackground,
  syncSourceNow,
} from './services/source-sync.ts';
import {
  type TutorGear,
  getLatestTutorSession,
  getMicroCheck,
  getTutorSession,
  sendTutorMessage,
  submitMicroCheck,
} from './services/tutor.ts';

const analytics = () => {
  const counts = getDueCounts();
  return {
    atoms: countAtoms(),
    questions: countAllQuestions(),
    due: counts.dueCount,
    newAtoms: counts.newCount,
    leeches: counts.leechCount,
    mastered: counts.masteredCount,
  };
};

function jsonError(
  set: { status?: number | string },
  status: number,
  message: string,
  detail?: string
) {
  set.status = status;
  return { error: message, detail };
}

function corsHeaders(): Record<string, string> {
  return {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET,POST,PUT,DELETE,OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Max-Age': '86400',
  };
}

function safeEqual(left: string, right: string): boolean {
  const a = Buffer.from(left, 'utf8');
  const b = Buffer.from(right, 'utf8');
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

/**
 * 선택적 HTTP Basic 인증.
 * KD_AUTH_USER와 KD_AUTH_PASS가 모두 설정된 경우에만 켜진다.
 */
function authEnabled(): boolean {
  return Boolean(config.auth.user && config.auth.pass);
}

function isAuthorized(header: string | null): boolean {
  if (!authEnabled()) return true;
  if (!header?.startsWith('Basic ')) return false;
  const decoded = Buffer.from(header.slice(6).trim(), 'base64').toString('utf8');
  const separator = decoded.indexOf(':');
  if (separator < 0) return false;
  const user = decoded.slice(0, separator);
  const pass = decoded.slice(separator + 1);
  return safeEqual(user, config.auth.user) && safeEqual(pass, config.auth.pass);
}

const AUTH_EXEMPT_PATHS = new Set(['/api/health']);

function contentTypeFor(path: string): string {
  const extension = extname(path).toLowerCase();
  if (extension === '.js') return 'text/javascript; charset=utf-8';
  if (extension === '.css') return 'text/css; charset=utf-8';
  if (extension === '.html') return 'text/html; charset=utf-8';
  if (extension === '.svg') return 'image/svg+xml';
  if (extension === '.json') return 'application/json; charset=utf-8';
  if (extension === '.woff2') return 'font/woff2';
  return 'application/octet-stream';
}

function indexResponse(): Response {
  const index = join(config.webDist, 'index.html');
  if (existsSync(index)) {
    return new Response(Bun.file(index), {
      headers: { 'Content-Type': 'text/html; charset=utf-8' },
    });
  }
  const html = `<!doctype html><html lang="ko"><head><meta charset="utf-8"><title>Knowledge Drill</title>
<style>body{font-family:system-ui,sans-serif;background:#f7f9fc;color:#191f28;display:grid;place-items:center;min-height:100vh;margin:0}main{max-width:560px;padding:32px;background:#fff;border-radius:20px;box-shadow:0 2px 8px rgba(0,0,0,.06)}code{background:#f2f4f6;padding:2px 6px;border-radius:6px}</style></head>
<body><main><h1>Knowledge Drill 서버가 실행 중이에요</h1><p>아직 웹 빌드가 없어요. 개발 모드에서는 <code>bun run dev</code>로 Vite(:4101)를 함께 띄우고, 배포 모드에서는 <code>bun run build</code> 후 다시 실행해 주세요.</p><p>API 상태: <a href="/api/health">/api/health</a></p></main></body></html>`;
  return new Response(html, { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
}

function serveStatic(pathname: string): Response {
  const safe = normalize(decodeURIComponent(pathname)).replace(/^(\.\.[/\\])+/, '');
  const target = resolve(join(config.webDist, safe));
  if (!target.startsWith(resolve(config.webDist) + sep)) return indexResponse();
  if (existsSync(target) && statSync(target).isFile()) {
    return new Response(Bun.file(target), {
      headers: { 'Content-Type': contentTypeFor(target) },
    });
  }
  return indexResponse();
}

function sseSnapshot(): unknown {
  return {
    sources: listSources(),
    jobs: listIngestJobs(12),
    audit: getAuditReport().totals,
    at: new Date().toISOString(),
  };
}

function streamResponse(request: Request): Response {
  const encoder = new TextEncoder();
  let timer: ReturnType<typeof setInterval> | null = null;
  const stream = new ReadableStream({
    start(controller) {
      let closed = false;
      const close = () => {
        if (closed) return;
        closed = true;
        if (timer) clearInterval(timer);
        try {
          controller.close();
        } catch {
          // already closed
        }
      };
      const send = () => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(sseSnapshot())}\n\n`));
        } catch {
          close();
        }
      };
      send();
      timer = setInterval(send, 1500);
      request.signal.addEventListener('abort', close);
    },
    cancel() {
      if (timer) clearInterval(timer);
    },
  });
  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      ...corsHeaders(),
    },
  });
}

function decodeParam(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

export const app = new Elysia()
  .onRequest(({ request, set }) => {
    if (!authEnabled()) return;
    if (request.method === 'OPTIONS') return;
    const { pathname } = new URL(request.url);
    if (AUTH_EXEMPT_PATHS.has(pathname)) return;
    if (isAuthorized(request.headers.get('authorization'))) return;
    set.status = 401;
    set.headers['www-authenticate'] = 'Basic realm="Knowledge Drill", charset="UTF-8"';
    for (const [key, value] of Object.entries(corsHeaders())) {
      set.headers[key.toLowerCase()] = value;
    }
    return { error: '인증이 필요해요.' };
  })
  .onAfterHandle(({ set }) => {
    for (const [key, value] of Object.entries(corsHeaders())) {
      set.headers[key.toLowerCase()] = value;
    }
  })
  .options('/*', () => new Response(null, { status: 204, headers: corsHeaders() }))
  .onError(({ code, error, set }) => {
    if (code === 'NOT_FOUND') {
      set.status = 404;
      return { error: '요청한 경로를 찾지 못했어요.' };
    }
    set.status = 400;
    return {
      error: error instanceof Error ? error.message : String(error),
      code,
    };
  })

  // ── 상태 ──────────────────────────────────────────────
  .get('/api/health', () => ({
    ok: true,
    version: '0.1.0',
    llmAvailable: llmAvailable(),
    stats: analytics(),
    sources: listSources().map((source) => ({
      id: source.id,
      status: source.status,
      atoms: source.stats?.atoms ?? 0,
    })),
    now: new Date().toISOString(),
  }))

  // ── 대시보드 ──────────────────────────────────────────
  .get('/api/dashboard', () => getDashboard())

  // ── 드릴 ─────────────────────────────────────────────
  .post(
    '/api/drill/next',
    async ({ body }) => {
      const request: DrillNextRequest = {
        domain: body?.domain,
        mode: body?.mode as DrillMode | undefined,
        atomId: body?.atomId,
        clinicOnly: body?.clinicOnly,
        count: body?.count,
      };
      return nextDrill(request);
    },
    {
      body: t.Optional(
        t.Object({
          domain: t.Optional(t.String()),
          mode: t.Optional(t.String()),
          atomId: t.Optional(t.String()),
          clinicOnly: t.Optional(t.Boolean()),
          count: t.Optional(t.Number()),
        })
      ),
    }
  )
  .post(
    '/api/drill/submit',
    async ({ body }) => {
      if (!body?.atomId || !body?.questionId || typeof body.answer !== 'string') {
        throw new Error('atomId, questionId, answer가 필요해요.');
      }
      const request: SubmitRequest = {
        atomId: body.atomId,
        questionId: body.questionId,
        answer: body.answer,
        responseMs: body.responseMs ?? 0,
        usedHint: body.usedHint ?? false,
        didNotKnow: body.didNotKnow ?? false,
        selfReportedGuess: body.selfReportedGuess ?? false,
      };
      return submitAnswer(request);
    },
    {
      body: t.Object({
        atomId: t.String(),
        questionId: t.String(),
        answer: t.String(),
        responseMs: t.Optional(t.Number()),
        usedHint: t.Optional(t.Boolean()),
        didNotKnow: t.Optional(t.Boolean()),
        selfReportedGuess: t.Optional(t.Boolean()),
      }),
    }
  )
  .post(
    '/api/drill/override',
    ({ body }) => {
      const request: OverrideRequest = {
        atomId: body.atomId,
        action: body.action as OverrideRequest['action'],
      };
      return overrideCard(request);
    },
    {
      body: t.Object({
        atomId: t.String(),
        action: t.String(),
      }),
    }
  )

  // ── AI 튜터 ──────────────────────────────────────────
  .get('/api/tutor/latest', ({ query, set }) => {
    const session = getLatestTutorSession(query.atomId);
    if (!session) return jsonError(set, 404, '아직 튜터 세션이 없어요.');
    return session;
  })
  .get('/api/tutor/:sessionId', ({ params, set }) => {
    const session = getTutorSession(params.sessionId);
    if (!session) return jsonError(set, 404, '튜터 세션을 찾지 못했어요.');
    return session;
  })
  .post(
    '/api/tutor/:sessionId/message',
    async ({ params, body, set }) => {
      try {
        return await sendTutorMessage(params.sessionId, {
          message: body?.message,
          gear: (body?.gear as TutorGear | undefined) ?? 'free',
        });
      } catch (error) {
        return jsonError(
          set,
          400,
          error instanceof Error ? error.message : '튜터 응답을 만들지 못했어요.'
        );
      }
    },
    {
      body: t.Optional(
        t.Object({
          message: t.Optional(t.String()),
          gear: t.Optional(t.String()),
        })
      ),
    }
  )
  .get('/api/tutor/:sessionId/micro-check', async ({ params, set }) => {
    try {
      return await getMicroCheck(params.sessionId);
    } catch (error) {
      return jsonError(
        set,
        400,
        error instanceof Error ? error.message : '확인 문제를 만들지 못했어요.'
      );
    }
  })
  .post(
    '/api/tutor/:sessionId/micro-check',
    async ({ params, body, set }) => {
      try {
        return await submitMicroCheck(params.sessionId, body.answer);
      } catch (error) {
        return jsonError(
          set,
          400,
          error instanceof Error ? error.message : '확인 문제를 채점하지 못했어요.'
        );
      }
    },
    { body: t.Object({ answer: t.String() }) }
  )

  // ── 지식 백과 ────────────────────────────────────────
  .get('/api/kb/domains', () => listDomainNodes())
  .get('/api/kb/atoms', ({ query }) => {
    const limit = Math.min(Number(query.limit ?? 60), 200);
    const offset = Math.max(0, Number(query.offset ?? 0));
    const atoms = listAtoms({
      domain: query.domain,
      subdomain: query.subdomain,
      quality: query.quality,
      limit,
      offset,
      orderBy: (query.orderBy as 'frequency' | 'title' | 'recent' | undefined) ?? 'frequency',
    });
    return {
      atoms,
      total: countAtoms({ domain: query.domain, quality: query.quality }),
      limit,
      offset,
    };
  })
  .get('/api/kb/search', ({ query }) => {
    const q = (query.q ?? '').trim();
    if (!q) return { results: [] };
    return { results: searchAtoms(q, Math.min(Number(query.limit ?? 30), 80)) };
  })
  .get('/api/kb/atoms/:atomId', ({ params, set }) => {
    const detail = getAtomDetail(params.atomId);
    if (!detail) return jsonError(set, 404, '지식 카드를 찾지 못했어요.');
    return detail;
  })

  // ── 취약 클리닉 ──────────────────────────────────────
  .get('/api/clinic', () => getClinicData())
  .post(
    '/api/clinic/start',
    async ({ body }) =>
      nextDrill({
        clinicOnly: true,
        domain: body?.domain,
        mode: body?.mode as DrillMode | undefined,
      }),
    {
      body: t.Optional(
        t.Object({
          domain: t.Optional(t.String()),
          mode: t.Optional(t.String()),
        })
      ),
    }
  )

  // ── 설정 ─────────────────────────────────────────────
  .get('/api/settings', () => ({
    llm: getLLMSettingsView(),
    learning: getLearningSettings(),
  }))
  .put(
    '/api/settings/llm',
    ({ body, set }) => {
      try {
        saveLLMConfig({
          provider: body.provider as Parameters<typeof saveLLMConfig>[0]['provider'],
          baseUrl: body.baseUrl,
          apiKey: body.apiKey,
          fastModel: body.fastModel,
          smartModel: body.smartModel,
          enabled: body.enabled,
          keepApiKey: body.keepApiKey,
        });
        return { llm: getLLMSettingsView() };
      } catch (error) {
        return jsonError(
          set,
          400,
          error instanceof Error ? error.message : 'LLM 설정을 저장하지 못했어요.'
        );
      }
    },
    {
      body: t.Object({
        provider: t.String(),
        baseUrl: t.Optional(t.String()),
        apiKey: t.Optional(t.String()),
        fastModel: t.Optional(t.String()),
        smartModel: t.Optional(t.String()),
        enabled: t.Optional(t.Boolean()),
        keepApiKey: t.Optional(t.Boolean()),
      }),
    }
  )
  .post('/api/settings/llm/ping', async () => {
    const result = await pingProvider();
    return { ping: result, llm: getLLMSettingsView() };
  })
  .put('/api/settings/learning', ({ body }) => ({ learning: saveLearningSettings(body ?? {}) }), {
    body: t.Optional(
      t.Object({
        dailyNewLimit: t.Optional(t.Number()),
        dailyReviewLimit: t.Optional(t.Number()),
        targetRetention: t.Optional(t.Number()),
        drillMode: t.Optional(
          t.Union([t.Literal('auto-ladder'), t.Literal('mcq-first'), t.Literal('interview')])
        ),
        autoAdvanceStage: t.Optional(t.Boolean()),
        sessionRecheckMinutes: t.Optional(t.Number()),
        useLlmQuestions: t.Optional(t.Boolean()),
        theme: t.Optional(t.Union([t.Literal('auto'), t.Literal('light'), t.Literal('dark')])),
      })
    ),
  })

  // ── 소스 수집 ────────────────────────────────────────
  .get('/api/sources', () => ({
    sources: listSources(),
    jobs: listIngestJobs(12),
    autoSync: getAutoSyncState(),
    registry: enabledSources().map((source) => ({
      id: source.id,
      repo: source.repo,
      note: source.note,
      maxDocs: source.maxDocs,
      extractMode: source.extractMode,
    })),
  }))
  .post('/api/sources/check-updates', ({ set }) => {
    if (isAutoSyncChecking()) {
      return jsonError(set, 409, '이미 원천 업데이트를 확인하고 있어요.');
    }
    void checkAndSyncSources().catch((error) => {
      console.error('[auto-sync]', error);
    });
    return { started: true };
  })
  .get('/api/sources/jobs', () => ({ jobs: listIngestJobs(40) }))
  .get('/api/sources/jobs/:jobId', ({ params, set }) => {
    const job = getIngestJob(params.jobId);
    if (!job) return jsonError(set, 404, '수집 작업을 찾지 못했어요.');
    return job;
  })
  .get('/api/sources/dropped', ({ query }) => ({
    items: listDroppedItems(query.sourceId, Math.min(Number(query.limit ?? 100), 500)),
  }))
  .get('/api/sources/audit', () => getAuditReport())
  .get('/api/sources/stream', ({ request }) => streamResponse(request))
  .post(
    '/api/sources/:sourceId/sync',
    ({ params, body, set }) => {
      const sourceId = decodeParam(params.sourceId);
      const source = getSource(sourceId);
      if (!source) return jsonError(set, 404, '등록되지 않은 소스예요.');
      if (!getSourceConfig(sourceId)) {
        return jsonError(set, 400, '수집 파이프라인에 등록되지 않은 소스예요.');
      }
      if (
        !syncSourceInBackground(sourceId, {
          force: body?.force ?? false,
          maxDocs: body?.maxDocs,
        })
      ) {
        return jsonError(set, 409, '이미 이 소스를 수집하고 있어요.');
      }
      return {
        started: true,
        source: getSource(sourceId),
        job: listIngestJobs(1)[0] ?? null,
      };
    },
    {
      body: t.Optional(
        t.Object({
          force: t.Optional(t.Boolean()),
          maxDocs: t.Optional(t.Number()),
        })
      ),
    }
  )
  .post(
    '/api/sources/sync-all',
    ({ body, set }) => {
      const alreadyRunning = enabledSources().some((source) => isSourceSyncing(source.id));
      if (alreadyRunning) return jsonError(set, 409, '이미 일부 소스를 수집하고 있어요.');
      void (async () => {
        for (const source of enabledSources()) {
          if (isSourceSyncing(source.id)) continue;
          try {
            await syncSourceNow(source.id, { force: body?.force ?? false });
          } catch (error) {
            console.error(`[ingest-all] ${source.id}`, error);
          }
        }
      })();
      return { started: true, sources: enabledSources().map((source) => source.id) };
    },
    {
      body: t.Optional(t.Object({ force: t.Optional(t.Boolean()) })),
    }
  )

  // ── 정적 파일 ────────────────────────────────────────
  .get('/', () => indexResponse())
  .get('/*', ({ params }) => serveStatic(`/${params['*']}`));

function databasePath(): string {
  try {
    return getDb().filename ?? config.dbPath;
  } catch {
    return config.dbPath;
  }
}

export const appInfo = {
  databasePath,
  port: config.port,
};
