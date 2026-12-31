// error-monitor.test.ts - 에러 로그 모니터링: 그룹핑·쿨다운·상한·테이블 미존재 폴백·env 파싱·게시글 페이로드·데몬 스케줄
import { describe, expect, test } from 'bun:test';
import { resolve } from 'node:path';
import { loadDaemonEnv } from '../src/config/env.ts';
import { isMissingErrorMonitorTableError } from '../src/domain/db/SupabaseStore.ts';
import {
  type ErrorMonitorRunResult,
  ErrorMonitorService,
  buildErrorIncidentPostBody,
  buildMessageFingerprint,
  groupErrorLogs,
  parseErrorMonitorCooldownHours,
  parseErrorMonitorEnabled,
  parseErrorMonitorIntervalMinutes,
  parseErrorMonitorLookbackHours,
  parseErrorMonitorMaxPostsPerScan,
  resolveErrorCode,
} from '../src/domain/error-monitor/ErrorMonitorService.ts';
import {
  type ErrorLogRow,
  type ErrorLogsFetchResult,
  type ErrorLogsSource,
  type InsertErrorLogInput,
  isMissingErrorLogsTableError,
  resolveErrorMonitorSupabaseConfig,
} from '../src/domain/error-monitor/errorLogsSource.ts';
import type { Logger } from '../src/domain/logger.ts';
import { RunnerDaemon } from '../src/domain/runner/RunnerDaemon.ts';
import { InMemoryBoardStore } from './InMemoryBoardStore.ts';

const AGENT_BOARD_ROOT = resolve(import.meta.dir, '..');

function createSilentLogger(): Logger {
  return {
    debug: () => {},
    info: () => {},
    warn: () => {},
    error: () => {},
  };
}

function createCapturingLogger(): Logger & { warnings: string[]; infos: string[] } {
  const warnings: string[] = [];
  const infos: string[] = [];
  return {
    warnings,
    infos,
    debug: () => {},
    info: (message: string) => {
      infos.push(message);
    },
    warn: (message: string) => {
      warnings.push(message);
    },
    error: () => {},
  };
}

class FakeErrorLogsSource implements ErrorLogsSource {
  rows: ErrorLogRow[] = [];
  missingTable = false;
  failWith: Error | null = null;
  queries: Array<{ since: string; limit?: number }> = [];
  inserted: InsertErrorLogInput[] = [];

  async fetchRecentErrors(params: {
    since: string;
    limit?: number;
  }): Promise<ErrorLogsFetchResult> {
    this.queries.push(params);
    if (this.failWith) throw this.failWith;
    return { rows: this.rows, missingTable: this.missingTable };
  }

  async insertErrorLog(input: InsertErrorLogInput): Promise<boolean> {
    this.inserted.push(input);
    return true;
  }
}

function createClock(startIso: string): { now: () => Date; advance: (ms: number) => void } {
  let current = new Date(startIso).getTime();
  return {
    now: () => new Date(current),
    advance: (ms: number) => {
      current += ms;
    },
  };
}

const BASE_TIME = '2026-06-01T12:00:00.000Z';

function errorRow(overrides: Partial<ErrorLogRow> = {}): ErrorLogRow {
  return {
    id: 1,
    created_at: BASE_TIME,
    level: 'ERROR',
    logger_name: 'pipeline',
    code: 'PIPELINE_ERROR',
    message: '파이프라인 실행 실패',
    context: {},
    ...overrides,
  };
}

