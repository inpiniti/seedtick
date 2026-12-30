// BiweeklyUpgradeService.ts - 2주(14일) 주기 PM·스킬·MCP 자가 업그레이드 점검, No-Op 종료, 자동 스냅샷·적용·롤백

import { evaluateMcpHealth, scanLocalSkills } from '../capabilities/SkillScanner.ts';
import type {
  AgentRun,
  BoardTask,
  ConfigSnapshot,
  ConfigSnapshotPayload,
  IBoardStore,
  UpgradeCheckRecord,
  UpgradeFinding,
  UpsertSkillInput,
} from '../types.ts';

export interface UpgradeDependencies {
  scanSkills?: () => UpsertSkillInput[];
  getClaudeVersion?: () => Promise<string | null>;
  env?: Record<string, string | undefined>;
  now?: () => Date;
}

const RETROSPECTIVE_RULE_MARKER = '[자가 업그레이드 규칙: 실패 패턴 보강]';
export const RETROSPECTIVE_SECTION_START = '<!-- AGENT_BOARD_RETRO_START -->';
export const RETROSPECTIVE_SECTION_END = '<!-- AGENT_BOARD_RETRO_END -->';
const DAY_MS = 24 * 60 * 60 * 1000;

/** 실패한 실행의 error_message를 사람이 읽을 수 있는 원인 카테고리로 분류한다. */
export function classifyRunFailure(errorMessage: string | null | undefined): string {
  const text = (errorMessage ?? '').toLowerCase();
  if (!text.trim()) return '원인 미기록';
  if (/quota|rate limit|too many requests|\b429\b|쿼터|free usage/i.test(text)) {
    return '쿼터/속도 제한';
  }
  if (/timeout|timed out|시간 초과|무응답|idle/i.test(text)) return '타임아웃/무응답';
  if (/max.?turns?|budget|예산|턴 한도/i.test(text)) return '예산/턴 한도';
  if (/unauthorized|forbidden|\b401\b|\b403\b|auth|인증|권한|permission/i.test(text)) {
    return '인증/권한';
  }
  if (/검증|verification|verify/i.test(text)) return '검증 실패';
  if (/network|econn|fetch failed|socket|\b5\d\d\b|게이트웨이|gateway/i.test(text)) {
    return '네트워크/게이트웨이';
  }
  return '기타';
}

function formatUsdValue(value: number): string {
  if (!Number.isFinite(value) || value === 0) return '$0';
  return `$${value.toFixed(4).replace(/0+$/, '').replace(/\.$/, '')}`;
}

