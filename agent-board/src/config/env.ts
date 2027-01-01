// env.ts - Agent Board 로컬 러너 데몬 환경변수 로더

import { resolve } from 'node:path';
import {
  parseErrorMonitorCooldownHours,
  parseErrorMonitorEnabled,
  parseErrorMonitorIntervalMinutes,
  parseErrorMonitorLookbackHours,
  parseErrorMonitorMaxPostsPerScan,
} from '../domain/error-monitor/ErrorMonitorService.ts';
import { parsePmRadarEnabled, parsePmRadarIntervalHours } from '../domain/radar/RadarService.ts';
import { parseVerifyCommands } from '../domain/runner/Verifier.ts';

export interface DaemonEnv {
  supabaseUrl: string;
  supabaseServiceRoleKey: string;
  /** 게이트웨이 프로젝트 Supabase (gateway_api_keys 원본 위치, B안 키 로테이션용) */
  gatewaySupabaseUrl: string;
  gatewaySupabaseServiceRoleKey: string;
  aiGatewayUrl: string;
  aiGatewaySecret: string;
  /** 첨부 이미지·오디오 이해에 명시 지정할 게이트웨이 모델(기본 gemini-3.5-flash-lite) */
  aiGatewayMediaModel: string;
  port: number;
  host: string;
  apiToken: string;
  /** seedtick-auth v1 토큰 검증 시크릿 (선택, 설정 시 로컬 데몬 API도 Auth 토큰 수용) */
  authTokenSecret: string;
  runnerKey: string;
  workspaceRoot: string;
  agentBoardRoot: string;
  pollIntervalMs: number;
  heartbeatIntervalMs: number;
  capabilitySyncIntervalMs: number;
  maxConcurrency: number;
  /** 전체 실행 최대 상한(ms, 기본 4시간). 명시 지정 시 PM·서브태스크 타임아웃 기본 폴백으로도 사용 */
  defaultRunTimeoutMs: number;
  /** PM 1턴 실행 제한 시간(ms, 기본 20분 — 이벤트 기반 깨움 전환으로 장시간 sleep 대기 불필요) */
  pmRunTimeoutMs: number;
  /** 서브태스크 1회 실행 제한 시간(ms, 기본 20분) */
  subtaskRunTimeoutMs: number;
  /** 단일 실행 누적 토큰 상한(input+output, 기본 400,000, 0이면 무제한 — 무료 모델 폭주 방지) */
  runMaxTokens: number;
  /** 원본 스트림 출력이 전혀 없을 때 무응답 중단 기준(ms, 기본 8분, 0이면 비활성) */
  runIdleTimeoutMs: number;
  upgradeIntervalDays: number;
  /** PM 정기 기술 소식 레이더 활성화 여부 (PM_RADAR_ENABLED=false로 비활성화, 기본 true) */
  pmRadarEnabled: boolean;
  /** PM 기술 소식 레이더 점검 주기(시간, 1~720, 기본 168=7일) */
  pmRadarIntervalHours: number;
  /** 에러 로그 모니터링 활성화 여부 (ERROR_MONITOR_ENABLED=false로 비활성화, 기본 true) */
  errorMonitorEnabled: boolean;
  /** 에러 로그 스캔 간격(분, 5~1440, 기본 60) */
  errorMonitorIntervalMinutes: number;
  /** error_logs 조회 기간(시간, 1~168, 기본 24) */
  errorMonitorLookbackHours: number;
  /** 같은 code 재게시 금지 쿨다운(시간, 1~168, 기본 6) */
  errorMonitorCooldownHours: number;
  /** 스캔당 게시글 상한(1~10, 기본 3; 초과 시 요약 1건) */
  errorMonitorMaxPostsPerScan: number;
  /** error_logs 전용 Supabase (미설정 시 SUPABASE_* → GATEWAY_SUPABASE_* 폴백) */
  errorMonitorSupabaseUrl: string;
  errorMonitorSupabaseServiceRoleKey: string;
  claudeBin: string;
  /** OpenCode CLI 실행 파일 (B안: Zen 직통 실행용, 기본 'opencode') */
  opencodeBin: string;
  /** OpenCode 세션/데이터 저장 디렉터리 (기본 <agentBoardRoot>/.agent-board/opencode-data) */
  openCodeDataDir: string;
  t3AcpMcpCall: string;
  t3ProjectId: string;
  /**
   * 서브태스크 종료 직후 데몬이 워크스페이스에서 실행할 검증 명령 목록.
   * AGENT_BOARD_VERIFY_COMMANDS 환경변수(줄바꿈 또는 `;;` 구분). 미설정 시 빈 배열(자동 검증 없음).
   */
  verifyCommands: string[];
}