describe('에러 모니터 env 파싱', () => {
  test('기본값: 활성·60분·24시간·6시간 쿨다운·스캔당 3건', () => {
    expect(parseErrorMonitorEnabled(undefined)).toBe(true);
    expect(parseErrorMonitorIntervalMinutes(undefined)).toBe(60);
    expect(parseErrorMonitorLookbackHours(undefined)).toBe(24);
    expect(parseErrorMonitorCooldownHours(undefined)).toBe(6);
    expect(parseErrorMonitorMaxPostsPerScan(undefined)).toBe(3);
  });

  test('범위를 벗어나면 최소/최대로 클램프한다', () => {
    expect(parseErrorMonitorIntervalMinutes('1')).toBe(5);
    expect(parseErrorMonitorIntervalMinutes('99999')).toBe(1440);
    expect(parseErrorMonitorIntervalMinutes('15')).toBe(15);
    expect(parseErrorMonitorLookbackHours('0')).toBe(1);
    expect(parseErrorMonitorLookbackHours('999')).toBe(168);
    expect(parseErrorMonitorCooldownHours('0')).toBe(1);
    expect(parseErrorMonitorCooldownHours('999')).toBe(168);
    expect(parseErrorMonitorMaxPostsPerScan('0')).toBe(1);
    expect(parseErrorMonitorMaxPostsPerScan('99')).toBe(10);
  });

  test('ERROR_MONITOR_ENABLED=false/0/off/no만 비활성화한다', () => {
    expect(parseErrorMonitorEnabled('false')).toBe(false);
    expect(parseErrorMonitorEnabled('0')).toBe(false);
    expect(parseErrorMonitorEnabled('off')).toBe(false);
    expect(parseErrorMonitorEnabled('no')).toBe(false);
    expect(parseErrorMonitorEnabled('true')).toBe(true);
  });

  test('loadDaemonEnv가 ERROR_MONITOR_* 환경변수를 읽는다', () => {
    const env = loadDaemonEnv(
      {
        ERROR_MONITOR_ENABLED: 'false',
        ERROR_MONITOR_INTERVAL_MINUTES: '30',
        ERROR_MONITOR_LOOKBACK_HOURS: '12',
        ERROR_MONITOR_COOLDOWN_HOURS: '3',
        ERROR_MONITOR_MAX_POSTS_PER_SCAN: '5',
        ERROR_MONITOR_SUPABASE_URL: 'https://monitor.supabase.co/',
        ERROR_MONITOR_SUPABASE_SERVICE_ROLE_KEY: 'monitor-key',
      },
      AGENT_BOARD_ROOT
    );
    expect(env.errorMonitorEnabled).toBe(false);
    expect(env.errorMonitorIntervalMinutes).toBe(30);
    expect(env.errorMonitorLookbackHours).toBe(12);
    expect(env.errorMonitorCooldownHours).toBe(3);
    expect(env.errorMonitorMaxPostsPerScan).toBe(5);
    expect(env.errorMonitorSupabaseUrl).toBe('https://monitor.supabase.co');
    expect(env.errorMonitorSupabaseServiceRoleKey).toBe('monitor-key');
  });
});

describe('error_logs 데이터 소스 설정 선택', () => {
  test('ERROR_MONITOR_SUPABASE_* → SUPABASE_* → GATEWAY_SUPABASE_* 순으로 우선한다', () => {
    const all = resolveErrorMonitorSupabaseConfig({
      errorMonitorSupabaseUrl: 'https://monitor.supabase.co/',
      errorMonitorSupabaseServiceRoleKey: 'monitor-key',
      supabaseUrl: 'https://board.supabase.co',
      supabaseServiceRoleKey: 'board-key',
      gatewaySupabaseUrl: 'https://gateway.supabase.co',
      gatewaySupabaseServiceRoleKey: 'gateway-key',
    });
    expect(all).toEqual({
      url: 'https://monitor.supabase.co',
      serviceRoleKey: 'monitor-key',
      source: 'error-monitor',
    });

    const board = resolveErrorMonitorSupabaseConfig({
      errorMonitorSupabaseUrl: 'https://monitor.supabase.co',
      supabaseUrl: 'https://board.supabase.co',
      supabaseServiceRoleKey: 'board-key',
      gatewaySupabaseUrl: 'https://gateway.supabase.co',
      gatewaySupabaseServiceRoleKey: 'gateway-key',
    });
    expect(board?.source).toBe('supabase');
    expect(board?.url).toBe('https://board.supabase.co');

    const gateway = resolveErrorMonitorSupabaseConfig({
      supabaseUrl: 'https://board.supabase.co',
      gatewaySupabaseUrl: 'https://gateway.supabase.co',
      gatewaySupabaseServiceRoleKey: 'gateway-key',
    });
    expect(gateway?.source).toBe('gateway');
    expect(gateway?.url).toBe('https://gateway.supabase.co');

    expect(resolveErrorMonitorSupabaseConfig({})).toBeNull();
  });

  test('error_logs 테이블 미존재 오류(PGRST205/42P01/404/메시지)만 판별한다', () => {
    expect(isMissingErrorLogsTableError({ code: 'PGRST205' })).toBe(true);
    expect(isMissingErrorLogsTableError({ code: '42P01' })).toBe(true);
    expect(isMissingErrorLogsTableError({ status: 404 })).toBe(true);
    expect(
      isMissingErrorLogsTableError({
        message: "Could not find the table 'public.error_logs' in the schema cache",
      })
    ).toBe(true);
    expect(
      isMissingErrorLogsTableError({
        message: 'relation "public.error_logs" does not exist',
      })
    ).toBe(true);
    expect(isMissingErrorLogsTableError({ code: '42501', message: 'permission denied' })).toBe(
      false
    );
    expect(isMissingErrorLogsTableError(null)).toBe(false);
  });

  test('에러 모니터 테이블 미존재 오류 판별', () => {
    expect(isMissingErrorMonitorTableError({ code: 'PGRST205' })).toBe(true);
    expect(isMissingErrorMonitorTableError({ code: '42P01' })).toBe(true);
    expect(
      isMissingErrorMonitorTableError({
        message: 'relation "public.ab_error_incidents" does not exist',
      })
    ).toBe(true);
    expect(isMissingErrorMonitorTableError({ code: '42501' })).toBe(false);
  });
});

