import { kstDateString } from './jobs/youtubeJobs.ts';

// 프로세스 내 일일 스케줄러: 매일 23:50(KST)에 하이프 수집 잡을 실행한다.
// HF Space가 잠든 경우 타이머가 돌지 않으므로, 못다 한 수집은 서버가 깨어난 뒤
// "오늘 23:50을 지났는데 아직 수집 전"인 경우 즉시 실행해 보정한다.
// 수집이 실패하면 같은 날에 한해 제한적으로 재시도하고, 성공했을 때만 "그날 수집 완료"로 확정한다.
// (항상 떠 있는 환경이 아니라면 외부 cron이 잡 엔드포인트를 직접 호출하는 편이 확실하다.)

const COLLECT_HOUR = 23;
const COLLECT_MINUTE = 50;
const KST_OFFSET_MS = 9 * 60 * 60 * 1000;

// 실패 재시도 정책: 실패 후 10분 → 20분 → 30분(상한) 간격으로 최대 4회 재시도한다.
// (첫 실행 포함 하루 최대 5회 시도. 모두 실패하면 그날은 포기하고 다음 날 23:50에 다시 시도한다.)
const RETRY_BASE_DELAY_MS = 10 * 60 * 1000;
const RETRY_MAX_DELAY_MS = 30 * 60 * 1000;
const MAX_RETRY_ATTEMPTS = 4;

function collectTimeOnKstDateOf(from: Date): number {
  const kstNow = new Date(from.getTime() + KST_OFFSET_MS);
  return (
    Date.UTC(
      kstNow.getUTCFullYear(),
      kstNow.getUTCMonth(),
      kstNow.getUTCDate(),
      COLLECT_HOUR,
      COLLECT_MINUTE,
      0,
      0
    ) - KST_OFFSET_MS
  );
}

/** from 이후(포함)의 다음 23:50 KST 시각을 반환한다. */
export function nextKstCollectTime(from: Date = new Date()): Date {
  const todayDueMs = collectTimeOnKstDateOf(from);
  if (from.getTime() <= todayDueMs) return new Date(todayDueMs);
  return new Date(todayDueMs + 24 * 60 * 60 * 1000);
}

export interface HypeSchedulerOptions {
  enabled: boolean;
  collect: () => Promise<unknown>;
  now?: () => Date;
  log?: (message: string) => void;
  logError?: (message: string, cause?: unknown) => void;
  /** 첫 재시도까지의 지연(ms). 이후 지수 백오프로 늘어난다. 기본 10분. */
  retryBaseDelayMs?: number;
  /** 재시도 지연 상한(ms). 기본 30분. */
  retryMaxDelayMs?: number;
  /** 실패 후 최대 재시도 횟수. 기본 4회(총 5회 시도). */
  maxRetries?: number;
}

export interface HypeScheduler {
  start: () => void;
}

export function createHypeScheduler(options: HypeSchedulerOptions): HypeScheduler {
  const now = options.now ?? (() => new Date());
  const log = options.log ?? ((message: string) => console.info(`[hype-scheduler] ${message}`));
  const logError =
    options.logError ??
    ((message: string, cause?: unknown) =>
      console.error(
        `[hype-scheduler] ${message}`,
        cause instanceof Error ? cause.message : (cause ?? '')
      ));
  const retryBaseDelayMs = options.retryBaseDelayMs ?? RETRY_BASE_DELAY_MS;
  const retryMaxDelayMs = options.retryMaxDelayMs ?? RETRY_MAX_DELAY_MS;
  const maxRetries = options.maxRetries ?? MAX_RETRY_ATTEMPTS;

  // 마지막으로 "성공"한 수집 날짜(KST). 성공 전에는 null로 남아 실패 시 재시도를 허용한다.
  let lastCollectedDate: string | null = null;
  // 실패가 누적된 날짜와 그 날의 연속 실패 횟수.
  let failedDate: string | null = null;
  let failedAttempts = 0;
  // 재시도 한도를 넘겨 그날은 더 시도하지 않기로 한 날짜.
  let exhaustedDate: string | null = null;
  let running = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let retryTimer: ReturnType<typeof setTimeout> | undefined;

  function clearRetryTimer(): void {
    if (retryTimer) {
      clearTimeout(retryTimer);
      retryTimer = undefined;
    }
  }

  function scheduleRetry(delayMs: number): void {
    clearRetryTimer();
    retryTimer = setTimeout(() => {
      retryTimer = undefined;
      void runOnce('retry');
    }, delayMs);
    const unref = (retryTimer as { unref?: () => void }).unref;
    if (typeof unref === 'function') unref.call(retryTimer);
  }

  async function runOnce(reason: string): Promise<void> {
    if (running) return;
    if (reason !== 'retry') clearRetryTimer();
    const today = kstDateString(now());
    if (lastCollectedDate === today) return;
    if (exhaustedDate === today) return;
    if (failedDate !== today) {
      failedDate = today;
      failedAttempts = 0;
    }
    running = true;
    try {
      const result = await options.collect();
      // 성공했을 때만 그날 수집 완료로 확정한다.
      lastCollectedDate = today;
      failedDate = null;
      failedAttempts = 0;
      log(`collected (${reason}): ${JSON.stringify(result)?.slice(0, 300)}`);
    } catch (cause) {
      failedAttempts += 1;
      if (failedAttempts > maxRetries) {
        exhaustedDate = today;
        logError(
          `collect gave up after ${failedAttempts} attempts (${reason}); not retrying again today`,
          cause
        );
      } else {
        const delayMs = Math.min(retryBaseDelayMs * 2 ** (failedAttempts - 1), retryMaxDelayMs);
        logError(
          `collect failed (${reason}, attempt ${failedAttempts}/${maxRetries + 1}); retry ${failedAttempts}/${maxRetries} in ${Math.round(delayMs / 1000)}s`,
          cause
        );
        scheduleRetry(delayMs);
      }
    } finally {
      running = false;
    }
  }

  function scheduleNext(): void {
    const next = nextKstCollectTime(now());
    const delay = Math.max(0, next.getTime() - now().getTime());
    timer = setTimeout(() => {
      void runOnce('scheduled').finally(scheduleNext);
    }, delay);
    const unref = (timer as { unref?: () => void }).unref;
    if (typeof unref === 'function') unref.call(timer);
    log(`next collect at ${next.toISOString()}`);
  }

  return {
    start() {
      if (!options.enabled) return;
      // 오늘 23:50을 이미 지났는데 아직 수집 전이면(잠들었다 깨어난 경우) 즉시 보정 실행.
      const current = now();
      if (current.getTime() >= collectTimeOnKstDateOf(current)) {
        void runOnce('catch-up');
      }
      scheduleNext();
    },
  };
}