function parseIntOrDefault(
  raw: string | undefined,
  fallback: number,
  min: number,
  max: number
): number {
  const parsed = Number.parseInt(raw ?? '', 10);
  if (Number.isNaN(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
}

export function loadDaemonEnv(
  source: Record<string, string | undefined> = process.env,
  agentBoardRoot = resolve(import.meta.dir, '../..')
): DaemonEnv {
  const defaultWorkspaceRoot = resolve(agentBoardRoot, '..');
  const hasExplicitDefaultTimeout = Boolean((source.DEFAULT_RUN_TIMEOUT_MS ?? '').trim());
  const defaultRunTimeoutMs = parseIntOrDefault(
    source.DEFAULT_RUN_TIMEOUT_MS,
    14_400_000,
    10_000,
    86_400_000
  );
  const perRunFallbackMs = hasExplicitDefaultTimeout ? defaultRunTimeoutMs : 1_200_000;
  return {
    supabaseUrl: (source.SUPABASE_URL ?? '').trim().replace(/\/+$/, ''),
    supabaseServiceRoleKey: (source.SUPABASE_SERVICE_ROLE_KEY ?? '').trim(),
    gatewaySupabaseUrl: (source.GATEWAY_SUPABASE_URL ?? '').trim().replace(/\/+$/, ''),
    gatewaySupabaseServiceRoleKey: (source.GATEWAY_SUPABASE_SERVICE_ROLE_KEY ?? '').trim(),
    aiGatewayUrl: (source.AI_GATEWAY_URL ?? '').trim().replace(/\/+$/, ''),
    aiGatewaySecret: (source.AI_GATEWAY_SECRET ?? '').trim(),
    aiGatewayMediaModel: (source.AI_GATEWAY_MEDIA_MODEL ?? '').trim() || 'gemini-3.5-flash-lite',
    port: parseIntOrDefault(source.AGENT_BOARD_PORT, 4100, 1024, 65535),
    host: (source.AGENT_BOARD_HOST ?? '127.0.0.1').trim() || '127.0.0.1',
    apiToken: (source.AGENT_BOARD_API_TOKEN ?? '').trim(),
    authTokenSecret: (source.AUTH_TOKEN_SECRET ?? '').trim(),
    runnerKey: (source.RUNNER_KEY ?? 'local-desktop-main').trim() || 'local-desktop-main',
    workspaceRoot: (source.WORKSPACE_ROOT ?? defaultWorkspaceRoot).trim(),
    agentBoardRoot,
    pollIntervalMs: parseIntOrDefault(source.POLL_INTERVAL_MS, 6000, 1000, 120000),
    heartbeatIntervalMs: parseIntOrDefault(source.HEARTBEAT_INTERVAL_MS, 15000, 3000, 300000),
    capabilitySyncIntervalMs: parseIntOrDefault(
      source.CAPABILITY_SYNC_INTERVAL_MS,
      300000,
      15000,
      3600000
    ),
    maxConcurrency: parseIntOrDefault(source.MAX_CONCURRENCY, 3, 1, 20),
    defaultRunTimeoutMs,
    pmRunTimeoutMs: parseIntOrDefault(
      source.PM_RUN_TIMEOUT_MS,
      perRunFallbackMs,
      10_000,
      86_400_000
    ),
    subtaskRunTimeoutMs: parseIntOrDefault(
      source.SUBTASK_RUN_TIMEOUT_MS,
      perRunFallbackMs,
      10_000,
      86_400_000
    ),
    runMaxTokens:
      (source.RUN_MAX_TOKENS ?? '').trim() === '0'
        ? 0
        : parseIntOrDefault(source.RUN_MAX_TOKENS, 400_000, 10_000, 5_000_000),
    runIdleTimeoutMs:
      (source.RUN_IDLE_TIMEOUT_MS ?? '').trim() === '0'
        ? 0
        : parseIntOrDefault(source.RUN_IDLE_TIMEOUT_MS, 480_000, 10_000, 3_600_000),
    upgradeIntervalDays: parseIntOrDefault(source.UPGRADE_INTERVAL_DAYS, 14, 1, 90),
    pmRadarEnabled: parsePmRadarEnabled(source.PM_RADAR_ENABLED),
    pmRadarIntervalHours: parsePmRadarIntervalHours(source.PM_RADAR_INTERVAL_HOURS),
    errorMonitorEnabled: parseErrorMonitorEnabled(source.ERROR_MONITOR_ENABLED),
    errorMonitorIntervalMinutes: parseErrorMonitorIntervalMinutes(
      source.ERROR_MONITOR_INTERVAL_MINUTES
    ),
    errorMonitorLookbackHours: parseErrorMonitorLookbackHours(source.ERROR_MONITOR_LOOKBACK_HOURS),
    errorMonitorCooldownHours: parseErrorMonitorCooldownHours(source.ERROR_MONITOR_COOLDOWN_HOURS),
    errorMonitorMaxPostsPerScan: parseErrorMonitorMaxPostsPerScan(
      source.ERROR_MONITOR_MAX_POSTS_PER_SCAN
    ),
    errorMonitorSupabaseUrl: (source.ERROR_MONITOR_SUPABASE_URL ?? '').trim().replace(/\/+$/, ''),
    errorMonitorSupabaseServiceRoleKey: (
      source.ERROR_MONITOR_SUPABASE_SERVICE_ROLE_KEY ?? ''
    ).trim(),
    claudeBin: (source.CLAUDE_BIN ?? 'claude').trim() || 'claude',
    opencodeBin: (source.OPENCODE_BIN ?? 'opencode').trim() || 'opencode',
    openCodeDataDir:
      source.OPENCODE_DATA_DIR?.trim() || resolve(agentBoardRoot, '.agent-board', 'opencode-data'),
    t3AcpMcpCall: (source.T3_ACP_MCP_CALL ?? '').trim(),
    t3ProjectId: (source.T3_PROJECT_ID ?? '').trim(),
    verifyCommands: parseVerifyCommands(source.AGENT_BOARD_VERIFY_COMMANDS),
  };
}

export function assertSupabaseConfigured(env: DaemonEnv): void {
  if (!env.supabaseUrl || !env.supabaseServiceRoleKey) {
    throw new Error(
      'SUPABASE_URL 및 SUPABASE_SERVICE_ROLE_KEY가 필요합니다. agent-board/.env.example을 참고해 설정해 주세요.'
    );
  }
}

/** Agent Board는 모든 모델 호출을 반드시 reportist-ai-gateway로만 라우팅한다. */
export function assertAiGatewayConfigured(env: DaemonEnv): void {
  if (!env.aiGatewayUrl) {
    throw new Error(
      'AI_GATEWAY_URL이 필요합니다. Agent Board는 항상 reportist-ai-gateway를 통해서만 실행됩니다.'
    );
  }
}
