// AgentFactory.ts - 동적 서브에이전트 로스터 재사용 매칭, 권한 상한 검증 및 생성/갱신

import { isPmOnlySkill, matchSkillsForRoleAndLanguages } from '../capabilities/SkillScanner.ts';
import { normalizeToolCapableModelId } from '../runner/ClaudeDirectAdapter.ts';
import {
  normalizeOpenCodeFallbackModelId,
  normalizeOpenCodeModelId,
} from '../runner/OpenCodeAdapter.ts';
import type {
  AgentLifecycle,
  AgentProfile,
  AgentWithCapabilities,
  ExecutionMode,
  IBoardStore,
  McpServerRecord,
  PermissionMode,
  ProviderRoute,
  ReasoningEffort,
  SkillRecord,
  WorktreePolicy,
} from '../types.ts';

export interface SubagentBlueprint {
  slug?: string;
  display_name: string;
  specialty_role: string;
  languages: string[];
  description: string;
  system_prompt: string;
  execution_mode?: ExecutionMode;
  provider_route?: ProviderRoute;
  model_id?: string;
  fallback_model_id?: string | null;
  reasoning_effort?: ReasoningEffort;
  max_budget_usd?: number;
  max_turns?: number;
  permission_mode?: PermissionMode;
  allowed_tools?: string[];
  disallowed_tools?: string[];
  worktree_policy?: WorktreePolicy;
  lifecycle?: AgentLifecycle;
  skill_slugs?: string[];
  mcp_slugs?: string[];
}

const READ_ONLY_TOOLS = ['Read', 'Grep', 'Glob'];
const WORKSPACE_WRITE_TOOLS = ['Read', 'Grep', 'Glob', 'Edit', 'Write', 'Bash'];
const RESTRICTED_TOOLS = new Set(['edit', 'write', 'bash', 'multiedit']);
const MAX_SUBAGENT_BUDGET_USD = 15;
const MAX_SUBAGENT_TURNS = 200;

const TOOL_NAME_MAP: Record<string, string> = {
  read: 'Read',
  grep: 'Grep',
  glob: 'Glob',
  edit: 'Edit',
  write: 'Write',
  bash: 'Bash',
  multiedit: 'MultiEdit',
  webfetch: 'WebFetch',
  websearch: 'WebSearch',
  task: 'Task',
  todowrite: 'TodoWrite',
  todoread: 'TodoRead',
};

/**
 * 도구명을 Claude Code 표준 표기로 정규화한다.
 * 소문자 `write`/`bash`가 `Write`/`Bash` 필터를 우회하지 못하도록 대소문자를 통일한다.
 */
export function normalizeToolName(tool: string): string {
  const trimmed = tool.trim();
  if (!trimmed) return '';
  if (trimmed.toLowerCase().startsWith('mcp__')) return trimmed;
  return TOOL_NAME_MAP[trimmed.toLowerCase()] ?? trimmed;
}

export function normalizeSlug(raw: string): string {
  const cleaned = raw
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return cleaned || `specialist-${Date.now().toString(36)}`;
}

/** 기존 활성/유휴 서브에이전트 중 요청된 역할·언어와 가장 잘 맞는 에이전트를 찾는다. */
export function findBestMatchingAgent(
  roster: AgentProfile[],
  specialtyRole: string,
  languages: string[]
): { agent: AgentProfile; score: number } | null {
  const targetRole = specialtyRole.trim().toLowerCase();
  const targetLangs = new Set(languages.map((l) => l.trim().toLowerCase()).filter(Boolean));

  let best: { agent: AgentProfile; score: number } | null = null;
  for (const candidate of roster) {
    if (candidate.role_type !== 'subagent' || candidate.status === 'archived') continue;
    let score = 0;
    if (candidate.specialty_role.toLowerCase() === targetRole) {
      score += 12;
    } else if (candidate.slug.includes(targetRole)) {
      score += 6;
    }

    const candLangs = new Set(candidate.languages.map((l) => l.toLowerCase()));
    let matchedLangCount = 0;
    for (const lang of targetLangs) {
      if (candLangs.has(lang)) {
        score += 5;
        matchedLangCount += 1;
      }
    }

    // 역할은 일치해야 재사용 후보로 본다.
    if (score < 12) continue;
    if (targetLangs.size > 0 && matchedLangCount === 0) continue;

    if (!best || score > best.score) {
      best = { agent: candidate, score };
    }
  }
  return best;
}

