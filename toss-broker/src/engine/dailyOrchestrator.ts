// engine/dailyOrchestrator.ts - toss-broker 단독 데몬의 하루 스윙 사이클 오케스트레이터 (LLM 0%)
//
// 외부 스케줄러나 별도 자동매매 프로세스 없이, 토스 미국장 달력만으로
// 아래 단계를 us_date당 1회 멱등하게 트리거한다.
//   1) 장 마감 +15분 : analyzer 일일 배치 스냅샷
//   2) 장 마감 +20분 : 토스 실계좌 잔고·보유 스냅샷 동기화 (기존 보유 자동 인수)
//   3) 장 마감 +25분 : gateway 19동물 심의 → swing_plans(PENDING) 생성 + Discord 요약
//   4) 소수점 거래창 : PENDING SwingPlan 헌법 검증 → 체결
//   5) 토요일 09:00 KST : 비버 주간 복기
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import type { BrokerEnvConfig } from '../config/env.ts';
import { getUsDateFromDt, isInFractionalOrderWindow } from '../toss/marketCalendar.ts';
import type { TossClient } from '../toss/tossClient.ts';
import type { SwingExecutor } from './executor.ts';

export interface OrchestratorDeps {
  config: Pick<
    BrokerEnvConfig,
    'analyzerUrl' | 'analyzerToken' | 'gatewayUrl' | 'swingMode' | 'accountId' | 'autoOrchestrate'
  >;
  tossClient: TossClient;
  executor: SwingExecutor;
  fetchImpl?: typeof fetch;
  /** null이면 메모리에만 멱등 상태를 둔다 (테스트용). */
  stateFilePath?: string | null;
}

export interface OrchestratorStepResult {
  step: string;
  ok: boolean;
  detail: string;
}

export interface OrchestratorCycleResult {
  usDate: string;
  steps: OrchestratorStepResult[];
}

const CYCLE_OFFSETS_MIN = [
  { step: 'snapshot', minutes: 15 },
  { step: 'sync', minutes: 20 },
  { step: 'deliberate', minutes: 25 },
] as const;

function kstDate(now: Date): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Seoul',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  const y = parts.find((p) => p.type === 'year')?.value ?? '1970';
  const m = parts.find((p) => p.type === 'month')?.value ?? '01';
  const d = parts.find((p) => p.type === 'day')?.value ?? '01';
  return `${y}-${m}-${d}`;
}

function isSaturdayMorningKst(now: Date): boolean {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Seoul',
    weekday: 'short',
    hour: '2-digit',
    hour12: false,
  }).formatToParts(now);
  const weekday = parts.find((p) => p.type === 'weekday')?.value ?? '';
  const hour = Number.parseInt(parts.find((p) => p.type === 'hour')?.value ?? '0', 10);
  return weekday === 'Sat' && hour >= 9;
}

export class DailyOrchestrator {
  private readonly config: OrchestratorDeps['config'];
  private readonly tossClient: TossClient;
  private readonly executor: SwingExecutor;
  private readonly fetchImpl: typeof fetch;
  private readonly stateFilePath: string | null;
  private readonly done = new Set<string>();

  constructor(deps: OrchestratorDeps) {
    this.config = deps.config;
    this.tossClient = deps.tossClient;
    this.executor = deps.executor;
    this.fetchImpl = deps.fetchImpl ?? fetch;
    this.stateFilePath =
      deps.stateFilePath === null
        ? null
        : (deps.stateFilePath ?? resolve(process.cwd(), 'data', 'orchestrator-state.json'));

    if (this.stateFilePath) {
      try {
        const raw = JSON.parse(readFileSync(this.stateFilePath, 'utf-8')) as unknown;
        if (Array.isArray(raw)) {
          for (const key of raw) if (typeof key === 'string') this.done.add(key);
        }
      } catch {
        // 상태 파일이 없거나 손상되었으면 빈 멱등 집합으로 시작한다.
      }
    }
  }

  isEnabled(): boolean {
    return this.config.autoOrchestrate;
  }

  getCompletedKeys(): string[] {
    return [...this.done];
  }

  private mark(key: string): void {
    this.done.add(key);
    if (!this.stateFilePath) return;
    try {
      mkdirSync(dirname(this.stateFilePath), { recursive: true });
      writeFileSync(this.stateFilePath, JSON.stringify([...this.done]), 'utf-8');
    } catch (error) {
      console.warn('[Orchestrator] 멱등 상태 저장 실패:', error);
    }
  }

