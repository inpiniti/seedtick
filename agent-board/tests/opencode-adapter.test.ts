// opencode-adapter.test.ts - OpenCode 직통 어댑터(B안) 파싱/설정 변환/키 로테이션 테스트

import { describe, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { loadDaemonEnv } from '../src/config/env.ts';
import type { RunExecutionResult } from '../src/domain/runner/ExecutionAdapter.ts';
import {
  DEFAULT_OPENCODE_MODEL,
  OPENCODE_FREE_MODELS,
  OPENCODE_MAX_STEPS_CAP,
  OPENCODE_STEPS_PER_TURN,
  OpenCodeAdapter,
  OpenCodeKeyRotator,
  buildOpenCodeArgs,
  buildOpenCodeConfig,
  buildOpenCodeModelCandidates,
  buildOpenCodePermissions,
  convertClaudeMcpServersToOpenCode,
  isAllowedOpenCodeModel,
  isOpenCodeQuotaError,
  isOpenCodeRateLimitError,
  isTerminalOpenCodeStepReason,
  normalizeOpenCodeFallbackModelId,
  normalizeOpenCodeModelId,
  normalizeOpenCodeResumeSessionId,
  parseOpenCodeStreamLine,
  resolveOpenCodeBinary,
  resolveOpenCodeMaxSteps,
} from '../src/domain/runner/OpenCodeAdapter.ts';
import type { AgentWithCapabilities } from '../src/domain/types.ts';

describe('parseOpenCodeStreamLine', () => {
  test('text 이벤트를 최종 텍스트로 해석한다', () => {
    const parsed = parseOpenCodeStreamLine(
      JSON.stringify({
        type: 'text',
        sessionID: 'ses_1',
        part: { type: 'text', text: '안녕하세요' },
      })
    );
    expect(parsed?.eventType).toBe('assistant');
    expect(parsed?.finalText).toBe('안녕하세요');
    expect(parsed?.sessionId).toBe('ses_1');
  });

  test('tool_use 이벤트를 도구 호출로 해석한다', () => {
    const parsed = parseOpenCodeStreamLine(
      JSON.stringify({
        type: 'tool_use',
        sessionID: 'ses_1',
        part: { type: 'tool', tool: 'read', state: { title: 'src/a.ts' } },
      })
    );
    expect(parsed?.eventType).toBe('tool_use');
    expect(parsed?.message).toContain('read');
  });

  test('step_finish 토큰을 누적 대상으로 해석한다', () => {
    const parsed = parseOpenCodeStreamLine(
      JSON.stringify({
        type: 'step_finish',
        sessionID: 'ses_1',
        part: { type: 'step-finish', cost: 0, tokens: { input: 120, output: 8, reasoning: 3 } },
      })
    );
    expect(parsed?.accumulateTokens).toBe(true);
    expect(parsed?.inputTokens).toBe(120);
    expect(parsed?.outputTokens).toBe(8);
  });

  test('error 이벤트에서 쿼터 오류 메시지를 잡는다', () => {
    const parsed = parseOpenCodeStreamLine(
      JSON.stringify({
        type: 'error',
        error: { data: { message: 'FreeUsageLimitError: Free usage limit reached' } },
      })
    );
    expect(parsed?.eventType).toBe('error');
    expect(isOpenCodeQuotaError(parsed?.errorDetail ?? '')).toBe(true);
  });

  test('JSON이 아닌 줄은 assistant 텍스트로 폴백한다', () => {
    const parsed = parseOpenCodeStreamLine('그냥 텍스트');
    expect(parsed?.eventType).toBe('assistant');
    expect(parseOpenCodeStreamLine('   ')).toBeNull();
  });
});

describe('모델/권한/인자 변환', () => {
  test('무료 허용목록 모델은 유지하고 그 외(유료 opencode 모델 포함)는 기본 무료 모델로 교정한다', () => {
    expect(normalizeOpenCodeModelId('opencode/deepseek-v4.1-flash-free')).toBe(
      'opencode/deepseek-v4.1-flash-free'
    );
    expect(normalizeOpenCodeModelId('opencode/hy4-flash-free')).toBe('opencode/hy4-flash-free');
    expect(normalizeOpenCodeModelId('opencode/muse-ember-1.1-free')).toBe(
      'opencode/muse-ember-1.1-free'
    );
    expect(isAllowedOpenCodeModel('opencode/gpt-6.1-sol')).toBe(false);
    expect(normalizeOpenCodeModelId('opencode/gpt-6.1-sol')).toBe(DEFAULT_OPENCODE_MODEL);
    expect(normalizeOpenCodeModelId('sonnet')).toBe(DEFAULT_OPENCODE_MODEL);
    expect(normalizeOpenCodeModelId(null)).toBe(DEFAULT_OPENCODE_MODEL);
    expect(normalizeOpenCodeModelId('  ')).toBe(DEFAULT_OPENCODE_MODEL);
    expect(normalizeOpenCodeFallbackModelId('opencode/muse-ember-1.1-free')).toBe(
      'opencode/muse-ember-1.1-free'
    );
    expect(normalizeOpenCodeFallbackModelId('opencode/gpt-6.1-sol')).toBeNull();
  });

  test('쿼터 소진 시 시도할 후보는 주 모델 → 지정 폴백 → 나머지 무료 모델 순이다', () => {
    expect(buildOpenCodeModelCandidates('opencode/deepseek-v4.1-flash-free', null)).toEqual([
      ...OPENCODE_FREE_MODELS,
    ]);
    expect(
      buildOpenCodeModelCandidates('opencode/muse-ember-1.1-free', 'opencode/hy4-flash-free')
    ).toEqual([
      'opencode/muse-ember-1.1-free',
      'opencode/hy4-flash-free',
      'opencode/deepseek-v4.1-flash-free',
    ]);
  });

  test('read_only는 쓰기류 도구를 모두 deny한다', () => {
    const permissions = buildOpenCodePermissions({
      permission_mode: 'read_only',
      allowed_tools: ['Read', 'Grep'],
      disallowed_tools: [],
    });
    const denied = permissions.map((entry) => entry.action);
    expect(denied).toContain('edit');
    expect(denied).toContain('write');
    expect(denied).toContain('shell');
    expect(denied).not.toContain('read');
  });

  test('workspace_write는 허용목록에 없는 쓰기류만 deny하고 bash는 shell로 매핑한다', () => {
    const permissions = buildOpenCodePermissions({
      permission_mode: 'workspace_write',
      allowed_tools: ['Read', 'Edit', 'Write'],
      disallowed_tools: ['Bash'],
    });
    const denied = permissions.map((entry) => entry.action);
    expect(denied).toContain('shell');
    expect(denied).not.toContain('edit');
    expect(denied).not.toContain('write');
  });

  test('buildOpenCodeArgs에 standalone/json/agent/session이 들어간다', () => {
    const args = buildOpenCodeArgs({
      agentSlug: 'pm-chief',
      modelId: DEFAULT_OPENCODE_MODEL,
      reasoningEffort: 'high',
      permissionMode: 'workspace_write',
      resumeSessionId: 'ses_9',
    });
    expect(args).toContain('--standalone');
    expect(args).toContain('--format');
    expect(args).toContain('--agent');
    expect(args).toContain('pm-chief');
    expect(args).toContain('--session');
    expect(args).toContain('--thinking');
    expect(args).toContain('--auto');
    // 프롬프트 본문은 인자가 아닌 stdin으로 전달하므로 인자 배열에 포함되지 않는다.
    expect(args).not.toContain('작업해줘');
  });

  test('read_only에서는 --auto를 넣지 않는다', () => {
    const args = buildOpenCodeArgs({
      agentSlug: 'reviewer',
      modelId: DEFAULT_OPENCODE_MODEL,
      permissionMode: 'read_only',
    });
    expect(args).not.toContain('--auto');
  });

  test('OpenCode가 아닌 세션 ID(Claude UUID 등)는 --session에서 제외한다', () => {
    expect(normalizeOpenCodeResumeSessionId('ses_9')).toBe('ses_9');
    expect(normalizeOpenCodeResumeSessionId('  ses_abc  ')).toBe('ses_abc');
    expect(normalizeOpenCodeResumeSessionId('eb7853d0-796c-4eb0-983d-93fc4f77b581')).toBeNull();
    expect(normalizeOpenCodeResumeSessionId(null)).toBeNull();

    const args = buildOpenCodeArgs({
      agentSlug: 'pm-chief',
      modelId: DEFAULT_OPENCODE_MODEL,
      resumeSessionId: 'eb7853d0-796c-4eb0-983d-93fc4f77b581',
    });
    expect(args).not.toContain('--session');
  });
});

describe('MCP/설정 변환', () => {
  test('Claude stdio MCP를 OpenCode local 서버로 변환한다', () => {
    const servers = convertClaudeMcpServersToOpenCode({
      'agent-board': {
        type: 'stdio',
        command: 'bun',
        args: ['run', 'src/mcp/server.ts'],
        env: { SUPABASE_URL: 'https://example.supabase.co' },
      },
      remote1: { type: 'http', url: 'https://example.com/mcp' },
    });
    expect(servers['agent-board']).toEqual({
      type: 'local',
      command: ['bun', 'run', 'src/mcp/server.ts'],
      environment: { SUPABASE_URL: 'https://example.supabase.co' },
      enabled: true,
    });
    expect(servers.remote1).toEqual({
      type: 'remote',
      url: 'https://example.com/mcp',
      enabled: true,
    });
  });

  test('buildOpenCodeConfig가 agents/mcp를 올바른 위치에 둔다', () => {
    const config = buildOpenCodeConfig({
      modelId: DEFAULT_OPENCODE_MODEL,
      agentSlug: 'pm-chief',
      description: 'PM',
      systemPrompt: '지침 본문',
      permissions: [{ action: 'edit', resource: '*', effect: 'deny' }],
      mcpServersClaude: {
        'agent-board': { type: 'stdio', command: 'bun', args: ['src/mcp/server.ts'] },
      },
    });
    const agents = config.agents as Record<string, Record<string, unknown>>;
    expect(agents['pm-chief']?.system).toBe('지침 본문');
    expect(agents['pm-chief']?.mode).toBe('primary');
    expect(config.mcp).toBeDefined();
    expect(config.model).toBe(DEFAULT_OPENCODE_MODEL);
  });

  test('MCP가 없으면 mcp 키를 생략한다', () => {
    const config = buildOpenCodeConfig({
      modelId: DEFAULT_OPENCODE_MODEL,
      agentSlug: 'worker',
      description: 'worker',
      systemPrompt: '지침',
      permissions: [],
      mcpServersClaude: {},
    });
    expect(config.mcp).toBeUndefined();
  });
});

describe('OpenCodeKeyRotator', () => {
  test('커서 순환과 소진 키 제외가 동작한다', async () => {
    let now = 1_000;
    const fetchImpl = (async () =>
      new Response(
        JSON.stringify([{ api_key: 'key-a' }, { api_key: 'key-b' }, { api_key: 'key-c' }]),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )) as unknown as typeof fetch;
    const rotator = new OpenCodeKeyRotator({
      supabaseUrl: 'https://example.supabase.co',
      serviceRoleKey: 'service-role',
      fetchImpl,
      now: () => now,
      exhaustedTtlMs: 60_000,
    });

    const first = await rotator.pickOrder();
    expect(first[0]).toBe('key-a');
    const second = await rotator.pickOrder();
    expect(second[0]).toBe('key-b');

    rotator.markExhausted('key-b');
    const third = await rotator.pickOrder();
    expect(third).not.toContain('key-b');

    now += 61_000;
    const fourth = await rotator.pickOrder();
    expect(fourth).toContain('key-b');
  });

  test('키 조회가 비면 빈 배열을 반환한다', async () => {
    const rotator = new OpenCodeKeyRotator({
      supabaseUrl: '',
      serviceRoleKey: '',
    });
    expect(await rotator.pickOrder()).toEqual([]);
  });

  test('모델별 소진 키는 해당 모델의 시도 순서에서만 제외된다', async () => {
    const fetchImpl = (async () =>
      new Response(
        JSON.stringify([{ api_key: 'key-a' }, { api_key: 'key-b' }, { api_key: 'key-c' }]),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )) as unknown as typeof fetch;
    const rotator = new OpenCodeKeyRotator({
      supabaseUrl: 'https://example.supabase.co',
      serviceRoleKey: 'service-role',
      fetchImpl,
      now: () => 1_000,
      exhaustedTtlMs: 60_000,
    });

    rotator.markExhausted('key-a', 'opencode/deepseek-v4.1-flash-free');
    expect(rotator.isExhausted('key-a', 'opencode/deepseek-v4.1-flash-free')).toBe(true);
    expect(rotator.isExhausted('key-a', 'opencode/hy4-flash-free')).toBe(false);
    expect(await rotator.pickOrder('opencode/deepseek-v4.1-flash-free')).not.toContain('key-a');
    expect(await rotator.pickOrder('opencode/hy4-flash-free')).toContain('key-a');
  });
});

describe('OpenCodeAdapter 쿼터 재시도', () => {
  test('5개 키를 넘어 모든 키와 무료 모델 폴백을 시도한다', async () => {
    const root = mkdtempSync(join(tmpdir(), 'agent-board-oc-'));
    try {
      const env = loadDaemonEnv({}, root);
      const keys = ['key-1', 'key-2', 'key-3', 'key-4', 'key-5', 'key-6', 'key-7', 'key-8'];
      const keyRotator = new OpenCodeKeyRotator({
        supabaseUrl: 'https://example.supabase.co',
        serviceRoleKey: 'service-role',
        fetchImpl: (async () =>
          new Response(JSON.stringify(keys.map((api_key) => ({ api_key }))), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          })) as unknown as typeof fetch,
      });
      const adapter = new OpenCodeAdapter(env, { keyRotator });
      const tried: Array<{ modelId: string; apiKey: string }> = [];
      type Outcome = { result: RunExecutionResult; quotaExhausted: boolean };
      const patched = adapter as unknown as {
        runOnce: (params: { effectiveModelId: string; apiKey: string }) => Promise<Outcome>;
      };
      patched.runOnce = async ({ effectiveModelId, apiKey }) => {
        tried.push({ modelId: effectiveModelId, apiKey });
        if (effectiveModelId === 'opencode/hy4-flash-free') {
          return {
            result: {
              success: true,
              executionMode: 'opencode',
              sessionId: 'ses_ok',
              modelUsed: effectiveModelId,
              finalText: '완료',
              inputTokens: 1,
              outputTokens: 1,
              costUsd: 0,
            },
            quotaExhausted: false,
          };
        }
        return {
          result: {
            success: false,
            executionMode: 'opencode',
            sessionId: null,
            modelUsed: effectiveModelId,
            finalText: '',
            inputTokens: 0,
            outputTokens: 0,
            costUsd: 0,
            errorMessage:
              'Free usage limit reached. Connect a provider or subscribe to OpenCode Go to keep going, or switch models.',
          },
          quotaExhausted: true,
        };
      };

      const bundle = {
        agent: {
          id: 'agent-1',
          slug: 'pm-chief',
          display_name: 'PM',
          role_type: 'pm',
          specialty_role: 'orchestrator',
          languages: ['typescript'],
          description: 'PM',
          system_prompt: 'PM',
          execution_mode: 'opencode',
          provider_route: 'opencode_direct',
          model_id: 'opencode/deepseek-v4.1-flash-free',
          fallback_model_id: null,
          reasoning_effort: 'high',
          max_budget_usd: 0,
          max_turns: 10,
          permission_mode: 'workspace_write',
          allowed_tools: ['read'],
          disallowed_tools: [],
          worktree_policy: 'inherit',
          lifecycle: 'permanent',
          status: 'active',
          created_by: 'system',
          version: 1,
          usage_count: 0,
          last_used_at: null,
          created_at: '2026-01-01T00:00:00.000Z',
          updated_at: '2026-01-01T00:00:00.000Z',
        },
        skills: [],
        mcps: [],
      } as unknown as AgentWithCapabilities;
      const events: string[] = [];
      const result = await adapter.execute({
        runId: 'run-retry-test',
        bundle,
        prompt: '작업해 주세요',
        workingDir: root,
        timeoutMs: 10_000,
        idleTimeoutMs: 0,
        onEvent: (ev) => {
          events.push(ev.message);
        },
      });

      expect(result.success).toBe(true);
      expect(result.modelUsed).toBe('opencode/hy4-flash-free');
      expect(
        tried.filter((item) => item.modelId === 'opencode/deepseek-v4.1-flash-free')
      ).toHaveLength(8);
      expect(tried.some((item) => item.apiKey === 'key-8')).toBe(true);
      expect(tried.at(-1)).toEqual({ modelId: 'opencode/hy4-flash-free', apiKey: 'key-1' });
      expect(events.some((message) => message.includes('다음 키 또는 무료 모델'))).toBe(true);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe('resolveOpenCodeBinary', () => {
  test('Windows에서 npm 패키지의 실제 exe를 찾는다', () => {
    const found = resolveOpenCodeBinary('opencode', {
      platform: 'win32',
      env: {
        APPDATA: 'C:\\Users\\tester\\AppData\\Roaming',
        USERPROFILE: 'C:\\Users\\tester',
        PATH: '',
      },
      exists: (path) => path.includes('@opencode'),
    });
    expect(found).toContain('@opencode');
    expect(found.endsWith('opencode.exe')).toBe(true);
  });

  test('후보가 없으면 원래 이름을 그대로 반환한다', () => {
    const found = resolveOpenCodeBinary('opencode', {
      platform: 'win32',
      env: { APPDATA: 'C:\\nope', USERPROFILE: 'C:\\nope', PATH: '' },
      exists: () => false,
    });
    expect(found).toBe('opencode');
  });

  test('경로나 확장자가 있는 지정값과 비Windows는 그대로 둔다', () => {
    expect(resolveOpenCodeBinary('C:\\tools\\opencode.exe', { platform: 'win32' })).toBe(
      'C:\\tools\\opencode.exe'
    );
    expect(resolveOpenCodeBinary('opencode', { platform: 'linux' })).toBe('opencode');
  });
});

describe('loadDaemonEnv OpenCode 기본값', () => {
  test('OPENCODE_BIN과 데이터 디렉터리 기본값이 채워진다', () => {
    const root = resolve(import.meta.dir, '..');
    const env = loadDaemonEnv({}, root);
    expect(env.opencodeBin).toBe('opencode');
    expect(env.openCodeDataDir).toContain('opencode-data');
    expect(env.gatewaySupabaseUrl).toBe('');
    expect(env.gatewaySupabaseServiceRoleKey).toBe('');
  });

  test('게이트웨이 Supabase 환경변수를 읽는다 (키 원본 DB)', () => {
    const root = resolve(import.meta.dir, '..');
    const env = loadDaemonEnv(
      {
        GATEWAY_SUPABASE_URL: 'https://example.supabase.co/',
        GATEWAY_SUPABASE_SERVICE_ROLE_KEY: 'gateway-service-role',
      },
      root
    );
    expect(env.gatewaySupabaseUrl).toBe('https://example.supabase.co');
    expect(env.gatewaySupabaseServiceRoleKey).toBe('gateway-service-role');
  });
});

function makeOpenCodeTestBundle(maxTurns = 20): AgentWithCapabilities {
  return {
    agent: {
      id: 'agent-1',
      slug: 'pm-chief',
      display_name: 'PM',
      role_type: 'pm',
      specialty_role: 'orchestrator',
      languages: ['typescript'],
      description: 'PM',
      system_prompt: 'PM',
      execution_mode: 'opencode',
      provider_route: 'opencode_direct',
      model_id: 'opencode/deepseek-v4.1-flash-free',
      fallback_model_id: null,
      reasoning_effort: 'high',
      max_budget_usd: 0,
      max_turns: maxTurns,
      permission_mode: 'workspace_write',
      allowed_tools: ['read'],
      disallowed_tools: [],
      worktree_policy: 'inherit',
      lifecycle: 'permanent',
      status: 'active',
      created_by: 'system',
      version: 1,
      usage_count: 0,
      last_used_at: null,
      created_at: '2026-01-01T00:00:00.000Z',
      updated_at: '2026-01-01T00:00:00.000Z',
    },
    skills: [],
    mcps: [],
  } as unknown as AgentWithCapabilities;
}

describe('OpenCode 스텝 상한 및 정상 종료 판별', () => {
  test('step_finish reason을 파싱하고 종료 사유(stop/end_turn/length)와 tool-calls를 구분한다', () => {
    const toolStep = parseOpenCodeStreamLine(
      JSON.stringify({
        type: 'step_finish',
        sessionID: 'ses_1',
        part: {
          type: 'step-finish',
          reason: 'tool-calls',
          cost: 0,
          tokens: { input: 10, output: 2 },
        },
      })
    );
    const stopStep = parseOpenCodeStreamLine(
      JSON.stringify({
        type: 'step_finish',
        sessionID: 'ses_1',
        part: { type: 'step-finish', reason: 'stop', cost: 0, tokens: { input: 10, output: 5 } },
      })
    );
    expect(toolStep?.stepReason).toBe('tool-calls');
    expect(stopStep?.stepReason).toBe('stop');
    expect(isTerminalOpenCodeStepReason('stop')).toBe(true);
    expect(isTerminalOpenCodeStepReason('end_turn')).toBe(true);
    expect(isTerminalOpenCodeStepReason('length')).toBe(true);
    expect(isTerminalOpenCodeStepReason('tool-calls')).toBe(false);
    expect(isTerminalOpenCodeStepReason('error')).toBe(false);
    expect(isTerminalOpenCodeStepReason(undefined)).toBe(false);
  });

  test('resolveOpenCodeMaxSteps는 OpenCode 도구 세분도 배수를 적용하고 상한을 지킨다', () => {
    expect(OPENCODE_STEPS_PER_TURN).toBeGreaterThanOrEqual(4);
    expect(resolveOpenCodeMaxSteps(20)).toBe(20 * OPENCODE_STEPS_PER_TURN);
    expect(resolveOpenCodeMaxSteps(35)).toBe(35 * OPENCODE_STEPS_PER_TURN);
    expect(resolveOpenCodeMaxSteps(100)).toBe(OPENCODE_MAX_STEPS_CAP);
    expect(resolveOpenCodeMaxSteps(0)).toBe(0);
    expect(resolveOpenCodeMaxSteps(null)).toBe(0);
    expect(resolveOpenCodeMaxSteps(3, 1)).toBe(3);
  });

  test('최종 응답(reason=stop)으로 끝나는 스텝은 상한을 1 넘겨도 실패로 끊지 않고, 도구 루프가 계속될 때만 중단한다', async () => {
    const root = mkdtempSync(join(tmpdir(), 'agent-board-oc-steps-'));
    try {
      const makeFakeBin = (name: string, lines: string[]): string => {
        const scriptPath = join(root, `${name}.mjs`);
        const cmdPath = join(root, `${name}.cmd`);
        const payload = JSON.stringify(lines);
        writeFileSync(
          scriptPath,
          `for (const line of ${payload}) { process.stdout.write(line + "\\n"); }\n`,
          'utf8'
        );
        if (process.platform === 'win32') {
          writeFileSync(cmdPath, `@echo off\r\nbun "${scriptPath}"\r\n`, 'utf8');
          return cmdPath;
        }
        return scriptPath;
      };

      const keyRotator = new OpenCodeKeyRotator({
        supabaseUrl: 'https://example.supabase.co',
        serviceRoleKey: 'service-role',
        fetchImpl: (async () =>
          new Response(JSON.stringify([{ api_key: 'key-1' }]), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          })) as unknown as typeof fetch,
      });

      // 1) 2스텝 tool-calls 후 3번째 스텝에서 최종 응답(reason: 'stop') → 성공해야 한다.
      const finishLines = [
        JSON.stringify({ type: 'step_start', sessionID: 'ses_fin' }),
        JSON.stringify({
          type: 'step_finish',
          sessionID: 'ses_fin',
          part: { reason: 'tool-calls', cost: 0, tokens: { input: 10, output: 5 } },
        }),
        JSON.stringify({
          type: 'step_finish',
          sessionID: 'ses_fin',
          part: { reason: 'tool-calls', cost: 0, tokens: { input: 10, output: 5 } },
        }),
        JSON.stringify({
          type: 'text',
          sessionID: 'ses_fin',
          part: { type: 'text', text: '모든 작업을 완료했어요.' },
        }),
        JSON.stringify({
          type: 'step_finish',
          sessionID: 'ses_fin',
          part: { reason: 'stop', cost: 0, tokens: { input: 10, output: 8 } },
        }),
      ];
      const finishBin = makeFakeBin('fake-finish', finishLines);
      const envFinish = loadDaemonEnv({ OPENCODE_BIN: finishBin }, root);
      const finishAdapter = new OpenCodeAdapter(envFinish, { keyRotator, stepsPerTurn: 1 });
      const finishResult = await finishAdapter.execute({
        runId: 'run-stop-ok',
        bundle: makeOpenCodeTestBundle(2),
        prompt: '작업해 주세요',
        workingDir: root,
        timeoutMs: 10_000,
        idleTimeoutMs: 0,
        onEvent: () => {},
      });
      expect(finishResult.success).toBe(true);
      expect(finishResult.finalText).toContain('모든 작업을 완료했어요.');

      // 2) 3번째 스텝도 tool-calls로 계속 이어지면 스텝 한도로 중단한다.
      const loopLines = [
        JSON.stringify({ type: 'step_start', sessionID: 'ses_loop' }),
        JSON.stringify({
          type: 'step_finish',
          sessionID: 'ses_loop',
          part: { reason: 'tool-calls', cost: 0, tokens: { input: 10, output: 5 } },
        }),
        JSON.stringify({
          type: 'step_finish',
          sessionID: 'ses_loop',
          part: { reason: 'tool-calls', cost: 0, tokens: { input: 10, output: 5 } },
        }),
        JSON.stringify({
          type: 'step_finish',
          sessionID: 'ses_loop',
          part: { reason: 'tool-calls', cost: 0, tokens: { input: 10, output: 5 } },
        }),
      ];
      const loopBin = makeFakeBin('fake-loop', loopLines);
      const envLoop = loadDaemonEnv({ OPENCODE_BIN: loopBin }, root);
      const loopAdapter = new OpenCodeAdapter(envLoop, { keyRotator, stepsPerTurn: 1 });
      const loopResult = await loopAdapter.execute({
        runId: 'run-loop-stop',
        bundle: makeOpenCodeTestBundle(2),
        prompt: '작업해 주세요',
        workingDir: root,
        timeoutMs: 10_000,
        idleTimeoutMs: 0,
        onEvent: () => {},
      });
      expect(loopResult.success).toBe(false);
      expect(loopResult.errorMessage).toContain('최대 스텝 한도(2스텝');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe('OpenCodeKeyRotator 여유 키 우선 선택 · 쿨다운 · 영속화', () => {
  test('실행 중인 키를 뒤로 미루고 유휴(active=0) + 당일 사용량이 적은 키를 최우선 선택한다', async () => {
    let now = new Date('2026-12-31T10:00:00+09:00').getTime();
    const fetchImpl = (async () =>
      new Response(
        JSON.stringify([{ api_key: 'key-a' }, { api_key: 'key-b' }, { api_key: 'key-c' }]),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )) as unknown as typeof fetch;
    const rotator = new OpenCodeKeyRotator({
      supabaseUrl: 'https://example.supabase.co',
      serviceRoleKey: 'service-role',
      fetchImpl,
      now: () => now,
      cooldownTtlMs: 60_000,
    });

    const model = 'opencode/deepseek-v4.1-flash-free';
    // key-a가 실행 중이면 유휴 키(key-b, key-c)가 먼저 나온다.
    rotator.acquireKey('key-a');
    const whileBusy = await rotator.pickOrder(model);
    expect(whileBusy[0]).not.toBe('key-a');
    expect(whileBusy[whileBusy.length - 1]).toBe('key-a');
    rotator.releaseKey('key-a');

    // 당일 사용량이 가장 적은 키(key-c: 0스텝 → key-b: 5스텝 → key-a: 30스텝) 순으로 선택된다.
    rotator.recordUsage('key-a', model, { steps: 30, inputTokens: 1000, outputTokens: 200 });
    rotator.recordUsage('key-b', model, { steps: 5, inputTokens: 200, outputTokens: 50 });
    const byUsage = await rotator.pickOrder(model);
    expect(byUsage).toEqual(['key-c', 'key-b', 'key-a']);

    // 일시 429 쿨다운은 cooldownTtlMs 동안만 제외되고 6시간 소진과는 분리된다.
    rotator.markCooldown('key-c', model);
    expect(rotator.isCoolingDown('key-c', model)).toBe(true);
    expect(rotator.isExhausted('key-c', model)).toBe(false);
    const duringCooldown = await rotator.pickOrder(model);
    expect(duringCooldown).not.toContain('key-c');

    now += 61_000;
    expect(rotator.isCoolingDown('key-c', model)).toBe(false);
    const afterCooldown = await rotator.pickOrder(model);
    expect(afterCooldown[0]).toBe('key-c');

    // 다음 날(UTC 기준)로 넘어가면 당일 사용량이 리셋된다.
    now = new Date('2027-01-01T10:00:00Z').getTime();
    const nextDay = await rotator.pickOrder(model);
    expect(nextDay).toHaveLength(3);
    expect(rotator.getUsage('key-a', model).steps).toBe(0);
  });

  test('상태 파일에는 원본 키 없이 해시만 저장되며 재시작 후에도 소진·사용량을 유지한다', async () => {
    const root = mkdtempSync(join(tmpdir(), 'agent-board-key-state-'));
    try {
      const stateFilePath = join(root, 'key-rotator-state.json');
      const now = new Date('2026-12-31T10:00:00+09:00').getTime();
      const rawKeys = ['sk-secret-alpha-1111', 'sk-secret-beta-2222', 'sk-secret-gamma-3333'];
      const fetchImpl = (async () =>
        new Response(JSON.stringify(rawKeys.map((api_key) => ({ api_key }))), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })) as unknown as typeof fetch;

      const model = 'opencode/deepseek-v4.1-flash-free';
      const firstRotator = new OpenCodeKeyRotator({
        supabaseUrl: 'https://example.supabase.co',
        serviceRoleKey: 'service-role',
        fetchImpl,
        now: () => now,
        stateFilePath,
      });
      firstRotator.markExhausted(rawKeys[0] as string, model);
      firstRotator.recordUsage(rawKeys[1] as string, model, { steps: 25 });

      // 상태 파일에 원본 API 키가 평문으로 남지 않아야 한다.
      const savedRaw = readFileSync(stateFilePath, 'utf8');
      for (const secret of rawKeys) {
        expect(savedRaw).not.toContain(secret);
      }

      // 데몬 재시작을 모사해 새 인스턴스를 만들면 소진된 1번 키 제외 + 여유 있는 3번 키 최우선 선택.
      const restarted = new OpenCodeKeyRotator({
        supabaseUrl: 'https://example.supabase.co',
        serviceRoleKey: 'service-role',
        fetchImpl,
        now: () => now + 10_000,
        stateFilePath,
      });
      const order = await restarted.pickOrder(model);
      expect(order).not.toContain(rawKeys[0]);
      expect(order[0]).toBe(rawKeys[2]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test('429 레이트리밋 오류는 쿨다운으로 다음 키 재시도하고, 작업 중 쿼터 소진 시 세션을 이어받는다', async () => {
    expect(isOpenCodeRateLimitError('HTTP 429 Too Many Requests')).toBe(true);
    expect(isOpenCodeRateLimitError('rate limit exceeded')).toBe(true);
    expect(isOpenCodeRateLimitError('FreeUsageLimitError: Free usage limit reached')).toBe(false);

    const root = mkdtempSync(join(tmpdir(), 'agent-board-oc-resume-'));
    try {
      const env = loadDaemonEnv({}, root);
      const keys = ['key-1', 'key-2', 'key-3'];
      const keyRotator = new OpenCodeKeyRotator({
        supabaseUrl: 'https://example.supabase.co',
        serviceRoleKey: 'service-role',
        fetchImpl: (async () =>
          new Response(JSON.stringify(keys.map((api_key) => ({ api_key }))), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          })) as unknown as typeof fetch,
      });
      const adapter = new OpenCodeAdapter(env, { keyRotator });
      const calls: Array<{
        apiKey: string;
        resumeSessionId: string | null | undefined;
        prompt: string;
        activeDuringCall: number;
      }> = [];
      const patched = adapter as unknown as {
        runOnce: (params: {
          request: { prompt: string; resumeSessionId?: string | null };
          effectiveModelId: string;
          apiKey: string;
        }) => Promise<{
          result: RunExecutionResult;
          quotaExhausted: boolean;
          rateLimited?: boolean;
          stepCount?: number;
        }>;
      };
      patched.runOnce = async ({ request, effectiveModelId, apiKey }) => {
        calls.push({
          apiKey,
          resumeSessionId: request.resumeSessionId,
          prompt: request.prompt,
          activeDuringCall: keyRotator.getActiveCount(apiKey),
        });
        if (apiKey === 'key-1') {
          return {
            result: {
              success: false,
              executionMode: 'opencode',
              sessionId: null,
              modelUsed: effectiveModelId,
              finalText: '',
              inputTokens: 0,
              outputTokens: 0,
              costUsd: 0,
              errorMessage: 'HTTP 429 Too Many Requests',
            },
            quotaExhausted: false,
            rateLimited: true,
            stepCount: 0,
          };
        }
        if (apiKey === 'key-2') {
          return {
            result: {
              success: false,
              executionMode: 'opencode',
              sessionId: 'ses_progress_42',
              modelUsed: effectiveModelId,
              finalText: '',
              inputTokens: 500,
              outputTokens: 100,
              costUsd: 0,
              errorMessage: 'FreeUsageLimitError: Free usage limit reached',
            },
            quotaExhausted: true,
            rateLimited: false,
            stepCount: 6,
          };
        }
        return {
          result: {
            success: true,
            executionMode: 'opencode',
            sessionId: 'ses_progress_42',
            modelUsed: effectiveModelId,
            finalText: '이어서 완료했어요.',
            inputTokens: 200,
            outputTokens: 50,
            costUsd: 0,
          },
          quotaExhausted: false,
          rateLimited: false,
          stepCount: 2,
        };
      };

      const result = await adapter.execute({
        runId: 'run-429-resume',
        bundle: makeOpenCodeTestBundle(20),
        prompt: '원래 작업 프롬프트',
        workingDir: root,
        timeoutMs: 10_000,
        idleTimeoutMs: 0,
        onEvent: () => {},
      });

      expect(result.success).toBe(true);
      expect(calls).toHaveLength(3);
      // 실행 중에는 해당 키가 active=1로 잡혀야 하고 종료 후에는 0으로 해제돼야 한다.
      expect(calls[0]?.activeDuringCall).toBe(1);
      expect(keyRotator.getActiveCount('key-1')).toBe(0);
      expect(keyRotator.getActiveCount('key-2')).toBe(0);
      expect(keyRotator.getActiveCount('key-3')).toBe(0);
      // key-1은 429 쿨다운(소진 아님), key-2는 일일 소진.
      expect(keyRotator.isCoolingDown('key-1', 'opencode/deepseek-v4.1-flash-free')).toBe(true);
      expect(keyRotator.isExhausted('key-1', 'opencode/deepseek-v4.1-flash-free')).toBe(false);
      expect(keyRotator.isExhausted('key-2', 'opencode/deepseek-v4.1-flash-free')).toBe(true);
      // key-1은 0스텝 실패이므로 원래 프롬프트 유지, key-2는 6스텝 진행 후 소진이므로 key-3에서 세션을 이어받는다.
      expect(calls[1]?.prompt).toBe('원래 작업 프롬프트');
      expect(calls[1]?.resumeSessionId).toBeUndefined();
      expect(calls[2]?.resumeSessionId).toBe('ses_progress_42');
      expect(calls[2]?.prompt).toContain('여유 있는 키로 전환했어요');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