/** 역할별 권한 상한(Permission Ceiling)과 예산/턴 경계를 강제한다. */
export function enforcePermissionCeiling(input: {
  specialtyRole: string;
  permissionMode: PermissionMode;
  allowedTools?: string[];
  disallowedTools?: string[];
  maxBudgetUsd?: number;
  maxTurns?: number;
  worktreePolicy?: WorktreePolicy;
}): {
  permissionMode: PermissionMode;
  allowedTools: string[];
  disallowedTools: string[];
  maxBudgetUsd: number;
  maxTurns: number;
  worktreePolicy: WorktreePolicy;
} {
  const roleLower = input.specialtyRole.trim().toLowerCase();
  // 보안 감사·코드 리뷰 전문가는 요청 권한과 무관하게 항상 읽기 전용으로 강제한다.
  const isReadOnlyRole =
    roleLower.includes('security') || roleLower.includes('audit') || roleLower.includes('review');
  const effectivePermission: PermissionMode = isReadOnlyRole ? 'read_only' : input.permissionMode;

  const requestedAllowed = (
    input.allowedTools ?? (effectivePermission === 'read_only' ? READ_ONLY_TOOLS : [])
  )
    .map(normalizeToolName)
    .filter(Boolean);

  let allowedTools: string[];
  if (effectivePermission === 'read_only') {
    allowedTools = [
      ...new Set(requestedAllowed.filter((tool) => !RESTRICTED_TOOLS.has(tool.toLowerCase()))),
    ];
    if (allowedTools.length === 0) allowedTools = [...READ_ONLY_TOOLS];
  } else {
    allowedTools =
      requestedAllowed.length > 0 ? [...new Set(requestedAllowed)] : [...WORKSPACE_WRITE_TOOLS];
  }

  const disallowedTools = [
    ...new Set((input.disallowedTools ?? []).map(normalizeToolName).filter(Boolean)),
  ];
  if (effectivePermission === 'read_only') {
    const blockedLower = new Set(disallowedTools.map((tool) => tool.toLowerCase()));
    for (const blocked of ['Edit', 'Write', 'Bash', 'MultiEdit']) {
      if (!blockedLower.has(blocked.toLowerCase())) {
        disallowedTools.push(blocked);
        blockedLower.add(blocked.toLowerCase());
      }
    }
  }

  const maxBudgetUsd = Math.min(
    MAX_SUBAGENT_BUDGET_USD,
    Math.max(0.25, Number(input.maxBudgetUsd ?? 2.5))
  );
  const maxTurns = Math.min(MAX_SUBAGENT_TURNS, Math.max(3, Math.round(input.maxTurns ?? 40)));
  const worktreePolicy: WorktreePolicy =
    effectivePermission === 'read_only' ? 'inherit' : (input.worktreePolicy ?? 'isolate_on_write');

  return {
    permissionMode: effectivePermission,
    allowedTools,
    disallowedTools,
    maxBudgetUsd,
    maxTurns,
    worktreePolicy,
  };
}

export class AgentFactory {
  constructor(private readonly store: IBoardStore) {}

  /**
   * PM이 요청한 스펙으로 서브에이전트를 생성하거나 기존 동일 slug 에이전트를 갱신한다.
   * 역할×언어 태그 기반 검증 스킬과 정상 상태의 MCP를 자동 장착한다.
   */
  async synthesizeSubagent(
    blueprint: SubagentBlueprint,
    createdBy: 'pm' | 'human' = 'pm'
  ): Promise<{ result: AgentWithCapabilities; reused: boolean }> {
    const settings = await this.store.getSystemSettings();
    const [roster, allSkills, allMcps] = await Promise.all([
      this.store.listAgents({ roleType: 'subagent', includeArchived: false }),
      this.store.listSkills({ enabledOnly: true }),
      this.store.listMcpServers({ enabledOnly: true }),
    ]);

    const normalizedLangs = [
      ...new Set(blueprint.languages.map((l) => l.trim().toLowerCase()).filter(Boolean)),
    ];
    const normalizedRole = blueprint.specialty_role.trim().toLowerCase() || 'general';

    // 명시적 slug가 없다면 기존 로스터에서 재사용 가능한 전문가를 먼저 탐색한다.
    let targetSlug = blueprint.slug ? normalizeSlug(blueprint.slug) : '';
    let reused = false;
    if (!targetSlug) {
      const matched = findBestMatchingAgent(roster, normalizedRole, normalizedLangs);
      if (matched) {
        targetSlug = matched.agent.slug;
        reused = true;
      } else {
        const langPrefix = normalizedLangs[0] ? `${normalizedLangs[0]}-` : '';
        targetSlug = normalizeSlug(`${langPrefix}${normalizedRole}-specialist`);
      }
    } else if (targetSlug === 'pm-chief') {
      throw new Error('pm-chief는 마스터 PM 전용 slug이므로 서브에이전트로 덮어쓸 수 없습니다.');
    }

    const existing = await this.store.getAgentBySlug(targetSlug);
    if (existing) reused = true;

    const ceiling = enforcePermissionCeiling({
      specialtyRole: normalizedRole,
      permissionMode:
        blueprint.permission_mode ??
        (normalizedRole === 'security' ? 'read_only' : 'workspace_write'),
      allowedTools: blueprint.allowed_tools,
      disallowedTools: blueprint.disallowed_tools,
      maxBudgetUsd: blueprint.max_budget_usd,
      maxTurns: blueprint.max_turns,
      worktreePolicy: blueprint.worktree_policy,
    });

    const executionMode = blueprint.execution_mode ?? settings.default_execution_mode;
    const isOpenCode = executionMode === 'opencode';
    const agent = await this.store.upsertAgent({
      slug: targetSlug,
      display_name: blueprint.display_name.trim() || targetSlug,
      role_type: 'subagent',
      specialty_role: normalizedRole,
      languages: normalizedLangs,
      description: blueprint.description.trim(),
      system_prompt: blueprint.system_prompt.trim(),
      execution_mode: executionMode,
      // opencode 모드는 Zen 직통(opencode_direct) + 무료 모델 허용목록만 사용한다.
      // 그 외 경로는 기존 게이트웨이 고정 경로를 유지하고 opencode/* 모델을 허용하지 않는다.
      provider_route: isOpenCode ? 'opencode_direct' : 'ai_gateway',
      model_id: isOpenCode
        ? normalizeOpenCodeModelId(blueprint.model_id)
        : (normalizeToolCapableModelId(blueprint.model_id, 'sonnet') ?? 'sonnet'),
      fallback_model_id: isOpenCode
        ? normalizeOpenCodeFallbackModelId(blueprint.fallback_model_id)
        : normalizeToolCapableModelId(blueprint.fallback_model_id, null),
      reasoning_effort: blueprint.reasoning_effort ?? 'medium',
      max_budget_usd: ceiling.maxBudgetUsd,
      max_turns: ceiling.maxTurns,
      permission_mode: ceiling.permissionMode,
      allowed_tools: ceiling.allowedTools,
      disallowed_tools: ceiling.disallowedTools,
      worktree_policy: ceiling.worktreePolicy,
      lifecycle: blueprint.lifecycle ?? 'reusable',
      status: 'active',
      created_by: existing?.created_by ?? createdBy,
    });

    // 스킬 결정: 명시된 slug + 역할×언어 자동 매칭
    const selectedSkills = resolveSkillsForSubagent(
      allSkills,
      normalizedRole,
      normalizedLangs,
      blueprint.skill_slugs
    );
    await this.store.setAgentSkills(
      agent.id,
      selectedSkills.map((s) => s.id),
      !blueprint.skill_slugs?.length
    );

    // MCP 결정: agent-board MCP는 항상 포함 + 명시/역할 매칭된 건강한 MCP
    const selectedMcps = resolveMcpsForSubagent(allMcps, normalizedRole, blueprint.mcp_slugs);
    await this.store.setAgentMcps(
      agent.id,
      selectedMcps.map((m) => m.id)
    );

    return {
      result: {
        agent,
        skills: selectedSkills,
        mcps: selectedMcps,
      },
      reused,
    };
  }
}

