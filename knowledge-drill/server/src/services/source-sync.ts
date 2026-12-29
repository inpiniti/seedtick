import { existsSync, readFileSync } from 'node:fs';
import { fetchHeadCommitSha } from '../../../pipeline/src/github.ts';
import { type IngestOptions, ingestSource } from '../../../pipeline/src/ingest.ts';
import { enabledSources } from '../../../pipeline/src/registry.ts';
import type { AutoSyncState, SourceUpdateCheck } from '../../../shared/types.ts';
import { config } from '../config.ts';
import { nowIso } from '../db/index.ts';
import { getSource, listSources, updateSource } from '../db/sources.ts';

const activeSyncs = new Set<string>();
let checking = false;

export function isSourceSyncing(sourceId: string): boolean {
  return activeSyncs.has(sourceId);
}

/** 백그라운드에서 소스 하나를 수집한다. 이미 수집 중이면 false를 돌려준다. */
export function syncSourceInBackground(sourceId: string, options: IngestOptions = {}): boolean {
  if (activeSyncs.has(sourceId)) return false;
  activeSyncs.add(sourceId);
  void ingestSource(sourceId, options)
    .catch((error) => {
      console.error(`[ingest] ${sourceId}`, error);
    })
    .finally(() => activeSyncs.delete(sourceId));
  return true;
}

/** 소스 하나를 수집하고 끝날 때까지 기다린다. */
export async function syncSourceNow(sourceId: string, options: IngestOptions = {}): Promise<void> {
  if (activeSyncs.has(sourceId)) throw new Error('이미 이 소스를 수집하고 있어요.');
  activeSyncs.add(sourceId);
  try {
    await ingestSource(sourceId, options);
  } finally {
    activeSyncs.delete(sourceId);
  }
}

export type SourceHeadAction = 'baseline' | 'up-to-date' | 'changed' | 'unknown';

/** 저장된 원천 기준선과 원격 head SHA를 비교해 다음 조치를 결정한다. */
export function classifySourceHead(
  storedSha: string | null | undefined,
  headSha: string | null | undefined
): SourceHeadAction {
  if (!headSha) return 'unknown';
  if (!storedSha) return 'baseline';
  if (storedSha === headSha) return 'up-to-date';
  return 'changed';
}

export interface SourceStateSnapshot {
  generatedAt?: string;
  sources?: Record<string, { commitSha?: string | null; syncedAt?: string | null }>;
}

export function parseSourceState(raw: string): SourceStateSnapshot {
  try {
    const parsed = JSON.parse(raw) as SourceStateSnapshot;
    if (!parsed || typeof parsed !== 'object') return { sources: {} };
    return { generatedAt: parsed.generatedAt, sources: parsed.sources ?? {} };
  } catch {
    return { sources: {} };
  }
}

/**
 * `kb/sources-state.json`에 저장된 시드 시점의 commit 기준선을 DB로 옮긴다.
 * 이미 기준선이 있는 소스는 건드리지 않는다.
 */
export function applySourceStateSnapshot(): number {
  if (!existsSync(config.sourceStateFile)) return 0;
  let snapshot: SourceStateSnapshot;
  try {
    snapshot = parseSourceState(readFileSync(config.sourceStateFile, 'utf8'));
  } catch {
    return 0;
  }
  let applied = 0;
  for (const source of listSources()) {
    const entry = snapshot.sources?.[source.id];
    if (!entry?.commitSha || source.lastCommitSha) continue;
    updateSource(source.id, {
      lastCommitSha: entry.commitSha,
      lastSyncedAt: source.lastSyncedAt ?? entry.syncedAt ?? null,
    });
    applied += 1;
  }
  return applied;
}

const autoState: AutoSyncState = {
  enabled: false,
  intervalHours: config.env.autoSyncHours,
  running: false,
  lastCheckAt: null,
  nextCheckAt: null,
  lastCheck: [],
  lastSyncedAt: null,
  lastError: null,
};

