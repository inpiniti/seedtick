// ProfileMaterializer.ts - DB 에이전트·스킬·MCP 정의를 Claude Code 실행 파일(--agents, --mcp-config)로 컴파일

import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { isPmOnlySkill } from '../capabilities/SkillScanner.ts';
import type { AgentWithCapabilities, McpServerRecord, SkillRecord } from '../types.ts';

/**
 * 보안 경계 메모(제한 사유):
 * Claude Code `--mcp-config`와 OpenCode `mcp.servers`의 stdio env는 환경변수 값을 설정 파일에
 * 직접 적는 스키마만 지원한다(비밀 관리자 참조·플레이스홀더 치환은 CLI가 보장하지 않음).
 * 또한 에이전트와 MCP 서버는 같은 OS 사용자 권한으로 실행되므로, 에이전트가 결국 사용해야 하는
 * 키를 파일 없이 전달하는 구조적 우회(예: 데몬만 아는 비밀 저장소)는 성립하지 않는다.
 * 따라서 런타임 설정 파일의 권한을 최소화(디렉터리 0700, 파일 0600)하고,
 * 실행 종료 시 성공·실패 경로 모두에서 즉시 삭제하며, 데몬 기동 시 잔여 런타임 디렉터리를 purge한다.
 */
const RUNTIME_DIR_MODE = 0o700;
const RUNTIME_FILE_MODE = 0o600;

export function agentRuntimeRoot(agentBoardRoot: string): string {
  return join(agentBoardRoot, '.agent-board', 'runtime');
}

/** 데몬 기동 시 이전 비정상 종료로 남은 런타임 디렉터리(평문 설정 포함 가능)를 정리한다. */
export function purgeAgentRuntimeDir(agentBoardRoot: string): boolean {
  const root = agentRuntimeRoot(agentBoardRoot);
  if (!existsSync(root)) return false;
  try {
    rmSync(root, { recursive: true, force: true });
    return true;
  } catch {
    return false;
  }
}

function applyRestrictiveMode(path: string, mode: number): void {
  try {
    chmodSync(path, mode);
  } catch {
    // Windows 등 chmod를 지원하지 않는 환경에서는 무시한다(파일은 종료 시 즉시 삭제·기동 시 purge).
  }
}

export interface MaterializedRunBundle {
  runtimeDir: string;
  agentsJsonPath: string;
  mcpConfigPath: string;
  appendSystemPrompt: string;
  agentSlug: string;
  effectiveAllowedTools: string[];
  cleanup: () => void;
}

export interface MaterializeOptions {
  agentBoardRoot: string;
  runId: string;
  bundle: AgentWithCapabilities;
  callerRole: 'pm' | 'subagent';
  postId?: string | null;
  taskId?: string | null;
  env?: Record<string, string | undefined>;
}

/** 단일 스킬 본문 인라인 주입 상한(문자 수). 초과분은 로컬 경로 참조로 대체해 시스템 프롬프트 비대화를 막는다. */
export const MAX_SINGLE_SKILL_CHARS = 3_000;
/** 에이전트 1회 실행당 인라인 주입하는 전체 스킬 본문 총량 상한(문자 수). */
export const MAX_TOTAL_SKILL_CHARS = 9_000;

function readSkillBody(skill: SkillRecord, limit = MAX_SINGLE_SKILL_CHARS): string {
  let raw = skill.content_preview;
  if (skill.local_path && existsSync(skill.local_path)) {
    try {
      raw = readFileSync(skill.local_path, 'utf8');
    } catch {
      raw = skill.content_preview;
    }
  }
  if (raw.length <= limit) return raw;
  return `${raw.slice(0, limit)}\n... (이하 생략 — 상세 지침이 필요할 때만 위 경로의 SKILL.md를 직접 읽으세요)`;
}