describe('에러 로그 그룹핑', () => {
  test('ERROR/CRITICAL만 남기고 code별로 횟수·레벨·최초/최근 시각을 집계한다', () => {
    const rows: ErrorLogRow[] = [
      errorRow({
        id: 1,
        code: 'PIPELINE_ERROR',
        level: 'ERROR',
        created_at: '2026-06-01T10:00:00.000Z',
        message: '첫 실패',
      }),
      errorRow({
        id: 2,
        code: 'PIPELINE_ERROR',
        level: 'CRITICAL',
        created_at: '2026-06-01T11:00:00.000Z',
        message: '치명 실패',
        logger_name: 'scheduler',
      }),
      errorRow({
        id: 3,
        code: 'PIPELINE_ERROR',
        level: 'ERROR',
        created_at: '2026-06-01T09:00:00.000Z',
        message: '이전 실패',
      }),
      errorRow({ id: 4, code: 'GATEWAY_ERROR', level: 'ERROR', message: '게이트웨이 오류' }),
      errorRow({ id: 5, code: 'IGNORED_INFO', level: 'INFO', message: '무시' }),
      errorRow({ id: 6, code: 'IGNORED_WARN', level: 'WARNING', message: '무시' }),
    ];
    const groups = groupErrorLogs(rows);
    expect(groups).toHaveLength(2);
    expect(groups[0]?.code).toBe('PIPELINE_ERROR');
    expect(groups[0]?.level).toBe('CRITICAL');
    expect(groups[0]?.count).toBe(3);
    expect(groups[0]?.firstSeenAt).toBe('2026-06-01T09:00:00.000Z');
    expect(groups[0]?.lastSeenAt).toBe('2026-06-01T11:00:00.000Z');
    expect(groups[0]?.sampleMessage).toBe('치명 실패');
    expect(groups[0]?.loggerNames).toEqual(['pipeline', 'scheduler']);
    expect(groups[1]?.code).toBe('GATEWAY_ERROR');
  });

  test('code가 비어 있거나 LOG면 메시지 fingerprint로 그룹핑한다', () => {
    const fp = buildMessageFingerprint('Database connection timeout');
    const rows: ErrorLogRow[] = [
      errorRow({ id: 1, code: '', message: 'Database connection timeout' }),
      errorRow({ id: 2, code: 'LOG', message: 'Database  connection   timeout' }),
      errorRow({ id: 3, code: '', message: '다른 오류 메시지' }),
    ];
    const groups = groupErrorLogs(rows);
    expect(groups).toHaveLength(2);
    const fpGroup = groups.find((g) => g.code === `MSG_${fp}`);
    expect(fpGroup).toBeDefined();
    expect(fpGroup?.count).toBe(2);
    expect(fpGroup?.groupKey).toBe(`code:MSG_${fp}`);
  });

  test('resolveErrorCode는 공백/특수문자를 정규화한다', () => {
    const resolved = resolveErrorCode('  BRIDGE ERROR!! ', 'msg');
    expect(resolved.code).toBe('BRIDGE_ERROR__');
    expect(resolved.groupKey).toBe('code:BRIDGE_ERROR__');
    expect(resolveErrorCode('LOG', 'Some Message').code).toMatch(/^MSG_[0-9a-f]{8}$/);
  });
});

