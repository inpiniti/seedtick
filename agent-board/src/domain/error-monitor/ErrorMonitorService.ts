// ErrorMonitorService.ts - error_logs 모니터링: ERROR/CRITICAL 그룹핑 → 쿨다운·상한 적용 → incident 게시글 생성

import { type Logger, createLogger } from '../logger.ts';
import { maskSecrets } from '../security/secretMasker.ts';
import type {
  BoardPost,
  ErrorIncidentRecord,
  ErrorMonitorStateRecord,
  IBoardStore,
  UpsertErrorIncidentInput,
} from '../types.ts';
import type { ErrorLogRow, ErrorLogsSource } from './errorLogsSource.ts';

export const DEFAULT_ERROR_MONITOR_INTERVAL_MINUTES = 60;
export const MIN_ERROR_MONITOR_INTERVAL_MINUTES = 5;
export const MAX_ERROR_MONITOR_INTERVAL_MINUTES = 1440;
export const DEFAULT_ERROR_MONITOR_LOOKBACK_HOURS = 24;
export const MIN_ERROR_MONITOR_LOOKBACK_HOURS = 1;
export const MAX_ERROR_MONITOR_LOOKBACK_HOURS = 168;
export const DEFAULT_ERROR_MONITOR_COOLDOWN_HOURS = 6;
export const MIN_ERROR_MONITOR_COOLDOWN_HOURS = 1;
export const MAX_ERROR_MONITOR_COOLDOWN_HOURS = 168;
export const DEFAULT_ERROR_MONITOR_MAX_POSTS_PER_SCAN = 3;
export const MIN_ERROR_MONITOR_MAX_POSTS_PER_SCAN = 1;
export const MAX_ERROR_MONITOR_MAX_POSTS_PER_SCAN = 10;
export const ERROR_MONITOR_POST_TAG = 'error-log';
export const ERROR_MONITOR_AUTHOR_NAME = 'error-monitor';

const HOUR_MS = 60 * 60 * 1000;
const DEFAULT_FETCH_LIMIT = 500;
const DAEMON_ERROR_THROTTLE_MS = 5 * 60 * 1000;