/** 최근 기간의 실행·검증 데이터를 멱등 회고 섹션 문자열로 요약한다. */
export function buildRetrospectiveSection(input: {
  runs: AgentRun[];
  tasks: BoardTask[];
  intervalDays: number;
  now: Date;
  agentSlugById?: Map<string, string>;
}): string {
  const { runs, tasks, intervalDays, now, agentSlugById } = input;

  // (1) 실패 원인 카테고리 top-N
  const failedRuns = runs.filter((r) => r.status === 'failed');
  const categoryCounts = new Map<string, number>();
  for (const run of failedRuns) {
    const category = classifyRunFailure(run.error_message);
    categoryCounts.set(category, (categoryCounts.get(category) ?? 0) + 1);
  }
  const topCategories = [...categoryCounts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3);
  const failureLine =
    failedRuns.length === 0
      ? '실패 없음'
      : `${failedRuns.length}건 — ${topCategories.map(([c, n]) => `${c} ${n}건`).join(', ')}`;

  // (2) 에이전트·모델별 성공률
  const stats = new Map<string, { success: number; total: number }>();
  for (const run of runs) {
    if (run.status !== 'completed' && run.status !== 'failed') continue;
    const agentLabel = agentSlugById?.get(run.agent_id) ?? run.agent_id.slice(0, 8);
    const modelLabel = run.model_used ?? '모델 미기록';
    const key = `${agentLabel}(${modelLabel})`;
    const current = stats.get(key) ?? { success: 0, total: 0 };
    current.total += 1;
    if (run.status === 'completed') current.success += 1;
    stats.set(key, current);
  }
  const rateSegments = [...stats.entries()]
    .sort((a, b) => b[1].total - a[1].total)
    .slice(0, 5)
    .map(([key, value]) => {
      const rate = Math.round((value.success / Math.max(1, value.total)) * 100);
      return `${key} ${value.success}/${value.total} (${rate}%)`;
    });
  const rateLine = rateSegments.length > 0 ? rateSegments.join(', ') : '표본 없음';

  // (3) 비용 합계 및 전반/후반 추이
  let totalCost = 0;
  let firstHalfCost = 0;
  let secondHalfCost = 0;
  const midpoint = now.getTime() - (intervalDays * DAY_MS) / 2;
  for (const run of runs) {
    const cost = Number.isFinite(run.cost_usd) ? run.cost_usd : 0;
    totalCost += cost;
    if (new Date(run.created_at).getTime() >= midpoint) secondHalfCost += cost;
    else firstHalfCost += cost;
  }
  const costLine = `합계 ${formatUsdValue(totalCost)} (전반 ${formatUsdValue(firstHalfCost)} → 후반 ${formatUsdValue(secondHalfCost)})`;

  // (4) verification_json 기준 검증 실패 비율
  const verifiedTasks = tasks.filter((t) => t.verification_json != null);
  const failedVerification = verifiedTasks.filter((task) => {
    const evidence = task.verification_json;
    if (!evidence) return false;
    if (evidence.outcome) return evidence.outcome === 'failed';
    return Array.isArray(evidence.commands) && evidence.commands.some((c) => !c.passed);
  });
  const verificationLine =
    verifiedTasks.length === 0
      ? '검증 데이터 없음'
      : `${failedVerification.length}/${verifiedTasks.length} (${Math.round((failedVerification.length / verifiedTasks.length) * 100)}%)`;

  return [
    RETROSPECTIVE_SECTION_START,
    RETROSPECTIVE_RULE_MARKER,
    `#### 최근 ${intervalDays}일 실행 회고 (${now.toISOString().slice(0, 10)} 갱신)`,
    `- 실패 원인 상위: ${failureLine}`,
    `- 에이전트·모델별 성공률: ${rateLine}`,
    `- 비용: ${costLine}`,
    `- 검증 실패 비율: ${verificationLine}`,
    '- 서브에이전트 배정 전 대상 파일 경로와 실행 명령을 명확히 지정해 실패 재시도를 줄이세요.',
    '- 동일 태스크가 1회 실패하면 원인을 분석해 더 적합한 모델이나 전문 서브에이전트로 전환하세요.',
    RETROSPECTIVE_SECTION_END,
  ].join('\n');
}

/** PM 시스템 프롬프트에서 이전 회고 섹션을 찾아 최신 섹션으로 멱등 교체한다. */
export function applyRetrospectiveSection(systemPrompt: string, section: string): string {
  const startIdx = systemPrompt.indexOf(RETROSPECTIVE_SECTION_START);
  const endIdx = systemPrompt.indexOf(RETROSPECTIVE_SECTION_END);
  if (startIdx !== -1 && endIdx !== -1 && endIdx > startIdx) {
    const before = systemPrompt.slice(0, startIdx);
    const after = systemPrompt.slice(endIdx + RETROSPECTIVE_SECTION_END.length);
    return `${before}${section}${after}`;
  }
  // 이전 버전(고정 마커 1회 append)으로 남은 섹션은 끝에서부터 교체한다.
  const legacyIdx = systemPrompt.indexOf(RETROSPECTIVE_RULE_MARKER);
  if (legacyIdx !== -1) {
    const before = systemPrompt.slice(0, legacyIdx).trimEnd();
    return before ? `${before}\n\n${section}` : section;
  }
  const base = systemPrompt.trimEnd();
  return base ? `${base}\n\n${section}` : section;
}

export class BiweeklyUpgradeService {
  private readonly scanSkillsFn: () => UpsertSkillInput[];
  private readonly getClaudeVersionFn: () => Promise<string | null>;
  private readonly envSource: Record<string, string | undefined>;
  private readonly nowFn: () => Date;

  constructor(
    private readonly store: IBoardStore,
    private readonly paths: { agentBoardRoot: string; workspaceRoot: string },
    deps: UpgradeDependencies = {}
  ) {
    this.scanSkillsFn =
      deps.scanSkills ??
      (() =>
        scanLocalSkills({
          agentBoardRoot: this.paths.agentBoardRoot,
          workspaceRoot: this.paths.workspaceRoot,
          includeGlobalClaude: true,
        }));
    this.getClaudeVersionFn = deps.getClaudeVersion ?? (async () => null);
    this.envSource = deps.env ?? process.env;
    this.nowFn = deps.now ?? (() => new Date());
  }

