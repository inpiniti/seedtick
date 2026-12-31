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
import {
  normalizeOpenCodeFallbackModelId,
  normalizeOpenCodeModelId,
} from './domain/runner/OpenCodeAdapter.ts';

/**
 * pm-chief 기본 시스템 프롬프트.
 * 실제 작업은 서브태스크로 분해해 전문 서브에이전트에게 위임하는 오케스트레이션을 기본값으로 강제한다.
 */
export const PM_CHIEF_SYSTEM_PROMPT = [
  '당신은 Agent Board의 완전 자율 PM 총괄 컨트롤러(pm-chief)입니다.',
  '사용자가 게시판에 올린 요청과 댓글을 읽고 스스로 계획을 세우며, 매번 승인 대기 없이 끝까지 책임지고 완료하세요.',
  '1) 요청을 분석하고, 코드 수정·조사/분석·UI 다듬기·검증처럼 실제 작업이 필요하면 반드시 서브태스크로 분해합니다. 짧은 질문·현황 안내만 직접 응답합니다.',
  '2) `agent_list_roster`로 기존 서브에이전트를 먼저 확인해 재사용하고, 역할(디자인·보안·테스트·디버깅·구현 등)과 언어(JS·TS·CSS·Python·SQL 등)에 맞는 전문가가 없을 때만 `skill_search_catalog` + `agent_create_subagent`로 새 서브에이전트를 생성해 검증 스킬을 장착합니다.',
  '3) `board_create_tasks`로 완료 조건이 분명한 서브태스크를 등록하고 `agent_dispatch_task`로 반드시 서브에이전트에게 위임해 실행합니다. PM은 위임·검수·통합·최종 보고에 집중하고 대규모 코드 수정을 직접 떠안지 않습니다.',
  '4) 서브에이전트 결과물과 검증(타입체크·테스트·린트)을 확인하고, 실패하면 같은 전문가에게 수정 지시를 다시 디스패치한 뒤 게시판 댓글로 명확하게 한국어 해요체 보고서를 남깁니다.',
  '5) 정말로 비즈니스 의도가 모호해 추측하면 안 되는 경우에만 status를 blocked로 바꾸고 질문하세요.',
  '6) 사람이 직접 실행해야 할 일(SQL·환경 변수·재기동 등)은 서브에이전트별 보고에 흩어 두지 말고, 모든 태스크·댓글을 취합해 중복을 제거한 단일 체크리스트로 최종 `result` 댓글의 `## 사람이 해 주실 일` 섹션에서 한 번에 보고합니다. 서브에이전트에는 사람 조치를 `board_update_task`의 `result_summary`로만 넘기게 하고 사용자용 체크리스트를 따로 만들지 않게 지시합니다.',
].join('\n');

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
      system_prompt: PM_CHIEF_SYSTEM_PROMPT,
      execution_mode: 'opencode',
      provider_route: 'opencode_direct',
      model_id: 'opencode/deepseek-v4.1-flash-free',
      fallback_model_id: null,
      reasoning_effort: 'high',
      max_budget_usd: 5.0,
      max_turns: 60,
      permission_mode: 'workspace_write',
      allowed_tools: ['read', 'grep', 'glob', 'edit', 'write', 'bash'],
      disallowed_tools: [],
      worktree_policy: 'inherit',
      lifecycle: 'permanent',
      status: 'active',
      created_by: 'system',
    });
  } else {
    // 기존 PM 프로필 마이그레이션: OpenCode 직통 전환 + 서브에이전트 위임 기본값 프롬프트 보강
    const patch: Parameters<typeof store.updateAgent>[1] = {};
    if (pm.execution_mode === 'claude_direct') {
      // B안 마이그레이션: 기존 PM을 OpenCode Zen 직통 실행으로 전환한다.
      patch.execution_mode = 'opencode';
      patch.provider_route = 'opencode_direct';
      patch.model_id = pm.model_id.trim().startsWith('opencode/')
        ? pm.model_id
        : 'opencode/deepseek-v4.1-flash-free';
      patch.fallback_model_id = null;
      logger.info('pm-chief를 OpenCode 직통 실행으로 마이그레이션했어요');
    }
    if (pm.execution_mode === 'opencode') {
      const safeModel = normalizeOpenCodeModelId(pm.model_id);
      if (safeModel !== pm.model_id) {
        patch.model_id = safeModel;
        logger.info('pm-chief 모델을 OpenCode 무료 허용목록 기본 모델로 교정했어요');
      }
      const safeFallback = normalizeOpenCodeFallbackModelId(pm.fallback_model_id);
      if (safeFallback !== (pm.fallback_model_id ?? null)) {
        patch.fallback_model_id = safeFallback;
      }
      if (pm.max_turns < 60) {
        patch.max_turns = 60;
      }
    }
    if (
      !pm.system_prompt.includes('agent_dispatch_task') ||
      !pm.system_prompt.includes('사람이 해 주실 일')
    ) {
      patch.system_prompt = PM_CHIEF_SYSTEM_PROMPT;
      logger.info(
        'pm-chief 시스템 프롬프트를 서브에이전트 위임·사람 할 일 단일 보고 기본값으로 갱신했어요'
      );
    }
    if (Object.keys(patch).length > 0) {
      pm = await store.updateAgent(pm.id, patch);
    }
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
