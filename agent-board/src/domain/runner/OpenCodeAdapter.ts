// OpenCodeAdapter.ts - OpenCode CLI 직접 실행 어댑터 (B안: Zen 직통 + 키 로테이션)
//
// 배경: Zen 무료 모델(opencode/*)은 서버가 진짜 OpenCode 클라이언트 요청만 무료로 허용한다.
// 게이트웨이 경유 시 shim이 텍스트 전용이라 도구 호출이 막히므로, 이 어댑터는
// `opencode run`을 subprocess로 띄워 Zen에 직접 붙고, 키 로테이션은 어댑터가 담당한다.

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import type { DaemonEnv } from '../../config/env.ts';
import { materializeAgentRunBundle } from '../agents/ProfileMaterializer.ts';
import { buildChildProcessEnv } from '../security/childEnv.ts';
import { maskSecrets } from '../security/secretMasker.ts';
import type { AgentProfile, ReasoningEffort } from '../types.ts';
import { createRunTimeoutGuard, terminateProcessTree } from './ClaudeDirectAdapter.ts';
import {
  type ExecutionAdapter,
  type RunExecutionRequest,
  type RunExecutionResult,
  withExecutedWorkingDir,
} from './ExecutionAdapter.ts';

/**
 * OpenCode Zen 무료 모델 허용목록.
 * 유료 모델이나 기타 무료 모델은 사용하지 않고 이 3개 중에서만 고른다.
 */
export const OPENCODE_FREE_MODELS = [
  'opencode/deepseek-v4.1-flash-free',
  'opencode/hy4-flash-free',
  'opencode/muse-ember-1.1-free',
] as const;

/** 직통 기본 모델: 게이트웨이를 거치지 않는 OpenCode Zen 무료 모델 */
export const DEFAULT_OPENCODE_MODEL = OPENCODE_FREE_MODELS[0];

const KEY_CACHE_TTL_MS = 5 * 60_000;
const KEY_EXHAUSTED_TTL_MS = 6 * 60 * 60_000;
const KEY_COOLDOWN_TTL_MS = 3 * 60_000;
/** 비정상 종료·누수 시에도 유휴 판정이 영구 잠기지 않도록 두는 활성 리스 TTL */
const KEY_ACTIVE_LEASE_TTL_MS = 30 * 60_000;

/**
 * OpenCode CLI는 도구 호출 1건마다 step_finish를 1회 발행한다.
 * Claude 기준의 에이전트 max_turns(예: 서브에이전트 20, PM 35)를 그대로 스텝 수에 대입하면
 * 정상 코딩·디버깅 작업(통상 35~90스텝)이 중간에 강제 중단되므로 도구 세분도 배수를 둔다.
 */
export const OPENCODE_STEPS_PER_TURN = 5;
/** 무한 루프 방지를 위한 단일 OpenCode 실행의 절대 스텝 상한 */
export const OPENCODE_MAX_STEPS_CAP = 250;

/** 에이전트 max_turns 설정을 OpenCode step_finish 상한으로 환산한다. 0 이하면 제한 없음. */
export function resolveOpenCodeMaxSteps(
  maxTurns: number | null | undefined,
  stepsPerTurn = OPENCODE_STEPS_PER_TURN
): number {
  if (typeof maxTurns !== 'number' || !Number.isFinite(maxTurns) || maxTurns <= 0) return 0;
  const multiplier = Number.isFinite(stepsPerTurn) && stepsPerTurn > 0 ? stepsPerTurn : 1;
  return Math.min(OPENCODE_MAX_STEPS_CAP, Math.max(1, Math.round(maxTurns * multiplier)));
}

/** OpenCode step_finish reason이 최종 응답 종료(도구 루프 종료)인지 판별한다. */
export function isTerminalOpenCodeStepReason(reason: string | undefined): boolean {
  const normalized = reason?.trim().toLowerCase();
  return (
    normalized === 'stop' ||
    normalized === 'end_turn' ||
    normalized === 'end-turn' ||
    normalized === 'length'
  );
}

export interface ResolveOpenCodeBinaryDeps {
  platform?: string;
  env?: Record<string, string | undefined>;
  exists?: (path: string) => boolean;
}

/**
 * Windows에서 npm `.cmd` 심 대신 실제 exe를 찾아 반환한다.
 * `.cmd` 경유 시 긴 프롬프트 인자가 cmd 특수문자 검증에 걸려 실행 자체가 거부되므로,
 * `@opencode/cli` 등 패키지가 배포한 `opencode.exe`를 직접 실행한다.
 */
export function resolveOpenCodeBinary(bin: string, deps: ResolveOpenCodeBinaryDeps = {}): string {
  const trimmed = bin.trim();
  if (!trimmed) return bin;
  const platform = deps.platform ?? process.platform;
  if (platform !== 'win32') return trimmed;
  if (/[\\/]/.test(trimmed) || /\.(exe|cmd|bat|ps1)$/i.test(trimmed)) return trimmed;

  const exists = deps.exists ?? existsSync;
  const env = deps.env ?? process.env;
  const candidates: string[] = [];
  const appdata = env.APPDATA?.trim();
  if (appdata) {
    candidates.push(
      join(appdata, 'npm', 'node_modules', '@opencode', 'cli', 'bin', 'opencode.exe'),
      join(appdata, 'npm', 'node_modules', 'opencode-ai', 'bin', 'opencode.exe')
    );
  }
  const home = env.USERPROFILE?.trim() || homedir();
  candidates.push(
    join(home, '.bun', 'bin', 'opencode.exe'),
    join(home, '.opencode', 'bin', 'opencode.exe')
  );
  for (const dir of (env.PATH ?? '').split(';')) {
    const trimmedDir = dir.trim();
    if (trimmedDir) candidates.push(join(trimmedDir, 'opencode.exe'));
  }
  for (const candidate of candidates) {
    if (exists(candidate)) return candidate;
  }
  return trimmed;
}

interface StreamEventParsed {
  eventType: 'system' | 'assistant' | 'tool_use' | 'tool_result' | 'status' | 'error';
  message: string;
  sessionId?: string;
  model?: string;
  inputTokens?: number;
  outputTokens?: number;
  costUsd?: number;
  /** step_finish 이벤트의 토큰은 누적해야 한다 */
  accumulateTokens?: boolean;
  /** step_finish의 종료 사유 (tool-calls, stop, error 등) */
  stepReason?: string;
  finalText?: string;
  errorDetail?: string;
  raw?: Record<string, unknown>;
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
}