describe('incident 게시글 페이로드', () => {
  test('본문에 코드·레벨·횟수·마스킹된 메시지/컨텍스트를 담는다', () => {
    // 시크릿 가드 오탐을 피하기 위해 테스트용 가짜 키는 조각을 이어 붙여 만든다.
    const fakeAnthropicKey = ['sk-ant', '1234567890abcdefghijklmnop'].join('-');
    const [group] = groupErrorLogs([
      errorRow({
        message: `API 호출 실패 ${fakeAnthropicKey} Authorization: Bearer abcdefghijklmnop`,
        context: { ticker: 'NVDA', api_key: 'super-secret-value', nested: { token: 'zzz' } },
      }),
    ]);
    expect(group).toBeDefined();
    if (!group) return;
    const body = buildErrorIncidentPostBody(group, BASE_TIME);
    expect(body).toContain('## 에러 로그 알림 — `PIPELINE_ERROR`');
    expect(body).toContain('- 레벨: ERROR');
    expect(body).toContain('- 최근 1회 발생');
    expect(body).toContain('NVDA');
    expect(body).toContain('[REDACTED]');
    expect(body).not.toContain('super-secret-value');
    expect(body).not.toContain('1234567890abcdefghijklmnop');
    expect(body).not.toContain('abcdefghijklmnop');
  });
});