/** 에이전트 시스템 프롬프트 + 장착된 검증 스킬 지침 + 게시판/MCP 컨텍스트를 조합한다. */
export function buildEffectiveSystemPrompt(
  bundle: AgentWithCapabilities,
  context: { runId: string; postId?: string | null; taskId?: string | null }
): string {
  const { agent, skills } = bundle;
  const sections: string[] = [
    `# 에이전트 프로필: ${agent.display_name} (${agent.slug})`,
    `- 역할: ${agent.role_type === 'pm' ? '마스터 PM 컨트롤러' : `전문 서브에이전트 (${agent.specialty_role})`}`,
    `- 전문 언어/스택: ${agent.languages.length > 0 ? agent.languages.join(', ') : '범용'}`,
    `- 실행 Run ID: ${context.runId}`,
    ...(context.postId ? [`- 현재 게시글 ID: ${context.postId}`] : []),
    ...(context.taskId ? [`- 현재 서브태스크 ID: ${context.taskId}`] : []),
    '',
    '## 핵심 지침',
    agent.system_prompt,
    '',
    '## 게시판 협업 규칙',
    '- 진행 상황, 계획, 질문, 최종 결과는 반드시 `agent-board` MCP 도구(`board_add_comment`, `board_update_task` 등)로 기록하세요.',
    '- 시크릿 값(.env, API 키, 서비스 롤 키 등)은 절대로 댓글이나 로그에 출력하지 마세요.',
  ];

  // 서브에이전트에는 기존 DB 연결이 남아 있더라도 PM 전용 오케스트레이션 스킬을 주입하지 않는다.
  const activeSkills = skills.filter(
    (s) =>
      s.enabled &&
      s.trust_level !== 'blocked' &&
      !(agent.role_type === 'subagent' && isPmOnlySkill(s))
  );
  if (activeSkills.length > 0) {
    sections.push('', '## 장착된 스킬 지침');
    let remainingBudget = MAX_TOTAL_SKILL_CHARS;
    for (const skill of activeSkills) {
      if (remainingBudget <= 0) {
        sections.push(
          `### Skill: ${skill.name} (${skill.slug})`,
          skill.local_path
            ? `경로: ${skill.local_path} (필요 시 직접 읽어 참고하세요)`
            : skill.description,
          ''
        );
        continue;
      }
      const perSkillLimit = Math.min(MAX_SINGLE_SKILL_CHARS, remainingBudget);
      const body = readSkillBody(skill, perSkillLimit).trim();
      remainingBudget -= Math.min(body.length, perSkillLimit);
      sections.push(
        `### Skill: ${skill.name} (${skill.slug})`,
        skill.local_path ? `경로: ${skill.local_path}` : '',
        body,
        ''
      );
    }
  }

  return sections.filter((line) => line !== undefined).join('\n');
}

function buildMcpEntry(
  mcp: McpServerRecord,
  options: {
    runId: string;
    agentId: string;
    agentSlug: string;
    callerRole: 'pm' | 'subagent';
    env: Record<string, string | undefined>;
  }
): Record<string, unknown> {
  if (mcp.transport === 'http' || mcp.transport === 'sse') {
    return {
      type: mcp.transport,
      url: mcp.command_or_url,
    };
  }

  const injectedEnv: Record<string, string> = {};
  for (const key of mcp.required_env_keys) {
    const value = options.env[key];
    if (value) injectedEnv[key] = value;
  }

  if (mcp.slug === 'agent-board') {
    injectedEnv.AGENT_BOARD_CALLER_AGENT_ID = options.agentId;
    injectedEnv.AGENT_BOARD_CALLER_SLUG = options.agentSlug;
    injectedEnv.AGENT_BOARD_CALLER_ROLE = options.callerRole;
    injectedEnv.AGENT_BOARD_RUN_ID = options.runId;
    if (options.env.WORKSPACE_ROOT) {
      injectedEnv.WORKSPACE_ROOT = options.env.WORKSPACE_ROOT;
    }
    if (options.env.AI_GATEWAY_URL) {
      injectedEnv.AI_GATEWAY_URL = options.env.AI_GATEWAY_URL;
    }
    if (options.env.AI_GATEWAY_SECRET) {
      injectedEnv.AI_GATEWAY_SECRET = options.env.AI_GATEWAY_SECRET;
    }
  }

  return {
    type: 'stdio',
    command: mcp.command_or_url,
    args: mcp.args_json,
    ...(Object.keys(injectedEnv).length > 0 ? { env: injectedEnv } : {}),
  };
}