export function getAutoSyncState(): AutoSyncState {
  return { ...autoState, running: checking, lastCheck: [...autoState.lastCheck] };
}

export function isAutoSyncChecking(): boolean {
  return checking;
}

/**
 * 활성 소스의 원격 head SHA를 확인하고, 기준선과 달라진 소스만 다시 수집한다.
 * 기준선이 없는 소스는 현재 head를 기준선으로 기록만 하고 수집하지 않는다.
 */
export async function checkAndSyncSources(
  options: { sync?: boolean } = {}
): Promise<SourceUpdateCheck[]> {
  if (checking) return [...autoState.lastCheck];
  checking = true;
  autoState.running = true;
  autoState.lastError = null;
  const checks: SourceUpdateCheck[] = [];
  try {
    for (const sourceConfig of enabledSources()) {
      const source = getSource(sourceConfig.id);
      if (!source) continue;
      if (activeSyncs.has(source.id)) {
        checks.push({
          id: source.id,
          state: 'changed',
          headSha: source.lastCommitSha,
          detail: '이미 소스를 수집하고 있어요.',
        });
        continue;
      }
      const headSha = await fetchHeadCommitSha(sourceConfig);
      if (!headSha) {
        checks.push({
          id: source.id,
          state: 'error',
          headSha: null,
          detail: 'GitHub에서 head commit을 확인하지 못했어요.',
        });
        continue;
      }
      const action = classifySourceHead(source.lastCommitSha, headSha);
      if (action === 'baseline') {
        updateSource(source.id, { lastCommitSha: headSha });
        checks.push({ id: source.id, state: 'baseline', headSha });
      } else if (action === 'up-to-date' || options.sync === false) {
        checks.push({
          id: source.id,
          state: action === 'changed' ? 'changed' : 'up-to-date',
          headSha,
        });
      } else {
        try {
          await syncSourceNow(source.id, { refreshTree: true });
          autoState.lastSyncedAt = nowIso();
          checks.push({ id: source.id, state: 'synced', headSha });
        } catch (error) {
          checks.push({
            id: source.id,
            state: 'error',
            headSha,
            detail: error instanceof Error ? error.message : String(error),
          });
        }
      }
    }
    return checks;
  } finally {
    autoState.lastCheck = checks;
    autoState.lastCheckAt = nowIso();
    if (autoState.intervalHours > 0) {
      autoState.nextCheckAt = new Date(
        Date.now() + autoState.intervalHours * 3_600_000
      ).toISOString();
    }
    autoState.running = false;
    checking = false;
  }
}

async function runUpdateCheck(): Promise<void> {
  if (checking) return;
  try {
    await checkAndSyncSources();
  } catch (error) {
    autoState.lastError = error instanceof Error ? error.message : String(error);
    console.error('[auto-sync]', error);
  }
}

let intervalTimer: ReturnType<typeof setInterval> | null = null;
let bootTimer: ReturnType<typeof setTimeout> | null = null;

/** 주기적으로 원천 변경을 확인하는 스케줄러를 시작한다. `KD_AUTO_SYNC_HOURS=0`이면 꺼진다. */
export function startAutoSync(): void {
  const hours = config.env.autoSyncHours;
  autoState.enabled = hours > 0;
  autoState.intervalHours = hours;
  if (!(hours > 0) || intervalTimer) return;

  const bootDelay = config.env.autoSyncBootDelayMs;
  autoState.nextCheckAt = new Date(Date.now() + bootDelay).toISOString();
  bootTimer = setTimeout(() => {
    void runUpdateCheck();
  }, bootDelay);
  (bootTimer as { unref?: () => void }).unref?.();

  intervalTimer = setInterval(() => {
    void runUpdateCheck();
  }, hours * 3_600_000);
  (intervalTimer as { unref?: () => void }).unref?.();
}

export function stopAutoSync(): void {
  if (bootTimer) clearTimeout(bootTimer);
  if (intervalTimer) clearInterval(intervalTimer);
  bootTimer = null;
  intervalTimer = null;
  autoState.enabled = false;
}
