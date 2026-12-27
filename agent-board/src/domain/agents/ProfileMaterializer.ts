// ProfileMaterializer.ts - DB 에이전트·스킬·MCP 정의를 Claude Code 실행 파일(--agents, --mcp-config)로 컴파일

import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { AgentWithCapabilities, McpServerRecord, SkillRecord } from '../types.ts';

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

function readSkillBody(skill: SkillRecord): string {
  if (skill.local_path && existsSync(skill.local_path)) {
    try {
      const full = readFileSync(skill.local_path, 'utf8');
      return full.slice(0, 6000);
    } catch {
      return skill.content_preview;
    }
  }
  return skill.content_preview;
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

  const activeSkills = skills.filter((s) => s.enabled && s.trust_level !== 'blocked');
  if (activeSkills.length > 0) {
    sections.push('', '## 장착된 스킬 지침');
    for (const skill of activeSkills) {
      const body = readSkillBody(skill).trim();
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
  const runtimeDir = join(options.agentBoardRoot, '.agent-board', 'runtime', options.runId);
  mkdirSync(runtimeDir, { recursive: true });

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

  writeFileSync(agentsJsonPath, JSON.stringify(agentsPayload, null, 2), 'utf8');
  writeFileSync(mcpConfigPath, JSON.stringify({ mcpServers }, null, 2), 'utf8');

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