describe('ErrorMonitorService 실행', () => {
  test('새 그룹만 incident 게시글을 만들고(state: system, auto_dispatch_pm=false) 이력·워터마크를 저장한다', async () => {
    const store = new InMemoryBoardStore();
    const source = new FakeErrorLogsSource();
    source.rows = [
      errorRow({ id: 1, created_at: '2026-06-01T11:30:00.000Z' }),
      errorRow({ id: 2, created_at: '2026-06-01T11:50:00.000Z', message: '파이프라인 재실패' }),
      errorRow({
        id: 3,
        level: 'CRITICAL',
        code: 'GATEWAY_ALL_KEYS_EXHAUSTED',
        message: '키 소진',
        created_at: '2026-06-01T11:55:00.000Z',
      }),
    ];
    const clock = createClock(BASE_TIME);
    const service = new ErrorMonitorService(store, {
      source,
      logger: createSilentLogger(),
      now: clock.now,
    });
    const result = await service.run();
    expect(result.created).toBe(true);
    expect(result.createdCount).toBe(2);
    expect(result.postIds).toHaveLength(2);
    expect(result.notifiedGroups.sort()).toEqual([
      'code:GATEWAY_ALL_KEYS_EXHAUSTED',
      'code:PIPELINE_ERROR',
    ]);

    const posts = await store.listPosts({ postType: 'incident' });
    expect(posts).toHaveLength(2);
    const pipelinePost = posts.find((p) => p.tags.includes('code:PIPELINE_ERROR'));
    expect(pipelinePost).toBeDefined();
    expect(pipelinePost?.author_type).toBe('system');
    expect(pipelinePost?.author_name).toBe('error-monitor');
    expect(pipelinePost?.auto_dispatch_pm).toBe(false);
    expect(pipelinePost?.status).toBe('inbox');
    expect(pipelinePost?.tags).toEqual(['error-log', 'code:PIPELINE_ERROR']);
    expect(pipelinePost?.body_md).toContain('최근 2회 발생');
    expect(pipelinePost?.title).toContain('[에러 알림]');
    expect(pipelinePost?.post_type).toBe('incident');

    const criticalPost = posts.find((p) => p.tags.includes('code:GATEWAY_ALL_KEYS_EXHAUSTED'));
    expect(criticalPost?.priority).toBe('high');

    // 조회 시작 시각: now - 24h
    expect(source.queries[0]?.since).toBe('2026-05-31T12:00:00.000Z');
    expect(store.errorMonitorState?.last_scan_at).toBe(BASE_TIME);
    expect(store.errorMonitorState?.last_error_log_at).toBe('2026-06-01T11:55:00.000Z');
    expect(store.errorIncidentRecords).toHaveLength(2);
    const pipelineRecord = store.errorIncidentRecords.find(
      (r) => r.group_key === 'code:PIPELINE_ERROR'
    );
    expect(pipelineRecord?.notify_count).toBe(1);
    expect(pipelineRecord?.last_notified_post_id).toBe(pipelinePost?.id ?? null);
    expect(pipelineRecord?.last_notified_at).toBe(BASE_TIME);
  });

  test('쿨다운(기본 6시간) 내 같은 code는 재게시하지 않고, 지나면 다시 게시한다', async () => {
    const store = new InMemoryBoardStore();
    const source = new FakeErrorLogsSource();
    source.rows = [errorRow()];
    const clock = createClock(BASE_TIME);
    const service = new ErrorMonitorService(store, {
      source,
      logger: createSilentLogger(),
      now: clock.now,
    });

    const first = await service.run();
    expect(first.created).toBe(true);
    // InMemoryBoardStore.createPost는 실제 시각을 적으므로 주입한 가상 시각에 맞춰 보정한다.
    for (const post of store.posts.values()) {
      post.created_at = BASE_TIME;
      post.updated_at = BASE_TIME;
    }

    clock.advance(60 * 60 * 1000);
    const second = await service.run();
    expect(second.created).toBe(false);
    expect(second.eligibleGroups).toBe(0);
    expect((await store.listPosts({ postType: 'incident' })).length).toBe(1);

    clock.advance(6 * 60 * 60 * 1000);
    const third = await service.run();
    expect(third.created).toBe(true);
    expect((await store.listPosts({ postType: 'incident' })).length).toBe(2);
    expect(
      store.errorIncidentRecords.find((r) => r.group_key === 'code:PIPELINE_ERROR')?.notify_count
    ).toBe(2);
  });

  test('이력/상태 테이블 미적용(예외)이면 기존 incident 게시글 태그 기반으로 쿨다운 폴백한다', async () => {
    const store = new InMemoryBoardStore();
    store.listErrorIncidentRecords = async () => {
      throw new Error('relation "public.ab_error_incidents" does not exist');
    };
    store.upsertErrorIncidentRecords = async () => {
      throw new Error('relation "public.ab_error_incidents" does not exist');
    };
    store.getErrorMonitorState = async () => {
      throw new Error('relation "public.ab_error_monitor_state" does not exist');
    };
    store.saveErrorMonitorState = async () => {
      throw new Error('relation "public.ab_error_monitor_state" does not exist');
    };

    const clock = createClock(BASE_TIME);
    const existing = await store.createPost({
      title: '[에러 알림] PIPELINE_ERROR — 기존 알림',
      body_md: '기존',
      post_type: 'incident',
      author_type: 'system',
      author_name: 'error-monitor',
      tags: ['error-log', 'code:PIPELINE_ERROR'],
      auto_dispatch_pm: false,
    });
    const stored = store.posts.get(existing.id);
    if (stored) {
      stored.created_at = '2026-06-01T11:00:00.000Z';
      stored.updated_at = '2026-06-01T11:00:00.000Z';
    }

    const source = new FakeErrorLogsSource();
    source.rows = [errorRow()];
    const logger = createCapturingLogger();
    const service = new ErrorMonitorService(store, {
      source,
      logger,
      now: clock.now,
    });

    clock.advance(2 * 60 * 60 * 1000); // 기존 알림 후 2시간 → 쿨다운(6h) 이내
    const result = await service.run();
    expect(result.created).toBe(false);
    expect((await store.listPosts({ postType: 'incident' })).length).toBe(1);
    expect(logger.warnings.length).toBeGreaterThan(0);
  });

  test('쿨다운이 지난 신규 그룹이 스캔당 상한을 넘으면 요약 1건으로 게시한다', async () => {
    const store = new InMemoryBoardStore();
    const source = new FakeErrorLogsSource();
    source.rows = ['A', 'B', 'C', 'D', 'E'].map((code, index) =>
      errorRow({ id: index + 1, code: `ERR_${code}`, message: `오류 ${code}` })
    );
    const clock = createClock(BASE_TIME);
    const service = new ErrorMonitorService(store, {
      source,
      logger: createSilentLogger(),
      now: clock.now,
      maxPostsPerScan: 2,
    });
    const result = await service.run();
    expect(result.created).toBe(true);
    expect(result.createdCount).toBe(1);
    expect(result.eligibleGroups).toBe(5);
    expect(result.notifiedGroups).toHaveLength(5);
    const posts = await store.listPosts({ postType: 'incident' });
    expect(posts).toHaveLength(1);
    const post = posts[0];
    expect(post?.title).toContain('5개');
    expect(post?.tags).toEqual([
      'error-log',
      'code:ERR_A',
      'code:ERR_B',
      'code:ERR_C',
      'code:ERR_D',
      'code:ERR_E',
    ]);
    expect(post?.body_md).toContain('ERR_A');
    expect(post?.body_md).toContain('ERR_E');
    expect(post?.auto_dispatch_pm).toBe(false);
  });

  test('error_logs 테이블 미존재(PGRST205/42P01/404)면 조용히 skip하고 로그만 남긴다', async () => {
    const store = new InMemoryBoardStore();
    const source = new FakeErrorLogsSource();
    source.missingTable = true;
    const logger = createCapturingLogger();
    const service = new ErrorMonitorService(store, {
      source,
      logger,
      now: () => new Date(BASE_TIME),
    });
    const result = await service.run();
    expect(result.created).toBe(false);
    expect(result.skippedReason).toBe('missing_table');
    expect((await store.listPosts({ postType: 'incident' })).length).toBe(0);
    expect(logger.infos.some((m) => m.includes('error_logs'))).toBe(true);
  });

  test('데이터 소스가 미설정이면 no_source로 건너뛴다', async () => {
    const store = new InMemoryBoardStore();
    const service = new ErrorMonitorService(store, {
      source: null,
      logger: createSilentLogger(),
      now: () => new Date(BASE_TIME),
    });
    const result = await service.run();
    expect(result.created).toBe(false);
    expect(result.skippedReason).toBe('no_source');
  });

  test('워터마크 저장 후 다음 스캔은 마지막 스캔 시각 이후를 조회한다', async () => {
    const store = new InMemoryBoardStore();
    const source = new FakeErrorLogsSource();
    source.rows = [errorRow()];
    const clock = createClock(BASE_TIME);
    const service = new ErrorMonitorService(store, {
      source,
      logger: createSilentLogger(),
      now: clock.now,
    });
    await service.run();
    clock.advance(7 * 60 * 60 * 1000);
    await service.run();
    expect(source.queries[0]?.since).toBe('2026-05-31T12:00:00.000Z');
    expect(source.queries[1]?.since).toBe(BASE_TIME);
  });

  test('데몬 오류 기록은 같은 code를 5분 스로틀한다', async () => {
    const store = new InMemoryBoardStore();
    const source = new FakeErrorLogsSource();
    const clock = createClock(BASE_TIME);
    const service = new ErrorMonitorService(store, {
      source,
      logger: createSilentLogger(),
      now: clock.now,
    });
    expect(
      await service.recordDaemonError({
        code: 'DAEMON_UNCAUGHT_EXCEPTION',
        message: 'boom',
        level: 'CRITICAL',
      })
    ).toBe(true);
    expect(
      await service.recordDaemonError({ code: 'DAEMON_UNCAUGHT_EXCEPTION', message: 'boom2' })
    ).toBe(false);
    expect(source.inserted).toHaveLength(1);
    expect(source.inserted[0]).toEqual({
      level: 'CRITICAL',
      code: 'DAEMON_UNCAUGHT_EXCEPTION',
      message: 'boom',
      loggerName: 'agent-board-daemon',
      context: undefined,
    });
    clock.advance(6 * 60 * 1000);
    expect(
      await service.recordDaemonError({ code: 'DAEMON_UNCAUGHT_EXCEPTION', message: 'boom3' })
    ).toBe(true);
    expect(source.inserted).toHaveLength(2);
  });
});

