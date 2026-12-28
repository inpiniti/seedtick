// bootstrap.ts - PM(pm-chief) 초기 스킬·MCP·워크스페이스·2주 업그레이드 일정 부트스트랩 (`bun run bootstrap:pm`)

import {
  assertAiGatewayConfigured,
  assertSupabaseConfigured,
  loadDaemonEnv,
} from './config/env.ts';
import {
  buildDefaultMcpServers,
  evaluateMcpHealth,
  scanLocalSkills,
} from './domain/capabilities/SkillScanner.ts';
import { SupabaseStore } from './domain/db/SupabaseStore.ts';
import { GatewayModelClient } from './domain/gateway/GatewayModelClient.ts';
import { createLogger } from './domain/logger.ts';

export async function runBootstrap(): Promise<void> {
  const logger = createLogger('bootstrap');
  const env = loadDaemonEnv();
  assertSupabaseConfigured(env);
  assertAiGatewayConfigured(env);

  const store = new SupabaseStore(env.supabaseUrl, env.supabaseServiceRoleKey);

  // 1) 시스템 설정 및 기본 워크스페이스 동기화 (항상 ai-gateway 강제)
  await store.updateSystemSettings({
    full_auto_mode: true,
    default_provider_route: 'ai_gateway',
    upgrade_interval_days: env.upgradeIntervalDays,
    ai_gateway_url: env.aiGatewayUrl,
  });

  await store.upsertWorkspace({
    slug: 'seedtick',
    name: 'Seedtick Monorepo',
    root_path: env.workspaceRoot,
    default_branch: 'main',
    t3_project_id: env.t3ProjectId || null,
    worktree_enabled: true,
  });

  // 2) 로컬 스킬 스캔 및 카탈로그 등록
  const scannedSkills = scanLocalSkills({
    agentBoardRoot: env.agentBoardRoot,
    workspaceRoot: env.workspaceRoot,
    includeGlobalClaude: true,
  });
  const savedSkills = [];
  for (const skill of scannedSkills) {
    savedSkills.push(await store.upsertSkill(skill));
  }
  logger.info('스킬 카탈로그 동기화 완료', { count: savedSkills.length });

  // 3) 기본 MCP 서버 등록 및 헬스체크
  const defaultMcps = buildDefaultMcpServers(env.agentBoardRoot);
  const savedMcps = [];
  for (const mcp of defaultMcps) {
    const health = evaluateMcpHealth(mcp, process.env);
    savedMcps.push(
      await store.upsertMcpServer({
        ...mcp,
        health_status: health.status,
        health_detail: health.detail,
        last_checked_at: new Date().toISOString(),
      })
    );
  }
  logger.info('기본 MCP 서버 등록 완료', {
    mcps: savedMcps.map((m) => `${m.slug}:${m.health_status}`),
  });

  // 4) pm-chief 에이전트 확보 및 코어 스킬·MCP 자동 탑재
  let pm = await store.getAgentBySlug('pm-chief');
  if (!pm) {
    pm = await store.upsertAgent({
      slug: 'pm-chief',
      display_name: 'PM 총괄 컨트롤러',
      role_type: 'pm',
      specialty_role: 'orchestrator',
      languages: ['typescript', 'javascript', 'css', 'python', 'sql'],
      description:
        '게시판 요청을 완전 자율로 접수·분해하고, 필요한 전문 서브에이전트를 매칭·동적 생성해 완료까지 총괄합니다.',
      system_prompt:
        '당신은 Agent Board의 완전 자율 PM 총괄 컨트롤러(pm-chief)입니다. 게시판 요청을 분석·분해하고 필요한 전문 서브에이전트를 생성·배정해 검증 완료 후 한국어 해요체로 보고하세요.',
      execution_mode: 'opencode',
      provider_route: 'opencode_direct',
      model_id: 'opencode/deepseek-v4.1-flash-free',
      fallback_model_id: null,
      reasoning_effort: 'high',
      max_budget_usd: 5.0,
      max_turns: 35,
      permission_mode: 'workspace_write',
      allowed_tools: ['read', 'grep', 'glob', 'edit', 'write', 'bash'],
      disallowed_tools: [],
      worktree_policy: 'inherit',
      lifecycle: 'permanent',
      status: 'active',
      created_by: 'system',
    });
  } else if (pm.execution_mode === 'claude_direct') {
    // B안 마이그레이션: 기존 PM을 OpenCode Zen 직통 실행으로 전환한다.
    pm = await store.updateAgent(pm.id, {
      execution_mode: 'opencode',
      provider_route: 'opencode_direct',
      model_id: pm.model_id.trim().startsWith('opencode/')
        ? pm.model_id
        : 'opencode/deepseek-v4.1-flash-free',
      fallback_model_id: null,
    });
    logger.info('pm-chief를 OpenCode 직통 실행으로 마이그레이션했어요');
  }

  const pmSkills = savedSkills.filter(
    (s) =>
      s.enabled &&
      s.trust_level === 'verified' &&
      (s.source_type === 'board_core' ||
        s.slug === 'handle-issue' ||
        s.slug === 'find-domain' ||
        s.slug === 'add-domain')
  );
  await store.setAgentSkills(
    pm.id,
    pmSkills.map((s) => s.id),
    true
  );

  const pmMcps = savedMcps.filter((m) => m.enabled && m.trust_level === 'verified');
  await store.setAgentMcps(
    pm.id,
    pmMcps.map((m) => m.id)
  );
  logger.info('pm-chief 역량 탑재 완료', {
    skills: pmSkills.map((s) => s.slug),
    mcps: pmMcps.map((m) => m.slug),
  });

  // 5) reportist-ai-gateway 모델 캐시 초기 동기화
  if (env.aiGatewayUrl) {
    try {
      const gwClient = new GatewayModelClient(env.aiGatewayUrl, env.aiGatewaySecret);
      const models = await gwClient.fetchModels();
      if (models.length > 0) {
        await store.replaceGatewayModels(models);
        logger.info('AI Gateway 모델 목록 동기화 완료', { count: models.length });
      }
    } catch (err) {
      logger.warn('AI Gateway 모델 조회 건너뜀', {
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  // 6) 2주 업그레이드 체크 기준점 초기화 (이미 있으면 유지)
  const latestUpgrade = await store.getLatestUpgradeCheck();
  if (!latestUpgrade) {
    const now = new Date();
    const nextCheckAt = new Date(
      now.getTime() + env.upgradeIntervalDays * 24 * 60 * 60 * 1000
    ).toISOString();
    await store.createUpgradeCheck({
      trigger_type: 'manual',
      checked_at: now.toISOString(),
      next_check_at: nextCheckAt,
      status: 'no_changes',
      summary: '초기 PM 부트스트랩을 완료했어요. 다음 점검은 14일 뒤에 자동 실행돼요.',
      findings_json: [],
      applied_changes_json: [],
      snapshot_id: null,
      report_post_id: null,
      error_message: null,
    });
  }

  logger.info('Agent Board PM 부트스트랩 완료');
}

if (import.meta.main) {
  runBootstrap().catch((err) => {
    process.stderr.write(`부트스트랩 실패: ${err instanceof Error ? err.message : String(err)}\n`);
    process.exit(1);
  });
}
