/**
 * 엔드투엔드 스모크 테스트.
 *
 * 임시 SQLite DB로 서버를 띄운 뒤 주요 API와 UI를 순서대로 호출한다.
 * 실제 개발 DB(data/drill.sqlite)는 건드리지 않는다.
 *
 * 사용:
 *   bun scripts/smoke.ts
 *   KD_SMOKE_PORT=4300 bun scripts/smoke.ts
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const root = join(import.meta.dir, '..');
const port = Number(process.env.KD_SMOKE_PORT ?? 4199);
const base = `http://127.0.0.1:${port}`;
const dir = mkdtempSync(join(tmpdir(), 'kd-smoke-'));
const dbPath = join(dir, 'smoke.sqlite');

let passed = 0;
let failed = 0;

function check(name: string, ok: boolean, detail = ''): void {
  if (ok) {
    passed += 1;
    console.log(`  ✅ ${name}${detail ? ` — ${detail}` : ''}`);
  } else {
    failed += 1;
    console.log(`  ❌ ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

async function api<T = unknown>(
  path: string,
  init?: RequestInit
): Promise<{ status: number; body: T }> {
  const response = await fetch(base + path, {
    ...init,
    headers: { 'content-type': 'application/json', ...(init?.headers ?? {}) },
  });
  const text = await response.text();
  let body: unknown = text;
  try {
    body = JSON.parse(text);
  } catch {
    // HTML/텍스트 응답은 그대로 둔다.
  }
  return { status: response.status, body: body as T };
}

async function waitForHealth(timeoutMs = 120_000): Promise<boolean> {
  const startedAt = Date.now();
  while (Date.now() - startedAt < timeoutMs) {
    try {
      const response = await fetch(`${base}/api/health`);
      if (response.ok) return true;
    } catch {
      // 아직 부팅 중.
    }
    await Bun.sleep(500);
  }
  return false;
}

const server = Bun.spawn(['bun', 'server/src/index.ts'], {
  cwd: root,
  env: {
    ...process.env,
    KD_PORT: String(port),
    KD_DB_PATH: dbPath,
    KD_LLM_ENABLED: 'false',
    KD_AUTO_SYNC_HOURS: '0',
  },
  stdout: 'ignore',
  stderr: 'pipe',
});

function shutdown(): void {
  try {
    server.kill();
  } catch {
    // 이미 종료됨.
  }
  try {
    rmSync(dir, { recursive: true, force: true });
  } catch {
    // Windows에서 파일 잠금이 남아 있으면 다음 실행에 정리된다.
  }
}

try {
  console.log(`\n스모크 테스트 시작 → ${base} (임시 DB: ${dbPath})\n`);

  if (!(await waitForHealth())) {
    const stderr = await new Response(server.stderr).text();
    console.error('서버가 뜨지 않았어요.');
    console.error(stderr.slice(-4000));
    shutdown();
    process.exit(1);
  }

  // 1. 상태
  const health = await api<{
    ok: boolean;
    llmAvailable: boolean;
    stats: { atoms: number; questions: number };
    sources: Array<{ id: string; atoms: number }>;
  }>('/api/health');
  check('health.ok', health.status === 200 && health.body.ok === true);
  check('health.atoms > 1000', health.body.stats.atoms > 1000, `${health.body.stats.atoms}개`);
  check(
    'health.sources = 10',
    health.body.sources.length === 10,
    `${health.body.sources.length}개`
  );
  check('LLM 비활성(규칙 fallback)', health.body.llmAvailable === false);

  // 2. 대시보드
  const dashboard = await api<{ totalAtoms: number; domains: unknown[] }>('/api/dashboard');
  check(
    'dashboard.totalAtoms',
    dashboard.status === 200 && dashboard.body.totalAtoms === health.body.stats.atoms,
    `${dashboard.body.totalAtoms}개`
  );
  check(
    'dashboard.domains',
    Array.isArray(dashboard.body.domains),
    `${dashboard.body.domains.length}개`
  );

  // 3. 지식 백과
  const domains =
    await api<Array<{ id: string; name: string; atomCount: number }>>('/api/kb/domains');
  check(
    'kb.domains ≥ 10',
    domains.status === 200 && domains.body.length >= 10,
    `${domains.body.length}개`
  );

  const atoms = await api<{
    atoms: Array<{ id: string; title: string; readingMinutes?: number }>;
    total: number;
  }>('/api/kb/atoms?limit=5');
  check(
    'kb.atoms 페이지',
    atoms.status === 200 && atoms.body.atoms.length === 5,
    `total ${atoms.body.total}`
  );
  check(
    'kb.atoms 읽기 시간(readingMinutes) 포함',
    atoms.body.atoms.every(
      (atom) => typeof atom.readingMinutes === 'number' && atom.readingMinutes >= 1
    )
  );
  const atomsByTitle = await api<{ atoms: Array<{ title: string }>; total: number }>(
    '/api/kb/atoms?limit=5&orderBy=title'
  );
  check(
    'kb.atoms orderBy=title',
    atomsByTitle.status === 200 && atomsByTitle.body.atoms.length === 5
  );

  const search = await api<{ results: Array<{ id: string }> }>('/api/kb/search?q=closure&limit=10');
  check(
    'kb.search(closure)',
    search.status === 200 && search.body.results.length > 0,
    `${search.body.results.length}건`
  );

  const firstAtomId = atoms.body.atoms[0]?.id;
  const atomDetail = await api<{ id: string; title: string; mechanismMd: string }>(
    `/api/kb/atoms/${encodeURIComponent(firstAtomId ?? '')}`
  );
  check(
    'kb.atom 상세',
    atomDetail.status === 200 &&
      atomDetail.body.id === firstAtomId &&
      atomDetail.body.title.length > 0
  );

  // 4. 드릴 → 오답 제출 → 튜터 세션 생성
  const drill = await api<{
    caughtUp: boolean;
    atom?: { id: string };
    question?: { id: string; type: string; stage: string };
  }>('/api/drill/next', { method: 'POST', body: JSON.stringify({ count: 1 }) });
  check(
    'drill.next',
    drill.status === 200 && Boolean(drill.body.question),
    drill.body.question?.type
  );

  const atomId = drill.body.atom?.id;
  const questionId = drill.body.question?.id;
  let tutorSessionId: string | null = null;

  if (atomId && questionId) {
    const submit = await api<{
      correct: boolean;
      feedbackMd: string;
      tutorSessionId: string | null;
      nextDueAt: string;
      rating: number;
    }>('/api/drill/submit', {
      method: 'POST',
      body: JSON.stringify({ atomId, questionId, answer: '모르겠습니다.', didNotKnow: true }),
    });
    check('drill.submit 오답 채점', submit.status === 200 && submit.body.correct === false);
    check('drill.submit 상세 피드백', (submit.body.feedbackMd ?? '').length > 20);
    check('drill.submit FSRS 예약', Boolean(submit.body.nextDueAt));
    tutorSessionId = submit.body.tutorSessionId;
    check('오답 → 튜터 세션 자동 생성', Boolean(tutorSessionId), tutorSessionId ?? '없음');

    // 5. 튜터 대화 + 마이크로 체크
    if (tutorSessionId) {
      const session = await api<{ id: string; messages: unknown[]; state: string }>(
        `/api/tutor/${tutorSessionId}`
      );
      check(
        'tutor.session 조회',
        session.status === 200 && session.body.messages.length > 0,
        session.body.state
      );

      const message = await api<{ messages: unknown[]; state: string }>(
        `/api/tutor/${tutorSessionId}/message`,
        {
          method: 'POST',
          body: JSON.stringify({ message: '어디가 틀린 건지 모르겠어요.', gear: 'socratic' }),
        }
      );
      check(
        'tutor.message 응답',
        message.status === 200 && message.body.messages.length > session.body.messages.length,
        message.body.state
      );

      const microCheck = await api<{ question: { id: string; type: string } }>(
        `/api/tutor/${tutorSessionId}/micro-check`
      );
      check(
        'tutor.micro-check 출제',
        microCheck.status === 200 && Boolean(microCheck.body.question?.id)
      );

      if (microCheck.body.question?.id) {
        const microSubmit = await api<{ passed: boolean; feedbackMd: string; attempts: number }>(
          `/api/tutor/${tutorSessionId}/micro-check`,
          { method: 'POST', body: JSON.stringify({ answer: '모르겠습니다.' }) }
        );
        check(
          'tutor.micro-check 채점',
          microSubmit.status === 200 && microSubmit.body.attempts === 1,
          microSubmit.body.passed ? '통과' : '재시도 필요'
        );
      }
    }
  } else {
    check('drill.next 문제 포함', false);
  }

  // 6. 취약 클리닉 (방금 만든 오답이 잡혀야 한다)
  const clinic = await api<{ leeches: unknown[]; topMisconceptions: unknown[] }>('/api/clinic');
  check('clinic 조회', clinic.status === 200 && Array.isArray(clinic.body.leeches));

  // 7. 설정
  const settings = await api<{ llm: { provider: string }; learning: { drillMode: string } }>(
    '/api/settings'
  );
  check('settings 조회', settings.status === 200 && Boolean(settings.body.llm?.provider));
  const learning = await api<{ learning: { dailyNewLimit: number } }>('/api/settings/learning', {
    method: 'PUT',
    body: JSON.stringify({ dailyNewLimit: 12 }),
  });
  check(
    'settings.learning 저장',
    learning.status === 200 && learning.body.learning.dailyNewLimit === 12
  );

  // 8. 소스·감사
  const sources = await api<{
    sources: unknown[];
    registry: unknown[];
    autoSync: { enabled: boolean; intervalHours: number };
  }>('/api/sources');
  check('sources 10개', sources.status === 200 && sources.body.sources.length === 10);
  check(
    'sources.autoSync 상태 노출',
    sources.status === 200 &&
      typeof sources.body.autoSync?.enabled === 'boolean' &&
      sources.body.autoSync.enabled === false
  );
  const audit = await api<{
    totals: { sources: number; atoms: number; documents: number; coveragePct: number };
  }>('/api/sources/audit');
  check(
    'sources.audit',
    audit.status === 200 && audit.body.totals.sources === 10,
    `수집 DB 기준 문서 ${audit.body.totals.documents} · 원자 ${audit.body.totals.atoms} · 커버리지 ${audit.body.totals.coveragePct}%`
  );
  const dropped = await api<{ items: unknown[] }>('/api/sources/dropped?limit=5');
  check('sources.dropped', dropped.status === 200 && Array.isArray(dropped.body.items));

  // 9. 정적 UI
  const index = await fetch(`${base}/`);
  const html = await index.text();
  check('UI index.html 서빙', index.ok && html.includes('<div id="root">'), `${html.length} bytes`);
  const spa = await fetch(`${base}/drill`);
  check('SPA fallback (/drill)', spa.ok);
  const articleRoute = await fetch(`${base}/read/${encodeURIComponent(firstAtomId ?? 'sample')}`);
  check('SPA fallback (/read/:atomId)', articleRoute.ok);
  const dashboardRoute = await fetch(`${base}/dashboard`);
  check('SPA fallback (/dashboard)', dashboardRoute.ok);

  console.log(`\n결과: ${passed} 통과 · ${failed} 실패\n`);
  shutdown();
  process.exit(failed === 0 ? 0 : 1);
} catch (error) {
  console.error('\n스모크 테스트 중 예외:', error);
  shutdown();
  process.exit(1);
}