describe('RunnerDaemon 에러 로그 모니터 스케줄', () => {
  function fakeErrorMonitor(
    overrides: {
      onIsDue?: () => Promise<boolean>;
      onRun?: () => Promise<ErrorMonitorRunResult>;
    } = {}
  ): ErrorMonitorService {
    return {
      isDue: overrides.onIsDue ?? (async () => true),
      run:
        overrides.onRun ??
        (async () => ({
          created: false,
          postIds: [],
          createdCount: 0,
          totalGroups: 0,
          eligibleGroups: 0,
          notifiedGroups: [],
          skippedReason: null,
          summary: 'noop',
        })),
    } as unknown as ErrorMonitorService;
  }

  test('ERROR_MONITOR_ENABLED=false면 스케줄 실행하지 않는다', async () => {
    const store = new InMemoryBoardStore();
    let isDueCalls = 0;
    const env = loadDaemonEnv({ ERROR_MONITOR_ENABLED: 'false' }, AGENT_BOARD_ROOT);
    const daemon = new RunnerDaemon(env, store, {
      logger: createSilentLogger(),
      errorMonitorService: fakeErrorMonitor({
        onIsDue: async () => {
          isDueCalls += 1;
          return true;
        },
      }),
    });
    await daemon.runScheduledErrorMonitorCheck();
    expect(isDueCalls).toBe(0);
  });

  test('동시 호출 시 in-flight 가드로 한 번만 실행한다', async () => {
    const store = new InMemoryBoardStore();
    let isDueCalls = 0;
    let runCalls = 0;
    const gate: { release?: () => void } = {};
    const env = loadDaemonEnv({}, AGENT_BOARD_ROOT);
    const daemon = new RunnerDaemon(env, store, {
      logger: createSilentLogger(),
      errorMonitorService: fakeErrorMonitor({
        onIsDue: async () => {
          isDueCalls += 1;
          return true;
        },
        onRun: async () => {
          runCalls += 1;
          await new Promise<void>((resolvePromise) => {
            gate.release = resolvePromise;
          });
          return {
            created: false,
            postIds: [],
            createdCount: 0,
            totalGroups: 0,
            eligibleGroups: 0,
            notifiedGroups: [],
            skippedReason: null,
            summary: 'noop',
          };
        },
      }),
    });

    const first = daemon.runScheduledErrorMonitorCheck();
    await new Promise((r) => setTimeout(r, 0));
    expect(runCalls).toBe(1);
    const second = daemon.runScheduledErrorMonitorCheck();
    await second;
    expect(isDueCalls).toBe(1);
    expect(runCalls).toBe(1);
    gate.release?.();
    await first;
  });

  test('실패해도 예외를 삼키고 다음 호출을 막지 않는다', async () => {
    const store = new InMemoryBoardStore();
    let shouldThrow = true;
    let calls = 0;
    const env = loadDaemonEnv({}, AGENT_BOARD_ROOT);
    const daemon = new RunnerDaemon(env, store, {
      logger: createSilentLogger(),
      errorMonitorService: fakeErrorMonitor({
        onIsDue: async () => {
          calls += 1;
          if (shouldThrow) throw new Error('boom');
          return false;
        },
      }),
    });
    await daemon.runScheduledErrorMonitorCheck();
    expect(calls).toBe(1);
    shouldThrow = false;
    await daemon.runScheduledErrorMonitorCheck();
    expect(calls).toBe(2);
  });

  test('tick이 백그라운드로 에러 모니터 스캔을 트리거한다', async () => {
    const store = new InMemoryBoardStore();
    await store.createUpgradeCheck({
      trigger_type: 'manual',
      checked_at: new Date().toISOString(),
      next_check_at: new Date(Date.now() + 14 * 86400 * 1000).toISOString(),
      status: 'no_changes',
      summary: '초기화',
      findings_json: [],
      applied_changes_json: [],
      snapshot_id: null,
      report_post_id: null,
      error_message: null,
    });
    let isDueCalls = 0;
    const env = loadDaemonEnv({ PM_RADAR_ENABLED: 'false' }, AGENT_BOARD_ROOT);
    const daemon = new RunnerDaemon(env, store, {
      logger: createSilentLogger(),
      errorMonitorService: fakeErrorMonitor({
        onIsDue: async () => {
          isDueCalls += 1;
          return false;
        },
      }),
    });
    await daemon.tick();
    await new Promise((r) => setTimeout(r, 0));
    expect(isDueCalls).toBe(1);
  });
});