  /** 마지막 업그레이드 점검 이후 14일(설정값)이 지났는지 확인한다. */
  async isDue(): Promise<boolean> {
    const latest = await this.store.getLatestUpgradeCheck();
    if (!latest) return true;
    return new Date(latest.next_check_at).getTime() <= this.nowFn().getTime();
  }

  /** 현재 전체 에이전트·스킬·MCP·시스템 설정을 스냅샷으로 저장한다. */
  async captureSnapshot(reason: string, createdBy: string): Promise<ConfigSnapshot> {
    const [systemSettings, agents, skills, mcps] = await Promise.all([
      this.store.getSystemSettings(),
      this.store.listAgents({ includeArchived: true }),
      this.store.listSkills({ enabledOnly: false }),
      this.store.listMcpServers({ enabledOnly: false }),
    ]);

    const detailedAgents = await Promise.all(
      agents.map(async (agent) => {
        const withCaps = await this.store.getAgentWithCapabilities(agent.id);
        return {
          agent,
          skillSlugs: withCaps ? withCaps.skills.map((s) => s.slug) : [],
          mcpSlugs: withCaps ? withCaps.mcps.map((m) => m.slug) : [],
        };
      })
    );

    const payload: ConfigSnapshotPayload = {
      systemSettings,
      agents: detailedAgents,
      skills,
      mcps,
    };

    return this.store.createConfigSnapshot(reason, createdBy, payload);
  }

  /** 저장된 스냅샷 ID로 에이전트·스킬·MCP·시스템 설정을 1클릭 복원한다. */
  async rollbackToSnapshot(
    snapshotId: string
  ): Promise<{ restoredAgents: number; restoredSkills: number }> {
    const snapshot = await this.store.getConfigSnapshot(snapshotId);
    if (!snapshot) {
      throw new Error(`복원할 스냅샷을 찾을 수 없습니다: ${snapshotId}`);
    }

    const payload = snapshot.snapshot_json;
    await this.store.updateSystemSettings({
      full_auto_mode: payload.systemSettings.full_auto_mode,
      paused: payload.systemSettings.paused,
      max_concurrency: payload.systemSettings.max_concurrency,
      max_auto_turns_per_post: payload.systemSettings.max_auto_turns_per_post,
      upgrade_interval_days: payload.systemSettings.upgrade_interval_days,
      auto_apply_upgrades: payload.systemSettings.auto_apply_upgrades,
      default_execution_mode: payload.systemSettings.default_execution_mode,
      default_provider_route: payload.systemSettings.default_provider_route,
      ai_gateway_url: payload.systemSettings.ai_gateway_url,
    });

    const skillIdBySlug = new Map<string, string>();
    for (const skill of payload.skills) {
      const saved = await this.store.upsertSkill({
        slug: skill.slug,
        name: skill.name,
        description: skill.description,
        role_tags: skill.role_tags,
        language_tags: skill.language_tags,
        source_type: skill.source_type,
        source_uri: skill.source_uri,
        local_path: skill.local_path,
        version: skill.version,
        content_hash: skill.content_hash,
        content_preview: skill.content_preview,
        trust_level: skill.trust_level,
        security_notes: skill.security_notes,
        enabled: skill.enabled,
        last_checked_at: skill.last_checked_at,
      });
      skillIdBySlug.set(saved.slug, saved.id);
    }

    const mcpIdBySlug = new Map<string, string>();
    for (const mcp of payload.mcps) {
      const saved = await this.store.upsertMcpServer({
        slug: mcp.slug,
        name: mcp.name,
        description: mcp.description,
        transport: mcp.transport,
        command_or_url: mcp.command_or_url,
        args_json: mcp.args_json,
        required_env_keys: mcp.required_env_keys,
        scope_tags: mcp.scope_tags,
        version: mcp.version,
        trust_level: mcp.trust_level,
        health_status: mcp.health_status,
        health_detail: mcp.health_detail,
        enabled: mcp.enabled,
        last_checked_at: mcp.last_checked_at,
      });
      mcpIdBySlug.set(saved.slug, saved.id);
    }

    for (const entry of payload.agents) {
      const savedAgent = await this.store.upsertAgent({
        slug: entry.agent.slug,
        display_name: entry.agent.display_name,
        role_type: entry.agent.role_type,
        specialty_role: entry.agent.specialty_role,
        languages: entry.agent.languages,
        description: entry.agent.description,
        system_prompt: entry.agent.system_prompt,
        execution_mode: entry.agent.execution_mode,
        provider_route: entry.agent.provider_route,
        model_id: entry.agent.model_id,
        fallback_model_id: entry.agent.fallback_model_id,
        reasoning_effort: entry.agent.reasoning_effort,
        max_budget_usd: entry.agent.max_budget_usd,
        max_turns: entry.agent.max_turns,
        permission_mode: entry.agent.permission_mode,
        allowed_tools: entry.agent.allowed_tools,
        disallowed_tools: entry.agent.disallowed_tools,
        worktree_policy: entry.agent.worktree_policy,
        lifecycle: entry.agent.lifecycle,
        status: entry.agent.status,
        created_by: entry.agent.created_by,
      });

      const skillIds = entry.skillSlugs
        .map((slug) => skillIdBySlug.get(slug))
        .filter((id): id is string => Boolean(id));
      const mcpIds = entry.mcpSlugs
        .map((slug) => mcpIdBySlug.get(slug))
        .filter((id): id is string => Boolean(id));
      await this.store.setAgentSkills(savedAgent.id, skillIds, false);
      await this.store.setAgentMcps(savedAgent.id, mcpIds);
    }

    const latestCheck = await this.store.getLatestUpgradeCheck();
    if (latestCheck && latestCheck.snapshot_id === snapshotId) {
      await this.store.updateUpgradeCheck(latestCheck.id, {
        status: 'rolled_back',
        summary: `${latestCheck.summary} (스냅샷으로 복원 완료)`,
      });
    }

    return {
      restoredAgents: payload.agents.length,
      restoredSkills: payload.skills.length,
    };
  }