/**
 * 실행 직전 임시 런타임 디렉터리에 Claude Code용 `--agents`와 `--mcp-config` 파일을 생성한다.
 * 실행이 끝나면 반드시 `cleanup()`을 호출해 임시 설정 파일을 삭제한다.
 */
export function materializeAgentRunBundle(options: MaterializeOptions): MaterializedRunBundle {
  const runtimeRoot = agentRuntimeRoot(options.agentBoardRoot);
  const runtimeDir = join(runtimeRoot, options.runId);
  mkdirSync(runtimeRoot, { recursive: true, mode: RUNTIME_DIR_MODE });
  applyRestrictiveMode(runtimeRoot, RUNTIME_DIR_MODE);
  mkdirSync(runtimeDir, { recursive: true, mode: RUNTIME_DIR_MODE });
  applyRestrictiveMode(runtimeDir, RUNTIME_DIR_MODE);

  const envSource = options.env ?? process.env;
  const appendSystemPrompt = buildEffectiveSystemPrompt(options.bundle, {
    runId: options.runId,
    postId: options.postId,
    taskId: options.taskId,
  });

  const { agent, mcps } = options.bundle;
  const activeMcps = mcps.filter(
    (mcp) =>
      mcp.enabled &&
      mcp.trust_level !== 'blocked' &&
      (mcp.slug === 'agent-board' ||
        (mcp.health_status !== 'missing_env' && mcp.health_status !== 'offline'))
  );
  const mcpWildcardTools = activeMcps.map((mcp) => `mcp__${mcp.slug}__*`);
  const effectiveAllowedTools =
    agent.allowed_tools.length > 0
      ? [...new Set([...agent.allowed_tools, ...mcpWildcardTools])]
      : mcpWildcardTools;

  // --agents JSON에 tools를 고정하면 동적 MCP 도구가 가려질 수 있으므로
  // 도구 허용/차단은 CLI --allowedTools / --disallowedTools로 제어하고 여기서는 disallowedTools만 유지한다.
  const agentsPayload: Record<string, unknown> = {
    [agent.slug]: {
      description: agent.description || `${agent.display_name} (${agent.specialty_role})`,
      prompt: appendSystemPrompt,
      ...(agent.disallowed_tools.length > 0 ? { disallowedTools: agent.disallowed_tools } : {}),
    },
  };

  const mcpServers: Record<string, unknown> = {};
  for (const mcp of activeMcps) {
    mcpServers[mcp.slug] = buildMcpEntry(mcp, {
      runId: options.runId,
      agentId: agent.id,
      agentSlug: agent.slug,
      callerRole: options.callerRole,
      env: envSource,
    });
  }

  const agentsJsonPath = join(runtimeDir, 'agents.json');
  const mcpConfigPath = join(runtimeDir, 'mcp-config.json');

  try {
    writeFileSync(agentsJsonPath, JSON.stringify(agentsPayload, null, 2), {
      encoding: 'utf8',
      mode: RUNTIME_FILE_MODE,
    });
    applyRestrictiveMode(agentsJsonPath, RUNTIME_FILE_MODE);
    writeFileSync(mcpConfigPath, JSON.stringify({ mcpServers }, null, 2), {
      encoding: 'utf8',
      mode: RUNTIME_FILE_MODE,
    });
    applyRestrictiveMode(mcpConfigPath, RUNTIME_FILE_MODE);
  } catch (error) {
    try {
      rmSync(runtimeDir, { recursive: true, force: true });
    } catch {
      // 정리 실패는 원래 오류를 덮지 않는다.
    }
    throw error;
  }

  return {
    runtimeDir,
    agentsJsonPath,
    mcpConfigPath,
    appendSystemPrompt,
    agentSlug: agent.slug,
    effectiveAllowedTools,
    cleanup: () => {
      try {
        rmSync(runtimeDir, { recursive: true, force: true });
      } catch {
        // 임시 런타임 정리 실패는 본 실행 결과에 영향을 주지 않는다.
      }
    },
  };
}
