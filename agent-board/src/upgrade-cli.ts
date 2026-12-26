// upgrade-cli.ts - 2주 업그레이드 점검 수동 실행 CLI (`bun run upgrade:check`)

import { assertSupabaseConfigured, loadDaemonEnv } from './config/env.ts';
import { SupabaseStore } from './domain/db/SupabaseStore.ts';
import { createLogger } from './domain/logger.ts';
import { ClaudeDirectAdapter } from './domain/runner/ClaudeDirectAdapter.ts';
import { BiweeklyUpgradeService } from './domain/upgrade/BiweeklyUpgradeService.ts';

async function main(): Promise<void> {
  const logger = createLogger('upgrade-cli');
  const env = loadDaemonEnv();
  assertSupabaseConfigured(env);

  const store = new SupabaseStore(env.supabaseUrl, env.supabaseServiceRoleKey);
  const claude = new ClaudeDirectAdapter(env);
  const service = new BiweeklyUpgradeService(
    store,
    { agentBoardRoot: env.agentBoardRoot, workspaceRoot: env.workspaceRoot },
    { getClaudeVersion: () => claude.getVersion() }
  );

  const result = await service.runCheck('manual');
  logger.info('수동 업그레이드 점검 완료', {
    status: result.status,
    summary: result.summary,
    nextCheckAt: result.next_check_at,
    snapshotId: result.snapshot_id,
    reportPostId: result.report_post_id,
  });
}

if (import.meta.main) {
  main().catch((err) => {
    process.stderr.write(
      `업그레이드 점검 실패: ${err instanceof Error ? err.message : String(err)}\n`
    );
    process.exit(1);
  });
}