function resolveSkillsForSubagent(
  allSkills: SkillRecord[],
  role: string,
  languages: string[],
  explicitSlugs?: string[]
): SkillRecord[] {
  const bySlug = new Map(allSkills.map((s) => [s.slug, s]));
  const chosen = new Map<string, SkillRecord>();

  for (const slug of explicitSlugs ?? []) {
    const found = bySlug.get(slug);
    if (found?.enabled && found.trust_level !== 'blocked') {
      chosen.set(found.slug, found);
    }
  }

  // 자동 매칭은 verified + 비PM 전용 스킬만 허용한다(community 외부 스킬·PM 코어 스킬 자동 장착 금지).
  // 토큰 비대화를 막기 위해 자동 매칭은 최대 3개, 명시 지정 포함 총 최대 4개로 제한한다.
  let autoMatched = 0;
  for (const matched of matchSkillsForRoleAndLanguages(
    allSkills,
    role,
    languages,
    Math.max(3, allSkills.length),
    { excludePmOnly: true }
  )) {
    if (matched.trust_level !== 'verified') continue;
    if (isPmOnlySkill(matched)) continue;
    if (chosen.has(matched.slug)) continue;
    if (chosen.size >= 4 || autoMatched >= 3) break;
    chosen.set(matched.slug, matched);
    autoMatched += 1;
  }
  return [...chosen.values()];
}

function resolveMcpsForSubagent(
  allMcps: McpServerRecord[],
  role: string,
  explicitSlugs?: string[]
): McpServerRecord[] {
  const chosen = new Map<string, McpServerRecord>();
  const bySlug = new Map(allMcps.map((m) => [m.slug, m]));

  // 모든 에이전트는 게시판 소통용 agent-board MCP를 기본 장착한다.
  const boardMcp = bySlug.get('agent-board');
  if (boardMcp?.enabled && boardMcp.trust_level !== 'blocked') {
    chosen.set(boardMcp.slug, boardMcp);
  }

  for (const slug of explicitSlugs ?? []) {
    const found = bySlug.get(slug);
    if (found?.enabled && found.trust_level !== 'blocked') {
      chosen.set(found.slug, found);
    }
  }

  for (const mcp of allMcps) {
    if (!mcp.enabled || mcp.trust_level === 'blocked') continue;
    if (mcp.health_status === 'missing_env' || mcp.health_status === 'offline') continue;
    if (mcp.scope_tags.includes(role)) {
      chosen.set(mcp.slug, mcp);
    }
  }

  return [...chosen.values()];
}
