import { kstDateString } from './jobs/youtubeJobs.ts';

// 프로세스 내 일일 스케줄러: 매일 23:50(KST)에 하이프 수집 잡을 실행한다.
// HF Space가 잠든 경우 타이머가 돌지 않으므로, 못다 한 수집은 서버가 깨어난 뒤
// "오늘 23:50을 지났는데 아직 수집 전"인 경우 즉시 실행해 보정한다.
// (항상 떠 있는 환경이 아니라면 외부 cron이 잡 엔드포인트를 직접 호출하는 편이 확실하다.)

const COLLECT_HOUR = 23;
const COLLECT_MINUTE = 50;
const KST_OFFSET_MS = 9 * 60 * 60 * 1000;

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

  let lastCollectedDate: string | null = null;
  let running = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  async function runOnce(reason: string): Promise<void> {
    if (running) return;
    const today = kstDateString(now());
    if (lastCollectedDate === today) return;
    running = true;
    // 실패해도 같은 날 무한 재시도하지 않도록 날짜를 먼저 확정한다.
    lastCollectedDate = today;
    try {
      const result = await options.collect();
      log(`collected (${reason}): ${JSON.stringify(result)?.slice(0, 300)}`);
    } catch (cause) {
      logError(`collect failed (${reason})`, cause);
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