function clampInt(raw: string | undefined, fallback: number, min: number, max: number): number {
  const parsed = Number.parseInt((raw ?? '').trim(), 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
}

/** ERROR_MONITOR_INTERVAL_MINUTES(5~1440, 기본 60분)를 파싱한다. */
export function parseErrorMonitorIntervalMinutes(raw: string | undefined): number {
  return clampInt(
    raw,
    DEFAULT_ERROR_MONITOR_INTERVAL_MINUTES,
    MIN_ERROR_MONITOR_INTERVAL_MINUTES,
    MAX_ERROR_MONITOR_INTERVAL_MINUTES
  );
}

/** ERROR_MONITOR_ENABLED=false(또는 0/off/no)일 때만 비활성화한다. 기본 활성. */
export function parseErrorMonitorEnabled(raw: string | undefined): boolean {
  const value = (raw ?? '').trim().toLowerCase();
  if (!value) return true;
  return !['false', '0', 'off', 'no'].includes(value);
}

export function parseErrorMonitorLookbackHours(raw: string | undefined): number {
  return clampInt(
    raw,
    DEFAULT_ERROR_MONITOR_LOOKBACK_HOURS,
    MIN_ERROR_MONITOR_LOOKBACK_HOURS,
    MAX_ERROR_MONITOR_LOOKBACK_HOURS
  );
}

export function parseErrorMonitorCooldownHours(raw: string | undefined): number {
  return clampInt(
    raw,
    DEFAULT_ERROR_MONITOR_COOLDOWN_HOURS,
    MIN_ERROR_MONITOR_COOLDOWN_HOURS,
    MAX_ERROR_MONITOR_COOLDOWN_HOURS
  );
}

export function parseErrorMonitorMaxPostsPerScan(raw: string | undefined): number {
  return clampInt(
    raw,
    DEFAULT_ERROR_MONITOR_MAX_POSTS_PER_SCAN,
    MIN_ERROR_MONITOR_MAX_POSTS_PER_SCAN,
    MAX_ERROR_MONITOR_MAX_POSTS_PER_SCAN
  );
}

export type ErrorAlertLevel = 'ERROR' | 'CRITICAL';

/** code(또는 message fingerprint)별로 묶인 오류 그룹. */
export interface ErrorLogGroup {
  groupKey: string;
  code: string;
  fingerprint: string;
  level: ErrorAlertLevel;
  count: number;
  firstSeenAt: string;
  lastSeenAt: string;
  sampleMessage: string;
  loggerNames: string[];
  sampleContext?: unknown;
}

/** 메시지를 정규화해 8자리 hex fingerprint를 만든다(코드가 비어 있거나 LOG일 때 그룹 키로 사용). */
export function buildMessageFingerprint(message: string): string {
  const normalized = message.toLowerCase().replace(/\s+/g, ' ').trim().slice(0, 200);
  let hash = 0x811c9dc5;
  for (let i = 0; i < normalized.length; i += 1) {
    hash ^= normalized.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

export function resolveErrorCode(
  rawCode: string | null | undefined,
  message: string
): { code: string; fingerprint: string; groupKey: string } {
  const fingerprint = buildMessageFingerprint(message);
  const trimmed = (rawCode ?? '').trim();
  const usable = trimmed && trimmed.toUpperCase() !== 'LOG' ? trimmed : '';
  const sanitized = usable.replace(/[^A-Za-z0-9_.:-]/g, '_').slice(0, 64);
  const code = sanitized || `MSG_${fingerprint}`;
  return { code, fingerprint, groupKey: `code:${code}` };
}

function normalizeLevel(level: string | null | undefined): ErrorAlertLevel | null {
  const upper = (level ?? '').trim().toUpperCase();
  if (upper === 'CRITICAL') return 'CRITICAL';
  if (upper === 'ERROR') return 'ERROR';
  return null;
}

function parseTime(value: string | null | undefined): number {
  if (!value) return 0;
  const time = new Date(value).getTime();
  return Number.isFinite(time) ? time : 0;
}

/** error_logs 행을 level ERROR/CRITICAL만 남기고 code(또는 message fingerprint)별로 그룹핑한다. */
export function groupErrorLogs(rows: ErrorLogRow[]): ErrorLogGroup[] {
  const groups = new Map<string, ErrorLogGroup>();

  for (const row of rows) {
    const level = normalizeLevel(row.level);
    if (!level) continue;
    const message = (row.message ?? '').replace(/\s+/g, ' ').trim();
    const { code, fingerprint, groupKey } = resolveErrorCode(row.code, message);
    const createdAt = row.created_at || new Date(0).toISOString();
    const existing = groups.get(groupKey);
    const loggerName = (row.logger_name ?? '').trim();

    if (!existing) {
      groups.set(groupKey, {
        groupKey,
        code,
        fingerprint,
        level,
        count: 1,
        firstSeenAt: createdAt,
        lastSeenAt: createdAt,
        sampleMessage: message,
        loggerNames: loggerName ? [loggerName] : [],
        sampleContext: row.context,
      });
      continue;
    }

    existing.count += 1;
    if (level === 'CRITICAL') existing.level = 'CRITICAL';
    if (parseTime(createdAt) < parseTime(existing.firstSeenAt) || !existing.firstSeenAt) {
      existing.firstSeenAt = createdAt;
    }
    if (parseTime(createdAt) >= parseTime(existing.lastSeenAt)) {
      existing.lastSeenAt = createdAt;
      if (message) existing.sampleMessage = message;
      if (row.context !== undefined && row.context !== null) existing.sampleContext = row.context;
    }
    if (loggerName && !existing.loggerNames.includes(loggerName)) {
      existing.loggerNames.push(loggerName);
    }
  }

  return [...groups.values()].sort((a, b) => {
    if (a.level !== b.level) return a.level === 'CRITICAL' ? -1 : 1;
    if (b.count !== a.count) return b.count - a.count;
    return parseTime(b.lastSeenAt) - parseTime(a.lastSeenAt);
  });
}

const SENSITIVE_KEY_RE =
  /(secret|token|password|passwd|credential|api[_-]?key|service[_-]?role|authorization|^key$)/i;

function sanitizeValue(value: unknown, depth = 0): unknown {
  if (value === null || value === undefined) return value;
  if (typeof value === 'string') {
    return maskSecrets(value.length > 300 ? `${value.slice(0, 299)}…` : value);
  }
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  if (depth >= 2) return '[TRUNCATED]';
  if (Array.isArray(value)) {
    return value.slice(0, 10).map((item) => sanitizeValue(item, depth + 1));
  }
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    let count = 0;
    for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
      if (count >= 20) break;
      count += 1;
      out[key] = SENSITIVE_KEY_RE.test(key) ? '[REDACTED]' : sanitizeValue(val, depth + 1);
    }
    return out;
  }
  return String(value);
}

function formatContextBlock(context: unknown): string | null {
  if (context === null || context === undefined) return null;
  try {
    const sanitized = sanitizeValue(context);
    if (sanitized === undefined || sanitized === null) return null;
    const json = JSON.stringify(sanitized, null, 2);
    if (!json || json === '{}' || json === '[]') return null;
    return maskSecrets(json.length > 1200 ? `${json.slice(0, 1199)}…` : json);
  } catch {
    return null;
  }
}

function sanitizeInline(value: string, maxLength = 300): string {
  const normalized = maskSecrets(value.replace(/\s+/g, ' ').trim());
  if (normalized.length <= maxLength) return normalized;
  return `${normalized.slice(0, maxLength - 1).trimEnd()}…`;
}

/** 단일 오류 그룹 incident 게시글 본문을 만든다(시크릿 마스킹 포함). */
export function buildErrorIncidentPostBody(group: ErrorLogGroup, generatedAt: string): string {
  const lines: string[] = [
    `## 에러 로그 알림 — \`${group.code}\``,
    '',
    `- 레벨: ${group.level}`,
    `- 코드: \`${group.code}\``,
    `- 메시지 fingerprint: \`${group.fingerprint}\``,
    `- 최근 ${group.count}회 발생`,
    `- 최초 발생: ${group.firstSeenAt}`,
    `- 최근 발생: ${group.lastSeenAt}`,
    `- 감지 시각: ${generatedAt}`,
  ];
  if (group.loggerNames.length > 0) {
    lines.push(`- 로거: ${group.loggerNames.slice(0, 5).join(', ')}`);
  }
  lines.push(
    '',
    '### 최근 메시지',
    '',
    sanitizeInline(group.sampleMessage || '(메시지 없음)', 1000)
  );
  const contextBlock = formatContextBlock(group.sampleContext);
  if (contextBlock) {
    lines.push('', '### 컨텍스트', '', '```json', contextBlock, '```');
  }
  lines.push(
    '',
    '---',
    'error_logs에서 자동 감지된 오류 그룹이에요. 같은 code는 쿨다운 동안 재게시되지 않아요.'
  );
  return maskSecrets(lines.join('\n').trimEnd());
}

/** 대량 신규 그룹을 1건의 요약 incident 게시글 본문으로 만든다. */
export function buildErrorSummaryPostBody(groups: ErrorLogGroup[], generatedAt: string): string {
  const lines: string[] = [
    `## 에러 로그 다발 감지 — 신규 ${groups.length}개 그룹`,
    '',
    `error_logs에서 쿨다운이 지난 신규 ERROR/CRITICAL 그룹 ${groups.length}개가 한 번에 감지됐어요.`,
    '',
    `- 감지 시각: ${generatedAt}`,
    '- 아래 각 그룹은 쿨다운 이후 새로 알림 대상이 된 오류예요.',
    '',
  ];
  groups.forEach((group, index) => {
    lines.push(`### ${index + 1}. \`${group.code}\` (${group.level}, ${group.count}회)`);
    if (group.loggerNames.length > 0) {
      lines.push(`- 로거: ${group.loggerNames.slice(0, 3).join(', ')}`);
    }
    lines.push(`- 최근 발생: ${group.lastSeenAt}`);
    lines.push(`- 메시지: ${sanitizeInline(group.sampleMessage || '(메시지 없음)', 240)}`);
    lines.push('');
  });
  lines.push('---', 'error_logs에서 자동 감지된 오류 그룹 요약이에요.');
  return maskSecrets(lines.join('\n').trimEnd());
}

function isErrorMonitorPost(post: BoardPost): boolean {
  if (Array.isArray(post.tags) && post.tags.includes(ERROR_MONITOR_POST_TAG)) return true;
  return post.post_type === 'incident' && post.title.startsWith('[에러 알림]');
}

export interface ErrorMonitorRunResult {
  created: boolean;
  postIds: string[];
  createdCount: number;
  totalGroups: number;
  eligibleGroups: number;
  notifiedGroups: string[];
  skippedReason: 'no_source' | 'missing_table' | null;
  summary: string;
}

export interface ErrorMonitorServiceDeps {
  logger?: Logger;
  now?: () => Date;
  /** error_logs 조회 소스. null/미지정이면 조용히 건너뛴다. */
  source?: ErrorLogsSource | null;
  intervalMinutes?: number;
  lookbackHours?: number;
  cooldownHours?: number;
  maxPostsPerScan?: number;
  fetchLimit?: number;
}

interface HistoryEntry {
  lastNotifiedAtMs: number;
  record?: ErrorIncidentRecord;
}

function minIso(a: string | null | undefined, b: string): string {
  const aMs = parseTime(a);
  const bMs = parseTime(b);
  if (aMs === 0) return b;
  if (bMs === 0) return a ?? b;
  return aMs <= bMs ? (a as string) : b;
}

function maxIso(a: string | null | undefined, b: string): string {
  const aMs = parseTime(a);
  const bMs = parseTime(b);
  if (aMs === 0) return b;
  if (bMs === 0) return a ?? b;
  return aMs >= bMs ? (a as string) : b;
}

export class ErrorMonitorService {
  private readonly logger: Logger;
  private readonly nowFn: () => Date;
  private readonly source: ErrorLogsSource | null;
  private readonly intervalMs: number;
  private readonly lookbackMs: number;
  private readonly cooldownMs: number;
  private readonly maxPostsPerScan: number;
  private readonly fetchLimit: number;
  /** 알림 이력 테이블 미적용 환경 폴백: 프로세스 메모리 쿨다운. */
  private readonly memoryNotifiedAt = new Map<string, number>();
  private readonly daemonErrorThrottle = new Map<string, number>();
  private lastCheckedAt: number | null = null;
  private lastWatermarkAt: number | null = null;

  constructor(
    private readonly store: IBoardStore,
    deps: ErrorMonitorServiceDeps = {}
  ) {
    this.logger = deps.logger ?? createLogger('error-monitor');
    this.nowFn = deps.now ?? (() => new Date());
    this.source = deps.source ?? null;
    const intervalMinutes = Math.min(
      MAX_ERROR_MONITOR_INTERVAL_MINUTES,
      Math.max(
        MIN_ERROR_MONITOR_INTERVAL_MINUTES,
        deps.intervalMinutes ?? DEFAULT_ERROR_MONITOR_INTERVAL_MINUTES
      )
    );
    this.intervalMs = intervalMinutes * 60 * 1000;
    const lookbackHours = Math.min(
      MAX_ERROR_MONITOR_LOOKBACK_HOURS,
      Math.max(
        MIN_ERROR_MONITOR_LOOKBACK_HOURS,
        deps.lookbackHours ?? DEFAULT_ERROR_MONITOR_LOOKBACK_HOURS
      )
    );
    this.lookbackMs = lookbackHours * HOUR_MS;
    const cooldownHours = Math.min(
      MAX_ERROR_MONITOR_COOLDOWN_HOURS,
      Math.max(
        MIN_ERROR_MONITOR_COOLDOWN_HOURS,
        deps.cooldownHours ?? DEFAULT_ERROR_MONITOR_COOLDOWN_HOURS
      )
    );
    this.cooldownMs = cooldownHours * HOUR_MS;
    this.maxPostsPerScan = Math.min(
      MAX_ERROR_MONITOR_MAX_POSTS_PER_SCAN,
      Math.max(
        MIN_ERROR_MONITOR_MAX_POSTS_PER_SCAN,
        deps.maxPostsPerScan ?? DEFAULT_ERROR_MONITOR_MAX_POSTS_PER_SCAN
      )
    );
    this.fetchLimit = deps.fetchLimit ?? DEFAULT_FETCH_LIMIT;
  }

  private async loadState(): Promise<ErrorMonitorStateRecord | null> {
    if (typeof this.store.getErrorMonitorState !== 'function') return null;
    try {
      return await this.store.getErrorMonitorState();
    } catch (error) {
      this.logger.warn('에러 모니터 상태 테이블 조회 실패 — 게시글·메모리 기준 폴백', {
        error: error instanceof Error ? error.message : String(error),
      });
      return null;
    }
  }

  /** 마지막 스캔(메모리·상태 테이블·기존 error-log incident 게시글) 이후 간격이 지났는지 확인한다. */
  async isDue(): Promise<boolean> {
    const now = this.nowFn().getTime();
    if (this.lastCheckedAt !== null && now - this.lastCheckedAt < this.intervalMs) {
      return false;
    }
    let latest = parseTime((await this.loadState())?.last_scan_at);
    try {
      const posts = await this.store.listPosts({ postType: 'incident', limit: 100 });
      for (const post of posts) {
        if (!isErrorMonitorPost(post)) continue;
        latest = Math.max(latest, parseTime(post.created_at), parseTime(post.updated_at));
      }
    } catch (error) {
      this.logger.warn('에러 모니터 기존 게시글 조회 실패 — 상태 테이블·메모리 기준으로 판단', {
        error: error instanceof Error ? error.message : String(error),
      });
    }
    if (latest > 0 && now - latest < this.intervalMs) return false;
    return true;
  }

  /** 알림 이력(테이블 + 메모리 + 기존 incident 게시글 태그)을 groupKey별로 합친다. */
  private async loadNotificationHistory(): Promise<Map<string, HistoryEntry>> {
    const history = new Map<string, HistoryEntry>();

    if (typeof this.store.listErrorIncidentRecords === 'function') {
      try {
        const records = await this.store.listErrorIncidentRecords(500);
        for (const record of records) {
          history.set(record.group_key, {
            lastNotifiedAtMs: parseTime(record.last_notified_at),
            record,
          });
        }
      } catch (error) {
        this.logger.warn('에러 알림 이력 테이블 조회 실패 — 게시글·메모리 폴백 사용', {
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }

    for (const [groupKey, notifiedAt] of this.memoryNotifiedAt) {
      const existing = history.get(groupKey);
      if (!existing) {
        history.set(groupKey, { lastNotifiedAtMs: notifiedAt });
      } else {
        existing.lastNotifiedAtMs = Math.max(existing.lastNotifiedAtMs, notifiedAt);
      }
    }

    try {
      const posts = await this.store.listPosts({ postType: 'incident', limit: 100 });
      for (const post of posts) {
        if (!isErrorMonitorPost(post)) continue;
        const tags = Array.isArray(post.tags) ? post.tags : [];
        const notifiedAt = Math.max(parseTime(post.created_at), parseTime(post.updated_at));
        for (const tag of tags) {
          if (!tag.startsWith('code:')) continue;
          const groupKey = tag;
          const existing = history.get(groupKey);
          if (!existing) {
            history.set(groupKey, { lastNotifiedAtMs: notifiedAt });
          } else {
            existing.lastNotifiedAtMs = Math.max(existing.lastNotifiedAtMs, notifiedAt);
          }
        }
      }
    } catch (error) {
      this.logger.warn('에러 모니터 기존 게시글 조회 실패 — 이력 테이블·메모리 폴백 사용', {
        error: error instanceof Error ? error.message : String(error),
      });
    }

    return history;
  }

  private async resolveWorkspaceId(): Promise<string | null> {
    try {
      const workspace = await this.store.getDefaultWorkspace();
      return workspace?.id ?? null;
    } catch {
      return null;
    }
  }

  /** 데몬 치명 오류를 error_logs에 최소 기록한다(같은 code 5분 스로틀, 실패 시 조용히 무시). */
  async recordDaemonError(input: {
    level?: ErrorAlertLevel;
    code: string;
    message: string;
    context?: Record<string, unknown>;
  }): Promise<boolean> {
    if (!this.source?.insertErrorLog) return false;
    const now = this.nowFn().getTime();
    const last = this.daemonErrorThrottle.get(input.code) ?? 0;
    if (now - last < DAEMON_ERROR_THROTTLE_MS) return false;
    this.daemonErrorThrottle.set(input.code, now);
    try {
      return await this.source.insertErrorLog({
        level: input.level ?? 'ERROR',
        code: input.code,
        message: input.message,
        loggerName: 'agent-board-daemon',
        context: input.context,
      });
    } catch (error) {
      this.logger.warn('데몬 오류 error_logs 기록 실패', {
        code: input.code,
        error: error instanceof Error ? error.message : String(error),
      });
      return false;
    }
  }

  /** error_logs 조회 → 그룹핑 → 쿨다운·상한 적용 → incident 게시글 생성 → 이력/워터마크 저장. */
  async run(): Promise<ErrorMonitorRunResult> {
    const startedAt = this.nowFn();
    const startedAtMs = startedAt.getTime();
    const emptyResult = (
      skippedReason: ErrorMonitorRunResult['skippedReason'],
      summary: string
    ): ErrorMonitorRunResult => ({
      created: false,
      postIds: [],
      createdCount: 0,
      totalGroups: 0,
      eligibleGroups: 0,
      notifiedGroups: [],
      skippedReason,
      summary,
    });

    try {
      if (!this.source) {
        this.logger.info('에러 로그 모니터 데이터 소스 미설정 — 이번 스캔 건너뜀', {
          hint: 'ERROR_MONITOR_SUPABASE_URL/SERVICE_ROLE_KEY 또는 SUPABASE_URL/GATEWAY_SUPABASE_URL 설정 필요',
        });
        return emptyResult('no_source', 'error_logs 데이터 소스가 설정되지 않아 건너뛰었어요.');
      }

      const state = await this.loadState();
      const previousWatermarkMs = Math.max(
        parseTime(state?.last_scan_at),
        this.lastWatermarkAt ?? 0
      );
      const lookbackStartMs = startedAtMs - this.lookbackMs;
      const sinceMs =
        previousWatermarkMs > 0 ? Math.max(lookbackStartMs, previousWatermarkMs) : lookbackStartMs;
      const sinceIso = new Date(sinceMs).toISOString();

      const fetched = await this.source.fetchRecentErrors({
        since: sinceIso,
        limit: this.fetchLimit,
      });
      if (fetched.missingTable) {
        this.logger.info('error_logs 테이블 미적용 — 에러 모니터 스캔 건너뜀', { since: sinceIso });
        this.lastWatermarkAt = startedAtMs;
        return emptyResult('missing_table', 'error_logs 테이블이 없어 이번 스캔을 건너뛰었어요.');
      }

      const groups = groupErrorLogs(fetched.rows);
      const history = await this.loadNotificationHistory();
      const eligible = groups.filter((group) => {
        const lastNotifiedMs = history.get(group.groupKey)?.lastNotifiedAtMs ?? 0;
        return lastNotifiedMs === 0 || startedAtMs - lastNotifiedMs >= this.cooldownMs;
      });

      const workspaceId = await this.resolveWorkspaceId();
      const generatedAt = startedAt.toISOString();
      const postByGroup = new Map<string, string | null>();
      const postIds: string[] = [];

      if (eligible.length > 0 && eligible.length <= this.maxPostsPerScan) {
        for (const group of eligible) {
          const post = await this.store.createPost({
            workspace_id: workspaceId,
            title: `[에러 알림] ${group.code} — ${sanitizeInline(group.sampleMessage || '오류 감지', 80)}`,
            body_md: buildErrorIncidentPostBody(group, generatedAt),
            post_type: 'incident',
            status: 'inbox',
            priority: group.level === 'CRITICAL' ? 'high' : 'normal',
            author_type: 'system',
            author_name: ERROR_MONITOR_AUTHOR_NAME,
            author_agent_id: null,
            tags: [ERROR_MONITOR_POST_TAG, group.groupKey],
            auto_dispatch_pm: false,
          });
          postIds.push(post.id);
          postByGroup.set(group.groupKey, post.id);
        }
      } else if (eligible.length > this.maxPostsPerScan) {
        const codeTags: string[] = [];
        for (const group of eligible) {
          if (!codeTags.includes(group.groupKey) && codeTags.length < 50) {
            codeTags.push(group.groupKey);
          }
        }
        const post = await this.store.createPost({
          workspace_id: workspaceId,
          title: `[에러 알림] 신규 오류 그룹 ${eligible.length}개 감지`,
          body_md: buildErrorSummaryPostBody(eligible, generatedAt),
          post_type: 'incident',
          status: 'inbox',
          priority: eligible.some((g) => g.level === 'CRITICAL') ? 'high' : 'normal',
          author_type: 'system',
          author_name: ERROR_MONITOR_AUTHOR_NAME,
          author_agent_id: null,
          tags: [ERROR_MONITOR_POST_TAG, ...codeTags],
          auto_dispatch_pm: false,
        });
        postIds.push(post.id);
        for (const group of eligible) postByGroup.set(group.groupKey, post.id);
      }

      for (const group of eligible) {
        if (postByGroup.has(group.groupKey)) {
          this.memoryNotifiedAt.set(group.groupKey, startedAtMs);
        }
      }

      if (groups.length > 0 && typeof this.store.upsertErrorIncidentRecords === 'function') {
        const records: UpsertErrorIncidentInput[] = groups.map((group) => {
          const entry = history.get(group.groupKey);
          const existing = entry?.record;
          const notifiedNow = postByGroup.has(group.groupKey);
          const lastNotifiedMs = notifiedNow ? startedAtMs : (entry?.lastNotifiedAtMs ?? 0);
          return {
            group_key: group.groupKey,
            code: group.code,
            fingerprint: group.fingerprint,
            first_seen_at: minIso(existing?.first_seen_at, group.firstSeenAt),
            last_seen_at: maxIso(existing?.last_seen_at, group.lastSeenAt),
            last_notified_at: lastNotifiedMs > 0 ? new Date(lastNotifiedMs).toISOString() : null,
            last_notified_post_id: notifiedNow
              ? (postByGroup.get(group.groupKey) ?? null)
              : (existing?.last_notified_post_id ?? null),
            notify_count:
              (existing?.notify_count ?? (entry?.lastNotifiedAtMs ? 1 : 0)) + (notifiedNow ? 1 : 0),
          };
        });
        try {
          await this.store.upsertErrorIncidentRecords(records);
        } catch (error) {
          this.logger.warn('에러 알림 이력 저장 실패 — 메모리·게시글 폴백 유지', {
            error: error instanceof Error ? error.message : String(error),
          });
        }
      }

      if (typeof this.store.saveErrorMonitorState === 'function') {
        const lastLogAt = fetched.rows.reduce<string | null>((latest, row) => {
          if (!row.created_at) return latest;
          return latest === null || parseTime(row.created_at) > parseTime(latest)
            ? row.created_at
            : latest;
        }, null);
        try {
          await this.store.saveErrorMonitorState({
            last_scan_at: startedAt.toISOString(),
            last_error_log_at: lastLogAt,
          });
        } catch (error) {
          this.logger.warn('에러 모니터 워터마크 저장 실패 — 메모리 기준으로 계속', {
            error: error instanceof Error ? error.message : String(error),
          });
        }
      }

      this.lastWatermarkAt = startedAtMs;

      const createdCount = postIds.length;
      const notifiedGroups = eligible
        .filter((group) => postByGroup.has(group.groupKey))
        .map((group) => group.groupKey);
      const summary =
        createdCount === 0
          ? `신규 알림 대상 오류 그룹이 없어 게시글을 만들지 않았어요 (감지 그룹 ${groups.length}개, 쿨다운 중 ${groups.length - eligible.length}개).`
          : eligible.length > this.maxPostsPerScan
            ? `신규 오류 그룹 ${eligible.length}개를 요약 게시글 1건으로 알렸어요.`
            : `신규 오류 그룹 ${createdCount}건을 incident 게시글로 알렸어요.`;

      this.logger.info('에러 로그 모니터 스캔 완료', {
        totalGroups: groups.length,
        eligibleGroups: eligible.length,
        createdCount,
        postIds,
      });

      return {
        created: createdCount > 0,
        postIds,
        createdCount,
        totalGroups: groups.length,
        eligibleGroups: eligible.length,
        notifiedGroups,
        skippedReason: null,
        summary,
      };
    } finally {
      this.lastCheckedAt = this.nowFn().getTime();
    }
  }
}