function asString(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

function asNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

/** OpenCode `--format json` NDJSON 1줄을 구조화 이벤트로 해석한다. */
export function parseOpenCodeStreamLine(line: string): StreamEventParsed | null {
  const trimmed = line.trim();
  if (!trimmed) return null;

  let obj: Record<string, unknown>;
  try {
    obj = JSON.parse(trimmed) as Record<string, unknown>;
  } catch {
    return { eventType: 'assistant', message: trimmed.slice(0, 1000) };
  }

  const type = asString(obj.type) ?? '';
  const part = asRecord(obj.part);
  const sessionId = asString(obj.sessionID) ?? asString(part.sessionID);

  if (type === 'step_start') {
    return { eventType: 'system', message: 'OpenCode 세션 시작', sessionId };
  }

  if (type === 'text') {
    const text = asString(part.text);
    if (!text?.trim()) return null;
    return {
      eventType: 'assistant',
      message: text.trim().slice(0, 2000),
      sessionId,
      finalText: text,
    };
  }

  if (type === 'tool_use') {
    const tool = asString(part.tool) ?? 'unknown';
    const state = asRecord(part.state);
    const title = asString(state.title);
    return {
      eventType: 'tool_use',
      message: title ? `도구 호출: ${tool} (${title})` : `도구 호출: ${tool}`,
      sessionId,
      raw: { tool },
    };
  }

  if (type === 'step_finish') {
    const tokens = asRecord(part.tokens);
    const reason = asString(part.reason);
    const isError = reason === 'error';
    return {
      eventType: isError ? 'error' : 'status',
      message: isError ? 'OpenCode 실행 중 오류가 보고되었어요.' : '단계가 완료되었어요.',
      sessionId,
      inputTokens: asNumber(tokens.input) ?? 0,
      outputTokens: asNumber(tokens.output) ?? 0,
      costUsd: asNumber(part.cost) ?? 0,
      accumulateTokens: true,
      stepReason: reason,
      errorDetail: isError ? (reason ?? 'error') : undefined,
    };
  }

  if (type === 'error') {
    const error = asRecord(obj.error);
    const data = asRecord(error.data);
    const detail =
      asString(data.message) ??
      asString(error.message) ??
      asString(error.name) ??
      '알 수 없는 오류';
    return { eventType: 'error', message: `실행 실패: ${detail}`, sessionId, errorDetail: detail };
  }

  return null;
}

/** OpenCode Zen 무료 허용목록에 있는 모델인지 판별한다. */
export function isAllowedOpenCodeModel(modelId: string | null | undefined): boolean {
  const trimmed = (modelId ?? '').trim();
  return (OPENCODE_FREE_MODELS as readonly string[]).includes(trimmed);
}

/** 직통 모델 정규화: 무료 허용목록 밖의 모델(유료·타 제공사 포함)은 기본 무료 모델로 교정한다. */
export function normalizeOpenCodeModelId(modelId: string | null | undefined): string {
  const trimmed = (modelId ?? '').trim();
  return isAllowedOpenCodeModel(trimmed) ? trimmed : DEFAULT_OPENCODE_MODEL;
}

/** 폴백 모델도 무료 허용목록 안에서만 허용하고, 그 외에는 null로 둔다. */
export function normalizeOpenCodeFallbackModelId(
  modelId: string | null | undefined
): string | null {
  const trimmed = (modelId ?? '').trim();
  return isAllowedOpenCodeModel(trimmed) ? trimmed : null;
}

/** 주 모델 → 지정 폴백 → 나머지 무료 허용 모델 순으로 쿼터 소진 시 시도할 후보열을 만든다. */
export function buildOpenCodeModelCandidates(
  modelId: string | null | undefined,
  fallbackModelId?: string | null
): string[] {
  const candidates = [normalizeOpenCodeModelId(modelId)];
  const fallback = normalizeOpenCodeFallbackModelId(fallbackModelId);
  if (fallback && !candidates.includes(fallback)) candidates.push(fallback);
  for (const model of OPENCODE_FREE_MODELS) {
    if (!candidates.includes(model)) candidates.push(model);
  }
  return candidates;
}

const CLAUDE_TO_OPENCODE_ACTION: Record<string, string> = {
  read: 'read',
  grep: 'grep',
  glob: 'glob',
  ls: 'list',
  list: 'list',
  edit: 'edit',
  write: 'write',
  bash: 'shell',
  shell: 'shell',
  task: 'task',
  webfetch: 'webfetch',
  websearch: 'websearch',
  todowrite: 'todowrite',
  todoread: 'todoread',
  skill: 'skill',
  question: 'question',
};

const WRITE_ACTIONS = ['edit', 'write', 'shell'] as const;

/** Claude 도구명을 OpenCode 권한 action명으로 변환한다. MCP 도구(mcp__*)는 서버 설정이 담당하므로 제외한다. */
export function toOpenCodeAction(toolName: string): string | null {
  const lower = toolName.trim().toLowerCase();
  if (!lower || lower.startsWith('mcp__') || lower.startsWith('mcp_')) return null;
  return CLAUDE_TO_OPENCODE_ACTION[lower] ?? lower;
}

export interface OpenCodePermissionEntry {
  action: string;
  resource: '*';
  effect: 'deny';
}

/**
 * 허용목록/차단목록을 OpenCode permissions(deny 목록)로 변환한다.
 * 기본값은 전체 허용이므로, 쓰기류 도구와 명시 차단만 deny로 선언한다.
 * MCP 도구는 권한 목록과 무관하게 허용되며(게시판 기록용), read_only에서도 댓글 기록이 가능하다.
 */
export function buildOpenCodePermissions(agent: {
  permission_mode: AgentProfile['permission_mode'];
  allowed_tools: string[];
  disallowed_tools: string[];
}): OpenCodePermissionEntry[] {
  const denied = new Set<string>();
  for (const tool of agent.disallowed_tools) {
    const action = toOpenCodeAction(tool);
    if (action) denied.add(action);
  }

  if (agent.permission_mode === 'read_only') {
    for (const action of WRITE_ACTIONS) denied.add(action);
  } else if (agent.allowed_tools.length > 0) {
    const allowed = new Set(
      agent.allowed_tools
        .map((tool) => toOpenCodeAction(tool))
        .filter((action): action is string => action !== null)
    );
    for (const action of WRITE_ACTIONS) {
      if (!allowed.has(action)) denied.add(action);
    }
  }

  return [...denied]
    .sort()
    .map((action) => ({ action, resource: '*' as const, effect: 'deny' as const }));
}

/** Claude mcp-config({mcpServers})를 OpenCode V2 mcp.servers 형식으로 변환한다. */
export function convertClaudeMcpServersToOpenCode(
  mcpServers: Record<string, unknown>
): Record<string, unknown> {
  const servers: Record<string, unknown> = {};
  for (const [slug, rawEntry] of Object.entries(mcpServers)) {
    const entry = asRecord(rawEntry);
    const command = asString(entry.command);
    const url = asString(entry.url);
    if (command) {
      const args = Array.isArray(entry.args)
        ? entry.args.filter((arg): arg is string => typeof arg === 'string')
        : [];
      const env = asRecord(entry.env);
      servers[slug] = {
        type: 'local',
        command: [command, ...args],
        ...(Object.keys(env).length > 0 ? { environment: env } : {}),
        enabled: true,
      };
    } else if (url) {
      const headers = asRecord(entry.headers);
      servers[slug] = {
        type: 'remote',
        url,
        ...(Object.keys(headers).length > 0 ? { headers } : {}),
        enabled: true,
      };
    }
  }
  return servers;
}

/** 런타임 opencode.json 본문을 만든다 (agents.<slug> + mcp.servers). */
export function buildOpenCodeConfig(params: {
  modelId: string;
  agentSlug: string;
  description: string;
  systemPrompt: string;
  permissions: OpenCodePermissionEntry[];
  mcpServersClaude: Record<string, unknown>;
}): Record<string, unknown> {
  const servers = convertClaudeMcpServersToOpenCode(params.mcpServersClaude);
  return {
    $schema: 'https://opencode.ai/config.json',
    model: params.modelId,
    agents: {
      [params.agentSlug]: {
        description: params.description,
        mode: 'primary',
        system: params.systemPrompt,
        ...(params.permissions.length > 0 ? { permissions: params.permissions } : {}),
      },
    },
    ...(Object.keys(servers).length > 0 ? { mcp: { servers } } : {}),
  };
}

/**
 * OpenCode `--session`에 넘길 수 있는 세션 ID만 남긴다.
 * OpenCode 세션 ID는 `ses_` 접두사 형식이며, Claude Direct 등 다른 어댑터의 UUID 세션을 그대로
 * 넘기면 CLI가 `Expected a string starting with "ses"` 오류로 즉시 실패한다.
 */
export function normalizeOpenCodeResumeSessionId(
  sessionId: string | null | undefined
): string | null {
  const trimmed = (sessionId ?? '').trim();
  if (!trimmed.startsWith('ses_')) return null;
  return trimmed;
}

/**
 * `opencode run` 인자 배열을 조립한다. 설정 디렉터리/agent 정의는 런타임 파일이 담당하고,
 * 프롬프트 본문은 인자가 아닌 stdin으로 전달한다 (Windows .cmd 인자 검증/길이 제한 회피).
 */
export function buildOpenCodeArgs(params: {
  agentSlug: string;
  modelId: string;
  reasoningEffort?: ReasoningEffort;
  permissionMode?: AgentProfile['permission_mode'];
  resumeSessionId?: string | null;
  worktreeName?: string | null;
}): string[] {
  // OpenCode CLI에는 --max-turns/--max-budget-usd 같은 상한 플래그가 없어
  // 예산·턴 상한은 runOnce의 스트림 처리에서 step_finish 누적값으로 직접 차단한다.
  const args: string[] = [
    'run',
    // --standalone: 실행마다 개인 서버를 띄워 런타임 설정을 확실히 반영한다 (백그라운드 서비스 캐시 우회).
    '--standalone',
    '--format',
    'json',
    '--model',
    params.modelId,
    '--agent',
    params.agentSlug,
  ];
  const resumeSessionId = normalizeOpenCodeResumeSessionId(params.resumeSessionId);
  if (resumeSessionId) {
    args.push('--session', resumeSessionId);
  }
  if (params.worktreeName?.trim()) {
    // `opencode run --worktree[=name]`은 선택 인자 문법이므로 `=` 결합으로 전달해야
    // 지정 이름으로 워크트리가 생성되고 이름이 positional message로 오해되지 않는다.
    args.push(`--worktree=${params.worktreeName.trim()}`);
  }
  if (
    params.reasoningEffort === 'high' ||
    params.reasoningEffort === 'xhigh' ||
    params.reasoningEffort === 'max'
  ) {
    args.push('--thinking');
  }
  if (params.permissionMode !== 'read_only') {
    args.push('--auto');
  }
  return args;
}

/** Zen 무료 쿼터 소진 오류인지 판별한다 (키 로테이션 + 장기 소진 마킹 트리거). */
export function isOpenCodeQuotaError(text: string): boolean {
  return /FreeUsageLimitError|free usage limit|provider\.free-limit|used today's free|used this period's free allowance|daily (?:limit|quota)/i.test(
    text
  );
}

/** 일시적 요청 제한(429·rate limit·동시성 과부하)인지 판별한다 (짧은 쿨다운 후 다른 유휴 키로 재시도). */
export function isOpenCodeRateLimitError(text: string): boolean {
  if (isOpenCodeQuotaError(text)) return false;
  return /\b429\b|too many requests|rate[- ]?limit|requests per (?:minute|second)|concurrent(?:ly)?.*limit|temporarily overloaded|usage limit/i.test(
    text
  );
}

export interface OpenCodeKeyUsage {
  requests: number;
  steps: number;
  tokens: number;
  lastUsedAt: number;
}

interface PersistedKeyRotatorState {
  version: 1;
  day: string;
  exhaustedUntil: Record<string, number>;
  cooldownUntil: Record<string, number>;
  usage: Record<string, OpenCodeKeyUsage>;
}

function hashApiKey(apiKey: string): string {
  return createHash('sha256').update(apiKey).digest('hex').slice(0, 16);
}

function utcDayKey(timestampMs: number): string {
  return new Date(timestampMs).toISOString().slice(0, 10);
}

const EMPTY_USAGE: OpenCodeKeyUsage = { requests: 0, steps: 0, tokens: 0, lastUsedAt: 0 };

export interface OpenCodeKeyRotatorOptions {
  supabaseUrl: string;
  serviceRoleKey: string;
  fetchImpl?: typeof fetch;
  now?: () => number;
  cacheTtlMs?: number;
  exhaustedTtlMs?: number;
  cooldownTtlMs?: number;
  activeLeaseTtlMs?: number;
  /** 소진·쿨다운·당일 사용량(키 해시만 저장, 평문 키 미저장)을 재시작 간 유지할 파일 경로 */
  stateFilePath?: string | null;
}

/**
 * Supabase gateway_api_keys의 opencode 키를 로테이션한다.
 * 단순 순환 대신 ① 소진·쿨다운 제외 → ② 현재 미실행(유휴) 키 우선 →
 * ③ 당일 사용량(스텝·요청 수)이 적은 여유 키 우선 → ④ 모델별 라운드로빈 순서로 선택한다.
 */
export class OpenCodeKeyRotator {
  private cache: string[] = [];
  private cachedAt = 0;
  private readonly cursorsByModel = new Map<string, number>();
  private readonly exhaustedUntil = new Map<string, number>();
  private readonly cooldownUntil = new Map<string, number>();
  private readonly activeLeases = new Map<string, number[]>();
  private readonly usageByScope = new Map<string, OpenCodeKeyUsage>();
  private usageDay: string;
  private readonly fetchImpl: typeof fetch;
  private readonly now: () => number;
  private readonly stateFilePath: string | null;

  constructor(private readonly options: OpenCodeKeyRotatorOptions) {
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.now = options.now ?? Date.now;
    this.stateFilePath = options.stateFilePath?.trim() || null;
    this.usageDay = utcDayKey(this.now());
    this.loadPersistedState();
  }

  async listKeys(forceRefresh = false): Promise<string[]> {
    const ttl = this.options.cacheTtlMs ?? KEY_CACHE_TTL_MS;
    if (!forceRefresh && this.cache.length > 0 && this.now() - this.cachedAt < ttl) {
      return this.cache;
    }
    const baseUrl = this.options.supabaseUrl.trim().replace(/\/+$/, '');
    const serviceRoleKey = this.options.serviceRoleKey.trim();
    if (!baseUrl || !serviceRoleKey) return this.cache;
    try {
      const url = `${baseUrl}/rest/v1/gateway_api_keys?select=api_key&enabled=eq.true&provider=eq.opencode&order=created_at.asc`;
      const res = await this.fetchImpl(url, {
        headers: {
          apikey: serviceRoleKey,
          Authorization: `Bearer ${serviceRoleKey}`,
        },
      });
      if (!res.ok) return this.cache;
      const rows = (await res.json()) as Array<{ api_key?: unknown }>;
      const keys = rows
        .map((row) => (typeof row.api_key === 'string' ? row.api_key.trim() : ''))
        .filter((key) => key.length > 0);
      if (keys.length > 0) {
        this.cache = keys;
        this.cachedAt = this.now();
      }
    } catch {
      // 조회 실패 시 캐시를 그대로 쓴다 (없으면 호출 측이 환경변수 폴백을 시도).
    }
    return this.cache;
  }

  private static scopeKey(modelId: string | undefined, keyHash: string): string {
    const normalizedModel = modelId?.trim();
    return normalizedModel ? `${normalizedModel}\u0000${keyHash}` : keyHash;
  }

  private ensureUsageDay(now: number): void {
    const today = utcDayKey(now);
    if (today !== this.usageDay) {
      this.usageDay = today;
      this.usageByScope.clear();
    }
  }

  private pruneLeases(keyHash: string, now: number): number[] {
    const list = this.activeLeases.get(keyHash);
    if (!list || list.length === 0) return [];
    const leaseTtl = this.options.activeLeaseTtlMs ?? KEY_ACTIVE_LEASE_TTL_MS;
    const alive = list.filter((ts) => now - ts < leaseTtl);
    if (alive.length === 0) {
      this.activeLeases.delete(keyHash);
      return [];
    }
    if (alive.length !== list.length) {
      this.activeLeases.set(keyHash, alive);
    }
    return alive;
  }

  private isExhaustedAt(key: string, modelId: string | undefined, now: number): boolean {
    const hash = hashApiKey(key);
    if ((this.exhaustedUntil.get(hash) ?? 0) > now) return true;
    const normalizedModel = modelId?.trim();
    if (!normalizedModel) return false;
    return (this.exhaustedUntil.get(OpenCodeKeyRotator.scopeKey(normalizedModel, hash)) ?? 0) > now;
  }

  private isCoolingDownAt(key: string, modelId: string | undefined, now: number): boolean {
    const hash = hashApiKey(key);
    if ((this.cooldownUntil.get(hash) ?? 0) > now) return true;
    const normalizedModel = modelId?.trim();
    if (!normalizedModel) return false;
    return (this.cooldownUntil.get(OpenCodeKeyRotator.scopeKey(normalizedModel, hash)) ?? 0) > now;
  }

  private getActiveCountAt(key: string, now: number): number {
    return this.pruneLeases(hashApiKey(key), now).length;
  }

  private getUsageAt(key: string, modelId: string | undefined): OpenCodeKeyUsage {
    const hash = hashApiKey(key);
    return this.usageByScope.get(OpenCodeKeyRotator.scopeKey(modelId, hash)) ?? EMPTY_USAGE;
  }

  /** 키 실행 시작을 기록해 동시 실행 중인 다른 작업이 유휴 키를 우선 고르게 한다. */
  acquireKey(key: string): void {
    const now = this.now();
    const hash = hashApiKey(key);
    const alive = this.pruneLeases(hash, now);
    alive.push(now);
    this.activeLeases.set(hash, alive);
  }

  /** 키 실행 종료를 기록한다. */
  releaseKey(key: string): void {
    const now = this.now();
    const hash = hashApiKey(key);
    const alive = this.pruneLeases(hash, now);
    if (alive.length > 0) alive.pop();
    if (alive.length === 0) {
      this.activeLeases.delete(hash);
    } else {
      this.activeLeases.set(hash, alive);
    }
  }

  /** 현재 이 키에서 실행 중인 활성 작업 수를 반환한다. */
  getActiveCount(key: string): number {
    return this.getActiveCountAt(key, this.now());
  }

  /** 특정 키(또는 모델 조합)의 당일 누적 사용량을 반환한다. */
  getUsage(key: string, modelId?: string): OpenCodeKeyUsage {
    this.ensureUsageDay(this.now());
    return { ...this.getUsageAt(key, modelId) };
  }

  /** 실행이 끝난 키의 당일 사용량(요청·스텝·토큰)을 누적한다. */
  recordUsage(
    key: string,
    modelId: string | undefined,
    usage: { steps?: number; inputTokens?: number; outputTokens?: number }
  ): void {
    const now = this.now();
    this.ensureUsageDay(now);
    const hash = hashApiKey(key);
    const stepsDelta = Math.max(0, Math.round(usage.steps ?? 0));
    const tokensDelta = Math.max(
      0,
      Math.round((usage.inputTokens ?? 0) + (usage.outputTokens ?? 0))
    );
    const scopes = modelId?.trim() ? [OpenCodeKeyRotator.scopeKey(modelId, hash), hash] : [hash];
    for (const scope of scopes) {
      const prev = this.usageByScope.get(scope) ?? EMPTY_USAGE;
      this.usageByScope.set(scope, {
        requests: prev.requests + 1,
        steps: prev.steps + stepsDelta,
        tokens: prev.tokens + tokensDelta,
        lastUsedAt: now,
      });
    }
    this.savePersistedState();
  }

  /**
   * 소진·쿨다운 키를 제외하고 ① 유휴(active 적은 순) → ② 당일 사용량이 적은 여유 키 →
   * ③ 최근 덜 호출된 키 → ④ 모델별 라운드로빈 순서로 정렬한 시도 순서를 반환한다.
   */
  async pickOrder(modelId?: string): Promise<string[]> {
    const keys = await this.listKeys();
    if (keys.length === 0) return [];
    const now = this.now();
    this.ensureUsageDay(now);

    const nonExhausted = keys.filter((key) => !this.isExhaustedAt(key, modelId, now));
    const fullyAvailable = nonExhausted.filter((key) => !this.isCoolingDownAt(key, modelId, now));
    const pool =
      fullyAvailable.length > 0 ? fullyAvailable : nonExhausted.length > 0 ? nonExhausted : keys;

    const cursorKey = modelId?.trim() || '__default__';
    const cursor = (this.cursorsByModel.get(cursorKey) ?? 0) % pool.length;

    const ranked = pool
      .map((key, index) => {
        const modelUsage = this.getUsageAt(key, modelId);
        const totalUsage = this.getUsageAt(key, undefined);
        return {
          key,
          index,
          offset: (index - cursor + pool.length) % pool.length,
          active: this.getActiveCountAt(key, now),
          modelSteps: modelUsage.steps,
          modelRequests: modelUsage.requests,
          totalSteps: totalUsage.steps,
          totalRequests: totalUsage.requests,
          lastUsedAt: modelUsage.lastUsedAt || totalUsage.lastUsedAt,
        };
      })
      .sort((a, b) => {
        if (a.active !== b.active) return a.active - b.active;
        if (a.modelSteps !== b.modelSteps) return a.modelSteps - b.modelSteps;
        if (a.modelRequests !== b.modelRequests) return a.modelRequests - b.modelRequests;
        if (a.totalSteps !== b.totalSteps) return a.totalSteps - b.totalSteps;
        if (a.totalRequests !== b.totalRequests) return a.totalRequests - b.totalRequests;
        if (a.lastUsedAt !== b.lastUsedAt) return a.lastUsedAt - b.lastUsedAt;
        return a.offset - b.offset;
      });

    const selected = ranked[0];
    if (selected) {
      this.cursorsByModel.set(cursorKey, (selected.index + 1) % pool.length);
    }
    return ranked.map((item) => item.key);
  }

  /** 특정 키(또는 모델 조합)가 TTL 동안 소진 처리됐는지 반환한다. */
  isExhausted(key: string, modelId?: string): boolean {
    return this.isExhaustedAt(key, modelId, this.now());
  }

  /** 특정 키(또는 모델 조합)가 일시적 429 쿨다운 중인지 반환한다. */
  isCoolingDown(key: string, modelId?: string): boolean {
    return this.isCoolingDownAt(key, modelId, this.now());
  }

  markExhausted(key: string, modelId?: string): void {
    const ttl = this.options.exhaustedTtlMs ?? KEY_EXHAUSTED_TTL_MS;
    const scope = OpenCodeKeyRotator.scopeKey(modelId, hashApiKey(key));
    this.exhaustedUntil.set(scope, this.now() + ttl);
    this.savePersistedState();
  }

  markCooldown(key: string, modelId?: string, ttlMs?: number): void {
    const ttl = ttlMs ?? this.options.cooldownTtlMs ?? KEY_COOLDOWN_TTL_MS;
    const scope = OpenCodeKeyRotator.scopeKey(modelId, hashApiKey(key));
    this.cooldownUntil.set(scope, this.now() + ttl);
    this.savePersistedState();
  }

  private loadPersistedState(): void {
    if (!this.stateFilePath || !existsSync(this.stateFilePath)) return;
    try {
      const raw = readFileSync(this.stateFilePath, 'utf8');
      const parsed = JSON.parse(raw) as Partial<PersistedKeyRotatorState>;
      if (parsed.version !== 1) return;
      const now = this.now();
      if (parsed.exhaustedUntil && typeof parsed.exhaustedUntil === 'object') {
        for (const [scope, until] of Object.entries(parsed.exhaustedUntil)) {
          if (typeof until === 'number' && Number.isFinite(until) && until > now) {
            this.exhaustedUntil.set(scope, until);
          }
        }
      }
      if (parsed.cooldownUntil && typeof parsed.cooldownUntil === 'object') {
        for (const [scope, until] of Object.entries(parsed.cooldownUntil)) {
          if (typeof until === 'number' && Number.isFinite(until) && until > now) {
            this.cooldownUntil.set(scope, until);
          }
        }
      }
      if (parsed.day === utcDayKey(now) && parsed.usage && typeof parsed.usage === 'object') {
        this.usageDay = parsed.day;
        for (const [scope, item] of Object.entries(parsed.usage)) {
          if (!item || typeof item !== 'object') continue;
          this.usageByScope.set(scope, {
            requests: Number.isFinite(item.requests) ? Math.max(0, item.requests) : 0,
            steps: Number.isFinite(item.steps) ? Math.max(0, item.steps) : 0,
            tokens: Number.isFinite(item.tokens) ? Math.max(0, item.tokens) : 0,
            lastUsedAt: Number.isFinite(item.lastUsedAt) ? Math.max(0, item.lastUsedAt) : 0,
          });
        }
      }
    } catch {
      // 손상되거나 읽기 불가한 상태 파일은 무시하고 깨끗한 상태로 시작한다.
    }
  }

  private savePersistedState(): void {
    if (!this.stateFilePath) return;
    try {
      const now = this.now();
      this.ensureUsageDay(now);
      const exhaustedUntil: Record<string, number> = {};
      for (const [scope, until] of this.exhaustedUntil.entries()) {
        if (until > now) exhaustedUntil[scope] = until;
        else this.exhaustedUntil.delete(scope);
      }
      const cooldownUntil: Record<string, number> = {};
      for (const [scope, until] of this.cooldownUntil.entries()) {
        if (until > now) cooldownUntil[scope] = until;
        else this.cooldownUntil.delete(scope);
      }
      const usage: Record<string, OpenCodeKeyUsage> = {};
      for (const [scope, item] of this.usageByScope.entries()) {
        usage[scope] = item;
      }
      const payload: PersistedKeyRotatorState = {
        version: 1,
        day: this.usageDay,
        exhaustedUntil,
        cooldownUntil,
        usage,
      };
      mkdirSync(dirname(this.stateFilePath), { recursive: true });
      const tmpPath = `${this.stateFilePath}.${process.pid}.tmp`;
      writeFileSync(tmpPath, JSON.stringify(payload, null, 2), { encoding: 'utf8', mode: 0o600 });
      try {
        renameSync(tmpPath, this.stateFilePath);
      } catch {
        writeFileSync(this.stateFilePath, JSON.stringify(payload, null, 2), {
          encoding: 'utf8',
          mode: 0o600,
        });
      }
    } catch {
      // 상태 파일 저장 실패는 실행을 막지 않는다.
    }
  }
}

export interface OpenCodeAdapterOptions {
  keyRotator?: OpenCodeKeyRotator;
  /** 한 실행에서 시도할 최대 (키×무료 모델) 조합 수 (기본 0 = 제한 없음, 모든 조합 시도) */
  quotaRetryLimit?: number;
  /** 에이전트 max_turns당 허용할 OpenCode step_finish 배수 (기본 OPENCODE_STEPS_PER_TURN) */
  stepsPerTurn?: number;
  /** 키 로테이터 상태 파일 경로 override (null이면 영속화 비활성) */
  stateFilePath?: string | null;
}

interface AttemptOutcome {
  result: RunExecutionResult;
  quotaExhausted: boolean;
  rateLimited?: boolean;
  stepCount?: number;
}

export class OpenCodeAdapter implements ExecutionAdapter {
  readonly mode = 'opencode' as const;
  private readonly keyRotator: OpenCodeKeyRotator;
  private readonly quotaRetryLimit: number;
  private readonly stepsPerTurn: number;
  private resolvedBinValue: string | null = null;

  /** Windows .cmd 심을 우회한 실제 exe 경로 (최초 1회 해석 후 캐시) */
  private get binPath(): string {
    this.resolvedBinValue ??= resolveOpenCodeBinary(this.env.opencodeBin);
    return this.resolvedBinValue;
  }

  constructor(
    private readonly env: DaemonEnv,
    options: OpenCodeAdapterOptions = {}
  ) {
    // opencode 키 원본은 게이트웨이 프로젝트의 gateway_api_keys 테이블에 있다.
    // agent-board 전용 프로젝트가 아니라 게이트웨이 Supabase를 읽어야 한다 (미설정 시 폴백).
    const stateFilePath =
      options.stateFilePath === undefined
        ? join(env.openCodeDataDir, 'key-rotator-state.json')
        : options.stateFilePath;
    this.keyRotator =
      options.keyRotator ??
      new OpenCodeKeyRotator({
        supabaseUrl: env.gatewaySupabaseUrl || env.supabaseUrl,
        serviceRoleKey: env.gatewaySupabaseServiceRoleKey || env.supabaseServiceRoleKey,
        stateFilePath,
      });
    this.quotaRetryLimit = options.quotaRetryLimit ?? 0;
    this.stepsPerTurn = options.stepsPerTurn ?? OPENCODE_STEPS_PER_TURN;
  }

  async isAvailable(): Promise<boolean> {
    try {
      const proc = Bun.spawn([this.binPath, '--version'], {
        stdout: 'pipe',
        stderr: 'pipe',
      });
      const exitCode = await proc.exited;
      return exitCode === 0;
    } catch {
      return false;
    }
  }

  async getVersion(): Promise<string | null> {
    try {
      const proc = Bun.spawn([this.binPath, '--version'], {
        stdout: 'pipe',
        stderr: 'pipe',
      });
      const out = await new Response(proc.stdout).text();
      const exitCode = await proc.exited;
      return exitCode === 0 ? out.trim() : null;
    } catch {
      return null;
    }
  }

  async execute(request: RunExecutionRequest): Promise<RunExecutionResult> {
    const { agent } = request.bundle;
    const materialized = materializeAgentRunBundle({
      agentBoardRoot: this.env.agentBoardRoot,
      runId: request.runId,
      bundle: request.bundle,
      callerRole: agent.role_type,
      postId: request.postId,
      taskId: request.taskId,
      env: process.env,
    });

    const baseSecrets = [
      this.env.supabaseServiceRoleKey,
      this.env.aiGatewaySecret,
      this.env.apiToken,
    ].filter(Boolean);

    try {
      mkdirSync(this.env.openCodeDataDir, { recursive: true });

      const effectiveModelId = normalizeOpenCodeModelId(agent.model_id);
      const mcpServersClaude = readMcpServers(materialized.mcpConfigPath);
      const config = buildOpenCodeConfig({
        modelId: effectiveModelId,
        agentSlug: materialized.agentSlug,
        description: agent.description || `${agent.display_name} (${agent.specialty_role})`,
        systemPrompt: materialized.appendSystemPrompt,
        permissions: buildOpenCodePermissions(agent),
        mcpServersClaude,
      });
      writeFileSync(
        join(materialized.runtimeDir, 'opencode.json'),
        JSON.stringify(config, null, 2),
        { encoding: 'utf8', mode: 0o600 }
      );

      const shouldWorktree =
        Boolean(request.worktreeName) &&
        (agent.worktree_policy === 'always_worktree' ||
          (agent.worktree_policy === 'isolate_on_write' && agent.permission_mode !== 'read_only'));

      const envKey = (process.env.OPENCODE_API_KEY ?? '').trim();
      const allDbKeys = await this.keyRotator.listKeys();
      if (allDbKeys.length === 0 && !envKey) {
        return {
          success: false,
          executionMode: 'opencode',
          modelUsed: effectiveModelId,
          finalText: '',
          inputTokens: 0,
          outputTokens: 0,
          costUsd: 0,
          errorMessage:
            'OpenCode 직통용 키가 없습니다. GATEWAY_SUPABASE_URL/GATEWAY_SUPABASE_SERVICE_ROLE_KEY로 게이트웨이 DB의 gateway_api_keys(opencode, enabled)를 읽을 수 있게 하거나 OPENCODE_API_KEY 환경변수를 설정해 주세요.',
        };
      }

      const modelCandidates = buildOpenCodeModelCandidates(agent.model_id, agent.fallback_model_id);
      const totalKeyCount = allDbKeys.length > 0 ? allDbKeys.length : 1;
      const maxAttempts =
        this.quotaRetryLimit > 0 ? this.quotaRetryLimit : totalKeyCount * modelCandidates.length;
      let attempts = 0;
      let lastFailure: RunExecutionResult | null = null;
      let activeResumeSessionId = request.resumeSessionId;
      let activePrompt = request.prompt;
      outer: for (const modelId of modelCandidates) {
        let modelKeys = await this.keyRotator.pickOrder(modelId);
        if (modelKeys.length === 0 && envKey) {
          modelKeys = [envKey];
        }
        for (const apiKey of modelKeys) {
          if (this.keyRotator.isExhausted(apiKey, modelId)) continue;
          if (attempts >= maxAttempts) break outer;
          attempts += 1;
          this.keyRotator.acquireKey(apiKey);
          let outcome: AttemptOutcome;
          try {
            outcome = await this.runOnce({
              request: {
                ...request,
                prompt: activePrompt,
                resumeSessionId: activeResumeSessionId,
              },
              materialized,
              effectiveModelId: modelId,
              shouldWorktree,
              apiKey,
              extraSecrets: [...baseSecrets, apiKey],
            });
          } finally {
            this.keyRotator.releaseKey(apiKey);
          }

          const steps = outcome.stepCount ?? 0;
          if (
            outcome.result.success ||
            steps > 0 ||
            outcome.result.inputTokens > 0 ||
            outcome.result.outputTokens > 0
          ) {
            this.keyRotator.recordUsage(apiKey, modelId, {
              steps,
              inputTokens: outcome.result.inputTokens,
              outputTokens: outcome.result.outputTokens,
            });
          }

          // 실제 작업 디렉터리(워크트리 격리 시 워크트리 경로)를 결과에 실어 검증기가
          // 루트 체크아웃을 기준으로 거짓 PASS하지 않게 한다.
          const resultWithDir = withExecutedWorkingDir(outcome.result, {
            workingDir: request.workingDir,
            worktreeName: request.worktreeName,
            shouldWorktree,
            dataDirs: [this.env.openCodeDataDir],
          });
          if (resultWithDir.success) return resultWithDir;
          lastFailure = resultWithDir;
          if (!outcome.quotaExhausted && !outcome.rateLimited) return resultWithDir;

          if (outcome.quotaExhausted) {
            this.keyRotator.markExhausted(apiKey, modelId);
          } else if (outcome.rateLimited) {
            this.keyRotator.markCooldown(apiKey, modelId);
          }

          const resumableSession = normalizeOpenCodeResumeSessionId(outcome.result.sessionId);
          if (resumableSession && steps > 0) {
            activeResumeSessionId = resumableSession;
            activePrompt =
              '직전 OpenCode 키의 무료 한도 또는 요청 제한에 걸려 여유 있는 키로 전환했어요. 직전 세션의 맥락을 이어서 남은 작업을 끝까지 완료해 주세요.';
          }

          try {
            await request.onEvent({
              eventType: 'status',
              message: outcome.quotaExhausted
                ? `${modelId.replace(/^opencode\//, '')} 무료 쿼터가 소진돼 다음 키 또는 무료 모델로 재시도해요.`
                : `${modelId.replace(/^opencode\//, '')} 요청 제한(429)이 감지돼 여유 있는 다음 키로 재시도해요.`,
            });
          } catch {
            // 로그 전송 실패는 재시도를 막지 않는다.
          }
        }
      }
      if (lastFailure) return lastFailure;
      return {
        success: false,
        executionMode: 'opencode',
        modelUsed: effectiveModelId,
        finalText: '',
        inputTokens: 0,
        outputTokens: 0,
        costUsd: 0,
        errorMessage:
          '사용 가능한 OpenCode 무료 모델 쿼터가 모두 소진됐어요. 잠시 후 다시 시도하거나 무료 키를 추가해 주세요.',
      };
    } finally {
      materialized.cleanup();
    }
  }

  private async runOnce(params: {
    request: RunExecutionRequest;
    materialized: ReturnType<typeof materializeAgentRunBundle>;
    effectiveModelId: string;
    shouldWorktree: boolean;
    apiKey: string;
    extraSecrets: string[];
  }): Promise<AttemptOutcome> {
    const { request, materialized, effectiveModelId, apiKey, extraSecrets } = params;
    const { agent } = request.bundle;

    const resumeSessionId = normalizeOpenCodeResumeSessionId(request.resumeSessionId);
    const args = buildOpenCodeArgs({
      agentSlug: materialized.agentSlug,
      modelId: effectiveModelId,
      reasoningEffort: agent.reasoning_effort,
      permissionMode: agent.permission_mode,
      resumeSessionId,
      worktreeName: params.shouldWorktree ? request.worktreeName : null,
    });

    // process.env를 통째로 상속하지 않고 allowlist + OpenCode 실행에 필요한 값만 넘긴다.
    const childEnv: Record<string, string | undefined> = buildChildProcessEnv(process.env, {
      OPENCODE_CONFIG_DIR: materialized.runtimeDir,
      OPENCODE_API_KEY: apiKey,
      XDG_DATA_HOME: this.env.openCodeDataDir,
      // 게이트웨이 강제 라우팅이 섞이지 않도록 Anthropic 직통 변수도 비운다.
      ANTHROPIC_BASE_URL: undefined,
      ANTHROPIC_AUTH_TOKEN: undefined,
      ANTHROPIC_API_KEY: undefined,
    });

    let sessionId: string | null = resumeSessionId;
    let modelUsed: string | null = effectiveModelId;
    let finalText = '';
    let resultError: string | null = null;
    let inputTokens = 0;
    let outputTokens = 0;
    let costUsd = 0;
    let stepCount = 0;
    const effectiveMaxSteps = resolveOpenCodeMaxSteps(agent.max_turns, this.stepsPerTurn);
    const effectiveMaxTokens =
      typeof request.maxTokens === 'number' &&
      Number.isFinite(request.maxTokens) &&
      request.maxTokens > 0
        ? Math.round(request.maxTokens)
        : 0;
    const limitState: { message: string | null } = { message: null };
    let timeoutGuard: ReturnType<typeof createRunTimeoutGuard> | null = null;
    let onAbort: (() => void) | null = null;

    const failure = (errorMessage: string, quotaText = ''): AttemptOutcome => {
      const combined = `${errorMessage}\n${quotaText}`;
      const quotaExhausted = isOpenCodeQuotaError(combined);
      return {
        result: {
          success: false,
          executionMode: 'opencode',
          sessionId,
          modelUsed,
          finalText: maskSecrets(finalText, extraSecrets),
          inputTokens,
          outputTokens,
          costUsd,
          errorMessage: maskSecrets(errorMessage, extraSecrets).slice(0, 1500),
        },
        quotaExhausted,
        rateLimited: !quotaExhausted && isOpenCodeRateLimitError(combined),
        stepCount,
      };
    };

    try {
      const proc = Bun.spawn([this.binPath, ...args], {
        cwd: request.workingDir,
        env: childEnv,
        // 프롬프트는 인자가 아닌 stdin으로 전달한다 (.cmd 인자 검증 및 인자 길이 제한 회피).
        stdin: new Blob([request.prompt]),
        stdout: 'pipe',
        stderr: 'pipe',
      });

      const killProc = (): void => {
        terminateProcessTree(proc);
      };

      const guard = createRunTimeoutGuard({
        hardTimeoutMs: request.timeoutMs,
        idleTimeoutMs: request.idleTimeoutMs,
        onTimeout: () => {
          killProc();
        },
      });
      timeoutGuard = guard;

      onAbort = (): void => {
        killProc();
      };
      request.signal?.addEventListener('abort', onAbort, { once: true });

      const stderrPromise = (async (): Promise<string> => {
        const chunks: string[] = [];
        const errReader = proc.stderr.getReader();
        const errDecoder = new TextDecoder();
        try {
          while (true) {
            const { value, done } = await errReader.read();
            if (done) break;
            if (value.byteLength > 0) {
              guard.touch();
              chunks.push(errDecoder.decode(value, { stream: true }));
            }
          }
          const tail = errDecoder.decode();
          if (tail) chunks.push(tail);
        } catch {
          // 강제 종료 시 stderr 스트림 중단 무시
        }
        return chunks.join('');
      })();

      const reader = proc.stdout.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let eventQueue: Promise<void> = Promise.resolve();
      const enqueueEvent = (ev: {
        eventType: StreamEventParsed['eventType'];
        message: string;
        payload?: Record<string, unknown>;
      }): void => {
        eventQueue = eventQueue
          .then(() => request.onEvent(ev))
          .catch(() => {
            // 일시적 로그 전송 오류는 본 실행을 중단시키지 않는다.
          });
      };

      const handleParsed = (parsed: StreamEventParsed): void => {
        if (parsed.sessionId) sessionId = parsed.sessionId;
        if (parsed.model) modelUsed = parsed.model;
        if (parsed.accumulateTokens) {
          inputTokens += parsed.inputTokens ?? 0;
          outputTokens += parsed.outputTokens ?? 0;
          costUsd += parsed.costUsd ?? 0;
          stepCount += 1;
          // 최종 응답으로 정상 종료된 단계(stop/end_turn/length)는 스텝 상한을 이유로 실패 처리하지 않는다.
          if (
            limitState.message === null &&
            effectiveMaxSteps > 0 &&
            stepCount > effectiveMaxSteps &&
            !isTerminalOpenCodeStepReason(parsed.stepReason)
          ) {
            limitState.message = `최대 스텝 한도(${effectiveMaxSteps}스텝, 에이전트 설정 ${agent.max_turns}턴)에 도달해 실행을 중단했어요.`;
            killProc();
          } else if (
            limitState.message === null &&
            agent.max_budget_usd > 0 &&
            costUsd > agent.max_budget_usd
          ) {
            limitState.message = `예산 한도($${agent.max_budget_usd})에 도달해 실행을 중단했어요.`;
            killProc();
          } else if (
            limitState.message === null &&
            effectiveMaxTokens > 0 &&
            inputTokens + outputTokens > effectiveMaxTokens &&
            !isTerminalOpenCodeStepReason(parsed.stepReason)
          ) {
            limitState.message = `단일 실행 토큰 상한(${effectiveMaxTokens.toLocaleString()}토큰)에 도달해 실행을 중단했어요.`;
            killProc();
          }
        }
        if (parsed.finalText) finalText = parsed.finalText;
        if (parsed.errorDetail) resultError = parsed.errorDetail;
        enqueueEvent({
          eventType: parsed.eventType,
          message: maskSecrets(parsed.message, extraSecrets),
          payload: parsed.raw,
        });
      };

      try {
        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          if (value.byteLength > 0) {
            guard.touch();
          }
          buffer += decoder.decode(value, { stream: true });
          let newlineIdx = buffer.indexOf('\n');
          while (newlineIdx !== -1) {
            const line = buffer.slice(0, newlineIdx);
            buffer = buffer.slice(newlineIdx + 1);
            const parsed = parseOpenCodeStreamLine(line);
            if (parsed) handleParsed(parsed);
            newlineIdx = buffer.indexOf('\n');
          }
        }
      } catch {
        // 강제 종료 시 stdout 스트림 중단 무시
      }

      if (buffer.trim()) {
        const parsed = parseOpenCodeStreamLine(buffer);
        if (parsed) handleParsed(parsed);
      }

      const [exitCode, stderrText] = await Promise.all([proc.exited, stderrPromise, eventQueue]);
      const timeoutReason = guard.reason;
      guard.clear();
      request.signal?.removeEventListener('abort', onAbort);
      onAbort = null;

      if (timeoutReason) {
        const timeoutMsg =
          timeoutReason === 'idle'
            ? `무응답 제한 시간(${Math.round((request.idleTimeoutMs ?? 0) / 1000)}초 동안 출력 없음)을 초과해 중단했어요.`
            : `전체 실행 제한 시간(${Math.round(request.timeoutMs / 1000)}초)을 초과해 중단했어요.`;
        return failure(timeoutMsg, stderrText);
      }

      if (request.signal?.aborted) {
        return failure('사용자 요청 또는 일시정지로 실행을 취소했어요.', stderrText);
      }

      if (limitState.message) {
        return failure(limitState.message, stderrText);
      }

      if (exitCode !== 0 || resultError) {
        const filteredStderr = stderrText
          .split(/\r?\n/)
          .filter((line) => line.trim().length > 0)
          .join('\n')
          .trim();
        const combinedErr =
          resultError || filteredStderr || stderrText.trim() || `exit code ${exitCode}`;
        return failure(combinedErr, stderrText);
      }

      return {
        result: {
          success: true,
          executionMode: 'opencode',
          sessionId,
          modelUsed,
          finalText: maskSecrets(finalText, extraSecrets),
          inputTokens,
          outputTokens,
          costUsd,
        },
        quotaExhausted: false,
        rateLimited: false,
        stepCount,
      };
    } finally {
      timeoutGuard?.clear();
      if (onAbort) {
        request.signal?.removeEventListener('abort', onAbort);
      }
    }
  }
}

function readMcpServers(mcpConfigPath: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(readFileSync(mcpConfigPath, 'utf8')) as Record<string, unknown>;
    const servers = parsed.mcpServers;
    return servers && typeof servers === 'object' ? (servers as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}