  /**
   * 2주 주기 업그레이드 점검 실행:
   * - 변경/개선점이 없으면 게시판에 글을 올리지 않고 `no_changes`로 조용히 종료한다.
   * - 유의미한 업데이트나 회고 기반 개선점이 있으면 스냅샷 백업 후 자동 적용하고 변경 리포트를 게시한다.
   */
  async runCheck(triggerType: 'scheduled' | 'manual' = 'scheduled'): Promise<UpgradeCheckRecord> {
    const now = this.nowFn();
    const settings = await this.store.getSystemSettings();
    const intervalDays = Math.max(1, settings.upgrade_interval_days || 14);
    const nextCheckAt = new Date(now.getTime() + intervalDays * 24 * 60 * 60 * 1000).toISOString();

    const sinceIso = new Date(now.getTime() - intervalDays * DAY_MS).toISOString();
    const [existingSkills, existingMcps, pmAgent, recentRuns, claudeVersion, allAgents] =
      await Promise.all([
        this.store.listSkills({ enabledOnly: false }),
        this.store.listMcpServers({ enabledOnly: false }),
        this.store.getAgentBySlug('pm-chief'),
        this.store.listRecentRuns(sinceIso, 200),
        this.getClaudeVersionFn(),
        this.store.listAgents({ includeArchived: true }),
      ]);

    let recentTasks: BoardTask[] = [];
    if (this.store.listRecentTasks) {
      try {
        recentTasks = await this.store.listRecentTasks(sinceIso, 500);
      } catch {
        // 회고용 태스크 조회 실패는 업그레이드 점검 전체를 막지 않는다.
        recentTasks = [];
      }
    }

    const discoveredSkills = this.scanSkillsFn();
    const existingBySlug = new Map(existingSkills.map((s) => [s.slug, s]));
    const findings: UpgradeFinding[] = [];
    const skillsToSync: UpsertSkillInput[] = [];

    // 1) 로컬 스킬 신규 추가 및 해시 드리프트 감지
    for (const scanned of discoveredSkills) {
      const prev = existingBySlug.get(scanned.slug);
      if (!prev) {
        skillsToSync.push(scanned);
        findings.push({
          category: 'skill_new',
          target: scanned.slug,
          severity: scanned.trust_level === 'verified' ? 'recommended' : 'info',
          summary: `새 스킬 '${scanned.slug}'(${scanned.source_type})을 발견했어요.`,
          action: scanned.trust_level === 'verified' ? 'sync_skill' : 'report_only',
          detail: { roles: scanned.role_tags, languages: scanned.language_tags },
        });
      } else if (scanned.content_hash && prev.content_hash !== scanned.content_hash) {
        skillsToSync.push(scanned);
        findings.push({
          category: 'skill_drift',
          target: scanned.slug,
          severity: 'recommended',
          summary: `스킬 '${scanned.slug}' 내용이 업데이트되었어요 (해시 변경).`,
          action: scanned.trust_level === 'verified' ? 'sync_skill' : 'report_only',
        });
      }
    }

    // 2) PM 코어 스킬 미장착 여부 확인
    const pmWithCaps = pmAgent ? await this.store.getAgentWithCapabilities(pmAgent.id) : null;
    const pmAttachedSlugs = new Set(pmWithCaps ? pmWithCaps.skills.map((s) => s.slug) : []);
    const pmCandidateSlugs = discoveredSkills
      .filter(
        (s) =>
          s.enabled &&
          s.trust_level === 'verified' &&
          (s.source_type === 'board_core' || s.role_tags.includes('orchestrator'))
      )
      .map((s) => s.slug)
      .filter((slug) => !pmAttachedSlugs.has(slug));

    for (const slug of pmCandidateSlugs) {
      findings.push({
        category: 'skill_new',
        target: slug,
        severity: 'recommended',
        summary: `PM 전용/오케스트레이션 스킬 '${slug}'을 pm-chief에 장착할 수 있어요.`,
        action: 'attach_skill_to_pm',
      });
    }

    // 3) MCP 서버 헬스 변화 점검
    for (const mcp of existingMcps) {
      if (!mcp.enabled) continue;
      const health = evaluateMcpHealth(mcp, this.envSource);
      if (health.status !== mcp.health_status && health.status !== 'healthy') {
        findings.push({
          category: 'mcp_health',
          target: mcp.slug,
          severity: 'important',
          summary: `MCP '${mcp.slug}' 상태가 '${health.status}'로 변경되었어요: ${health.detail}`,
          action: 'report_only',
        });
        await this.store.upsertMcpServer({
          slug: mcp.slug,
          name: mcp.name,
          description: mcp.description,
          transport: mcp.transport,
          command_or_url: mcp.command_or_url,
          args_json: mcp.args_json,
          required_env_keys: mcp.required_env_keys,
          scope_tags: mcp.scope_tags,
          version: mcp.version,
          trust_level: mcp.trust_level,
          health_status: health.status,
          health_detail: health.detail,
          enabled: mcp.enabled,
          last_checked_at: now.toISOString(),
        });
      }
    }

    // 4) 최근 14일 실행 회고: run·검증 데이터 요약을 매 주기 최신으로 멱등 갱신한다.
    const failedRuns = recentRuns.filter((r) => r.status === 'failed');
    const verifiedTasks = recentTasks.filter((t) => t.verification_json != null);
    let retrospectiveSection: string | null = null;
    let needsPmRetroRule = false;
    if (pmAgent && (recentRuns.length > 0 || recentTasks.length > 0)) {
      const agentSlugById = new Map(allAgents.map((a) => [a.id, a.slug]));
      retrospectiveSection = buildRetrospectiveSection({
        runs: recentRuns,
        tasks: recentTasks,
        intervalDays,
        now,
        agentSlugById,
      });
      needsPmRetroRule =
        applyRetrospectiveSection(pmAgent.system_prompt, retrospectiveSection) !==
        pmAgent.system_prompt;
      if (needsPmRetroRule) {
        findings.push({
          category: 'pm_retrospective',
          target: 'pm-chief',
          severity: 'important',
          summary: `최근 ${intervalDays}일 실행 회고(실패 ${failedRuns.length}/${recentRuns.length}건, 검증 태스크 ${verifiedTasks.length}건)를 PM에 반영해요.`,
          action: 'update_pm_prompt',
        });
      }
    }

    // 5) 별다른 새로운 변경이나 개선점이 없으면 조용히 종료 (No-Op Fast Exit)
    if (findings.length === 0) {
      return this.store.createUpgradeCheck({
        trigger_type: triggerType,
        checked_at: now.toISOString(),
        next_check_at: nextCheckAt,
        status: 'no_changes',
        summary: `새로운 스킬·MCP 업데이트나 개선 필요 항목이 없어 현재 구성을 그대로 유지했어요.${claudeVersion ? ` (Claude ${claudeVersion})` : ''}`,
        findings_json: [],
        applied_changes_json: [],
        snapshot_id: null,
        report_post_id: null,
        error_message: null,
      });
    }

    // 6) 변경 적용 전 설정 스냅샷 자동 백업
    const snapshot = await this.captureSnapshot(
      `2주 주기 업그레이드 자동 백업 (${now.toISOString().slice(0, 10)})`,
      'pm-chief'
    );

    const appliedChanges: string[] = [];

    if (settings.auto_apply_upgrades) {
      // 6a) 신규/변경 스킬 동기화
      for (const skill of skillsToSync) {
        const saved = await this.store.upsertSkill(skill);
        appliedChanges.push(
          saved.trust_level === 'blocked'
            ? `보안 검사 차단: 스킬 '${saved.slug}' 비활성화`
            : `스킬 동기화: '${saved.slug}' (${saved.source_type})`
        );
      }

      // 6b) PM에 신규 오케스트레이션 스킬 자동 장착
      if (pmAgent && pmCandidateSlugs.length > 0) {
        const refreshedSkills = await this.store.listSkills({ enabledOnly: true });
        const bySlug = new Map(refreshedSkills.map((s) => [s.slug, s.id]));
        const nextSkillIds = new Set<string>(pmWithCaps ? pmWithCaps.skills.map((s) => s.id) : []);
        for (const slug of pmCandidateSlugs) {
          const id = bySlug.get(slug);
          if (id) {
            nextSkillIds.add(id);
            appliedChanges.push(`pm-chief 스킬 장착: '${slug}'`);
          }
        }
        await this.store.setAgentSkills(pmAgent.id, [...nextSkillIds], true);
      }

      // 6c) PM 회고 기반 시스템 프롬프트 자가 업그레이드 (기존 회고 섹션은 멱등 교체)
      if (pmAgent && needsPmRetroRule && retrospectiveSection) {
        const upgradedPrompt = applyRetrospectiveSection(
          pmAgent.system_prompt,
          retrospectiveSection
        );
        await this.store.updateAgent(pmAgent.id, {
          system_prompt: upgradedPrompt,
          version: pmAgent.version + 1,
        });
        appliedChanges.push(
          `pm-chief 시스템 프롬프트 v${pmAgent.version + 1} 회고 반영 업그레이드`
        );
      }
    }

    // 7) 게시판에 변경 리포트 게시 (auto_dispatch_pm = false로 무한 루프 방지)
    const workspace = await this.store.getDefaultWorkspace();
    const reportBody = [
      '## 2주 주기 자동 업그레이드 리포트',
      '',
      `- 점검 시각: ${now.toISOString()}`,
      `- 다음 점검 예정: ${nextCheckAt}`,
      ...(claudeVersion ? [`- 로컬 Claude Code 버전: \`${claudeVersion}\``] : []),
      `- 자동 백업 스냅샷 ID: \`${snapshot.id}\` *(마음에 들지 않으면 업그레이드 센터에서 1클릭 롤백할 수 있어요)*`,
      '',
      '### 발견된 변경 사항',
      ...findings.map((f) => `- **[${f.category}]** ${f.summary}`),
      '',
      '### 자동 적용 내역',
      ...(appliedChanges.length > 0
        ? appliedChanges.map((item) => `- ${item}`)
        : ['- 자동 적용 설정이 꺼져 있어 리포트만 남겼어요.']),
    ].join('\n');

    const reportPost = await this.store.createPost({
      workspace_id: workspace?.id ?? null,
      title: `[업그레이드 리포트] ${now.toISOString().slice(0, 10)} PM·스킬·MCP 점검 결과 (${findings.length}건)`,
      body_md: reportBody,
      post_type: 'upgrade_report',
      status: 'done',
      priority: 'low',
      author_type: 'agent',
      author_name: 'pm-chief',
      author_agent_id: pmAgent?.id ?? null,
      tags: ['upgrade', 'biweekly'],
      auto_dispatch_pm: false,
    });

    return this.store.createUpgradeCheck({
      trigger_type: triggerType,
      checked_at: now.toISOString(),
      next_check_at: nextCheckAt,
      status: 'applied',
      summary: `${findings.length}건의 변경 사항을 확인하고 ${appliedChanges.length}건을 자동 반영했어요.`,
      findings_json: findings,
      applied_changes_json: appliedChanges,
      snapshot_id: snapshot.id,
      report_post_id: reportPost.id,
      error_message: null,
    });
  }
}
