// opencode-adapter.test.ts - OpenCode 직통 어댑터(B안) 파싱/설정 변환/키 로테이션 테스트

import { describe, expect, test } from 'bun:test';
import { resolve } from 'node:path';
import { loadDaemonEnv } from '../src/config/env.ts';
import {
  DEFAULT_OPENCODE_MODEL,
  OpenCodeKeyRotator,
  buildOpenCodeArgs,
  buildOpenCodeConfig,
  buildOpenCodePermissions,
  convertClaudeMcpServersToOpenCode,
  isOpenCodeQuotaError,
  normalizeOpenCodeModelId,
  normalizeOpenCodeResumeSessionId,
  parseOpenCodeStreamLine,
  resolveOpenCodeBinary,
} from '../src/domain/runner/OpenCodeAdapter.ts';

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
  test('opencode/* 모델은 유지하고 그 외는 직통 기본 모델로 교정한다', () => {
    expect(normalizeOpenCodeModelId('opencode/deepseek-v4.1-flash-free')).toBe(
      'opencode/deepseek-v4.1-flash-free'
    );
    expect(normalizeOpenCodeModelId('sonnet')).toBe(DEFAULT_OPENCODE_MODEL);
    expect(normalizeOpenCodeModelId(null)).toBe(DEFAULT_OPENCODE_MODEL);
    expect(normalizeOpenCodeModelId('  ')).toBe(DEFAULT_OPENCODE_MODEL);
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