  private async postJson(
    url: string,
    body: unknown,
    headers: Record<string, string> = {}
  ): Promise<string> {
    const response = await this.fetchImpl(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify(body),
    });
    const text = await response.text();
    if (!response.ok) throw new Error(`HTTP ${response.status}: ${text.slice(0, 200)}`);
    return text;
  }

  /** 배치 스냅샷 → 잔고 동기화 → 위원회 심의를 즉시 1회 실행한다 (수동 run-cycle 엔드포인트). */
  async runCycle(now: Date = new Date(), force = false): Promise<OrchestratorCycleResult> {
    const usDate = getUsDateFromDt(now);
    const steps: OrchestratorStepResult[] = [];

    const run = async (step: string, fn: () => Promise<string>): Promise<void> => {
      const key = `${usDate}:${step}`;
      if (!force && this.done.has(key)) {
        steps.push({ step, ok: true, detail: 'already completed' });
        return;
      }
      try {
        const detail = await fn();
        this.mark(key);
        steps.push({ step, ok: true, detail });
      } catch (error) {
        steps.push({
          step,
          ok: false,
          detail: error instanceof Error ? error.message : String(error),
        });
      }
    };

    await run('snapshot', async () => {
      const headers: Record<string, string> = {};
      if (this.config.analyzerToken) {
        headers.Authorization = `Bearer ${this.config.analyzerToken}`;
      }
      const url = `${this.config.analyzerUrl}/api/tools/swing/batch/snapshot?market=US&max_symbols=90`;
      const text = await this.postJson(url, {}, headers);
      return `analyzer batch ok (${text.slice(0, 80)})`;
    });

    await run('sync', async () => {
      const snapshot = await this.executor.syncPortfolioSnapshot();
      return `holdings=${snapshot.holdings.length} equity=$${snapshot.total_equity_usd}`;
    });

    await run('deliberate', async () => {
      const url = `${this.config.gatewayUrl}/v1/swing/deliberate`;
      // SSE 응답 끝까지 읽어 위원회 심의와 swing_plans 저장이 완료될 때까지 기다린다.
      await this.postJson(url, {
        market: 'US',
        mode: this.config.swingMode,
        policy: 'auto',
        accountId: this.config.accountId,
        query: '',
      });
      return 'committee deliberation completed';
    });

    const failed = steps.filter((s) => !s.ok).length;
    if (failed === 0) {
      await this.executor.notifyDiscord(
        '일일 스윙 사이클 완료',
        `${usDate} 배치·잔고·위원회 심의가 모두 완료되었습니다.`
      );
    }
    return { usDate, steps };
  }

  private async runWeekly(now: Date): Promise<OrchestratorStepResult> {
    const weekKey = kstDate(now);
    const key = `weekly:${weekKey}`;
    if (this.done.has(key)) return { step: 'weekly-review', ok: true, detail: 'already completed' };
    try {
      await this.postJson(`${this.config.gatewayUrl}/v1/swing/weekly-review`, {
        days: 14,
        policy: 'auto',
      });
      this.mark(key);
      return { step: 'weekly-review', ok: true, detail: 'beaver weekly review completed' };
    } catch (error) {
      return {
        step: 'weekly-review',
        ok: false,
        detail: error instanceof Error ? error.message : String(error),
      };
    }
  }

  /** 데몬 메인 루프(약 60초 간격)에서 호출하는 진입점. */
  async tick(now: Date = new Date()): Promise<OrchestratorCycleResult> {
    const usDate = getUsDateFromDt(now);
    const steps: OrchestratorStepResult[] = [];

    if (!this.isEnabled()) {
      return { usDate, steps: [{ step: 'disabled', ok: true, detail: 'AUTO_ORCHESTRATE=false' }] };
    }

    if (isSaturdayMorningKst(now)) steps.push(await this.runWeekly(now));

    const session = await this.tossClient.getUsCalendar(usDate);
    if (!session?.regularMarket) {
      steps.push({ step: 'market-closed', ok: true, detail: '주말·공휴장: 일일 사이클 스킵' });
      return { usDate, steps };
    }

    const closeMs = Date.parse(session.regularMarket.end);
    if (Number.isFinite(closeMs)) {
      const nowMs = now.getTime();
      const due = CYCLE_OFFSETS_MIN.some(
        ({ step, minutes }) =>
          nowMs >= closeMs + minutes * 60_000 &&
          nowMs < closeMs + (minutes + 6) * 60_000 &&
          !this.done.has(`${usDate}:${step}`)
      );
      if (due) steps.push(...(await this.runCycle(now)).steps);
    }

    if (isInFractionalOrderWindow(session, now)) {
      const result = await this.executor.executePlan(undefined, { dryRun: false, now });
      if (result.executions.length > 0) {
        steps.push({
          step: 'execute',
          ok: true,
          detail: `${result.executions.length} orders executed`,
        });
      }
    }

    return { usDate, steps };
  }
}
