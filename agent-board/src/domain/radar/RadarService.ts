// RadarService.ts - PM 정기 기술 소식 레더: 출처 수집 → 관련도 스코어링·중복 제거 → 게시글 생성

import { type Logger, createLogger } from '../logger.ts';
import type { BoardPost, IBoardStore, UpsertRadarItemInput } from '../types.ts';
import {
  DEFAULT_RADAR_MAX_ITEMS,
  type ScoredRadarCandidate,
  normalizeRadarUrl,
  selectRadarItems,
} from './scoring.ts';
import {
  DEFAULT_RADAR_TIMEOUT_MS,
  RADAR_SKIPPED_SOURCES,
  RADAR_SOURCES,
  type RadarCandidate,
  type RadarSkippedSource,
  type RadarSourceFailure,
} from './sources.ts';

export const DEFAULT_PM_RADAR_INTERVAL_HOURS = 168;
export const MIN_PM_RADAR_INTERVAL_HOURS = 1;
export const MAX_PM_RADAR_INTERVAL_HOURS = 720;
export const RADAR_POST_TAG = 'tech-radar';
const HOUR_MS = 60 * 60 * 1000;

/** PM_RADAR_INTERVAL_HOURS(1~720, 기본 168시간=7일)를 파싱한다. */
export function parsePmRadarIntervalHours(raw: string | undefined): number {
  const parsed = Number.parseInt((raw ?? '').trim(), 10);
  if (!Number.isFinite(parsed)) return DEFAULT_PM_RADAR_INTERVAL_HOURS;
  return Math.min(MAX_PM_RADAR_INTERVAL_HOURS, Math.max(MIN_PM_RADAR_INTERVAL_HOURS, parsed));
}

/** PM_RADAR_ENABLED=false(또는 0/off/no)일 때만 비활성화한다. 기본 활성. */
export function parsePmRadarEnabled(raw: string | undefined): boolean {
  const value = (raw ?? '').trim().toLowerCase();
  if (!value) return true;
  return !['false', '0', 'off', 'no'].includes(value);
}

export type RadarSelectedItem = ScoredRadarCandidate;

export interface RadarRunResult {
  created: boolean;
  postId: string | null;
  postTitle: string | null;
  selectedItems: RadarSelectedItem[];
  skippedSources: RadarSkippedSource[];
  failures: RadarSourceFailure[];
  totalCandidates: number;
  alreadySeenCount: number;
  duplicateCount: number;
  irrelevantCount: number;
  summary: string;
}

export interface RadarServiceDeps {
  fetchImpl?: typeof fetch;
  logger?: Logger;
  now?: () => Date;
  /** 점검 주기(시간). 미지정 시 168시간(7일) */
  intervalHours?: number;
  timeoutMs?: number;
  maxItems?: number;
  minScore?: number;
}

function sanitizeInlineText(value: string, maxLength = 300): string {
  const normalized = value.replace(/\s+/g, ' ').replace(/[[\]]/g, '').trim();
  if (normalized.length <= maxLength) return normalized;
  return `${normalized.slice(0, maxLength - 1).trimEnd()}…`;
}

function escapeMarkdownLinkText(value: string): string {
  return sanitizeInlineText(value, 160).replace(/\(/g, '\\(').replace(/\)/g, '\\)');
}

export interface BuildRadarPostBodyInput {
  date: string;
  generatedAt: string;
  items: RadarSelectedItem[];
  skippedSources: RadarSkippedSource[];
}

/** 기술 소식 레더 게시글 본문(항목별 출처 링크·요약·적용 포인트)을 만든다. */
export function buildRadarPostBody(input: BuildRadarPostBodyInput): string {
  const { date, generatedAt, items, skippedSources } = input;
  const lines: string[] = [
    `## 기술 소식 레이더 — ${date}`,
    '',
    `우리 프로젝트 스택·관심사 키워드 기준으로 모은 기술 소식 상위 ${items.length}건이에요.`,
    '',
    `- 수집 시각: ${generatedAt}`,
    '- 선정 기준: 프로젝트 키워드 관련도 + 출처 인기 지표',
    '- 수집 출처: GitHub Trending · Best of JS · GeekNews · Hacker News',
    '',
  ];

  items.forEach((item, index) => {
    const title = escapeMarkdownLinkText(item.title);
    const sourceLine = item.hotnessLabel
      ? `- 출처: ${item.sourceLabel} · ${item.hotnessLabel}`
      : `- 출처: ${item.sourceLabel}`;
    const keywordLine =
      item.matchedKeywords.length > 0
        ? `- 관련 키워드: ${item.matchedKeywords.map((k) => `\`${k}\``).join(', ')}`
        : null;
    lines.push(`### ${index + 1}. [${title}](${item.url})`);
    lines.push(sourceLine);
    if (item.summary) {
      lines.push(`- 요약: ${sanitizeInlineText(item.summary)}`);
    }
    if (keywordLine) lines.push(keywordLine);
    lines.push(`- 우리 프로젝트 적용 포인트: ${item.applyHint}`);
    lines.push(`- 관련도 점수: ${item.score}`);
    lines.push('');
  });

  if (skippedSources.length > 0) {
    lines.push('---', '', '### 수집 제외 출처');
    for (const skipped of skippedSources) {
      lines.push(`- ${skipped.source}: ${skipped.reason}`);
    }
    lines.push('');
  }

  return lines.join('\n').trimEnd();
}

function isRadarPost(post: BoardPost): boolean {
  if (Array.isArray(post.tags) && post.tags.includes(RADAR_POST_TAG)) return true;
  return post.title.startsWith('기술 소식 레');
}

function extractUrlsFromText(text: string): string[] {
  const matches = text.match(/https?:\/\/[^\s)\]>'"]+/g) ?? [];
  return matches.map((raw) => {
    const cleaned = raw.replace(/[.,;:!?]+$/, '');
    return normalizeRadarUrl(cleaned);
  });
}

function parseTime(value: string | null | undefined): number {
  if (!value) return 0;
  const time = new Date(value).getTime();
  return Number.isFinite(time) ? time : 0;
}

export class RadarService {
  private readonly fetchImpl: typeof fetch | undefined;
  private readonly logger: Logger;
  private readonly nowFn: () => Date;
  private readonly intervalMs: number;
  private readonly timeoutMs: number;
  private readonly maxItems: number;
  private readonly minScore: number | undefined;
  /** ab_radar_items 테이블 미적용 환경에서도 동작하도록 프로세스 메모리에 최근 본 URL을 유지한다. */
  private readonly memorySeenUrls = new Set<string>();
  private lastCheckedAt: number | null = null;

  constructor(
    private readonly store: IBoardStore,
    deps: RadarServiceDeps = {}
  ) {
    this.fetchImpl = deps.fetchImpl;
    this.logger = deps.logger ?? createLogger('pm-radar');
    this.nowFn = deps.now ?? (() => new Date());
    const hours = Math.min(
      MAX_PM_RADAR_INTERVAL_HOURS,
      Math.max(MIN_PM_RADAR_INTERVAL_HOURS, deps.intervalHours ?? DEFAULT_PM_RADAR_INTERVAL_HOURS)
    );
    this.intervalMs = hours * HOUR_MS;
    this.timeoutMs = deps.timeoutMs ?? DEFAULT_RADAR_TIMEOUT_MS;
    this.maxItems = deps.maxItems ?? DEFAULT_RADAR_MAX_ITEMS;
    this.minScore = deps.minScore;
  }

  /** 마지막 점검(메모리·ab_radar_items·기존 레더 게시글) 이후 주기가 지났는지 확인한다. */
  async isDue(): Promise<boolean> {
    const now = this.nowFn().getTime();
    if (this.lastCheckedAt !== null && now - this.lastCheckedAt < this.intervalMs) {
      return false;
    }
    const latestHistoryAt = await this.findLatestHistoryAt();
    if (latestHistoryAt !== null && now - latestHistoryAt < this.intervalMs) {
      return false;
    }
    return true;
  }

  /** 저장된 이력 테이블과 기존 tech-radar 게시글에서 가장 최근 점검 시각을 찾는다. */
  private async findLatestHistoryAt(): Promise<number | null> {
    let latest = 0;

    if (typeof this.store.listRadarItems === 'function') {
      try {
        const items = await this.store.listRadarItems(200);
        for (const item of items) {
          latest = Math.max(latest, parseTime(item.first_seen_at));
        }
      } catch (error) {
        this.logger.warn('기술 소식 레더 이력 테이블 조회 실패 — 게시글 기반 폴백 사용', {
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }

    try {
      const posts = await this.store.listPosts({ postType: 'report', limit: 100 });
      for (const post of posts) {
        if (!isRadarPost(post)) continue;
        latest = Math.max(latest, parseTime(post.created_at), parseTime(post.updated_at));
      }
    } catch (error) {
      this.logger.warn('기술 소식 레더 기존 게시글 조회 실패 — 메모리 기준으로만 판단', {
        error: error instanceof Error ? error.message : String(error),
      });
    }

    return latest > 0 ? latest : null;
  }

  /** 이미 다룬 URL 집합: 메모리 + ab_radar_items 이력 + 기존 레더 게시글 본문의 링크. */
  private async loadSeenUrls(): Promise<Set<string>> {
    const seen = new Set(this.memorySeenUrls);

    if (typeof this.store.listRadarItems === 'function') {
      try {
        const items = await this.store.listRadarItems(500);
        for (const item of items) {
          const normalized = normalizeRadarUrl(item.url);
          if (normalized) {
            seen.add(normalized);
            this.memorySeenUrls.add(normalized);
          }
        }
      } catch (error) {
        this.logger.warn('기술 소식 레더 이력 테이블 조회 실패 — 메모리·게시글 폴백 사용', {
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }

    try {
      const posts = await this.store.listPosts({ postType: 'report', limit: 100 });
      for (const post of posts) {
        if (!isRadarPost(post)) continue;
        for (const url of extractUrlsFromText(post.body_md)) {
          if (url) seen.add(url);
        }
      }
    } catch (error) {
      this.logger.warn('기술 소식 레더 기존 게시글 조회 실패 — 메모리 폴백 사용', {
        error: error instanceof Error ? error.message : String(error),
      });
    }

    return seen;
  }

  /** 출처 수집 → 선정 → 게시글 생성 → 이력 저장까지 1회 실행한다. */
  async run(): Promise<RadarRunResult> {
    const startedAt = this.nowFn();
    const fetchImpl = this.fetchImpl ?? globalThis.fetch;
    const ctx = { fetchImpl, timeoutMs: this.timeoutMs };

    const sourceResults = await Promise.all(
      RADAR_SOURCES.map(async (source) => {
        try {
          const items = await source.collect(ctx);
          return { items, failure: null as RadarSourceFailure | null };
        } catch (error) {
          const reason = error instanceof Error ? error.message : String(error);
          this.logger.warn('기술 소식 레더 출처 수집 실패', { source: source.id, reason });
          return {
            items: [] as RadarCandidate[],
            failure: { source: source.id, reason } as RadarSourceFailure,
          };
        }
      })
    );

    const failures: RadarSourceFailure[] = [];
    const candidates: RadarCandidate[] = [];
    for (const result of sourceResults) {
      if (result.failure) failures.push(result.failure);
      candidates.push(...result.items);
    }

    const seenUrls = await this.loadSeenUrls();
    const selection = selectRadarItems(candidates, {
      seenUrls,
      limit: this.maxItems,
      minScore: this.minScore,
    });
    const skippedSources = RADAR_SKIPPED_SOURCES.map((item) => ({ ...item }));

    if (selection.selected.length === 0) {
      this.lastCheckedAt = this.nowFn().getTime();
      const summary =
        failures.length >= RADAR_SOURCES.length
          ? '모든 출처 수집에 실패해 이번 주기는 게시글을 만들지 않았어요.'
          : `신규 관련 항목이 없어 게시글을 만들지 않았어요 (후보 ${candidates.length}건, 이미 다룬 항목 ${selection.alreadySeenCount}건, 관련도 미달 ${selection.irrelevantCount}건).`;
      this.logger.info('기술 소식 레더 점검 완료 — 게시글 미생성', {
        candidates: candidates.length,
        failures: failures.length,
      });
      return {
        created: false,
        postId: null,
        postTitle: null,
        selectedItems: [],
        skippedSources,
        failures,
        totalCandidates: candidates.length,
        alreadySeenCount: selection.alreadySeenCount,
        duplicateCount: selection.duplicateCount,
        irrelevantCount: selection.irrelevantCount,
        summary,
      };
    }

    const date = startedAt.toISOString().slice(0, 10);
    const generatedAt = startedAt.toISOString();
    const title = `기술 소식 레이더 — ${date}`;
    const body = buildRadarPostBody({
      date,
      generatedAt,
      items: selection.selected,
      skippedSources,
    });

    let workspaceId: string | null = null;
    try {
      const workspace = await this.store.getDefaultWorkspace();
      workspaceId = workspace?.id ?? null;
    } catch {
      workspaceId = null;
    }

    let pmAgentId: string | null = null;
    let pmSlug = 'pm-radar';
    try {
      const pm = await this.store.getAgentBySlug('pm-chief');
      if (pm) {
        pmAgentId = pm.id;
        pmSlug = pm.slug;
      }
    } catch {
      // pm-chief 조회 실패는 게시글 생성에 영향을 주지 않는다.
    }

    const post = await this.store.createPost({
      workspace_id: workspaceId,
      title,
      body_md: body,
      post_type: 'report',
      status: 'done',
      priority: 'low',
      author_type: 'system',
      author_name: pmSlug,
      author_agent_id: pmAgentId,
      tags: [RADAR_POST_TAG],
      auto_dispatch_pm: false,
    });

    for (const item of selection.selected) {
      if (item.normalizedUrl) this.memorySeenUrls.add(item.normalizedUrl);
    }

    const records: UpsertRadarItemInput[] = selection.selected.map((item) => ({
      source: item.source,
      title: item.title,
      url: item.url,
      summary: item.summary,
      score: item.score,
      tags: [RADAR_POST_TAG, ...item.matchedKeywords],
      posted_post_id: post.id,
    }));
    if (typeof this.store.upsertRadarItems === 'function') {
      try {
        await this.store.upsertRadarItems(records);
      } catch (error) {
        this.logger.warn('기술 소식 레더 이력 저장 실패 — 메모리·기존 게시글 폴백 유지', {
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }

    this.lastCheckedAt = this.nowFn().getTime();
    const summary = `기술 소식 ${selection.selected.length}건을 선정해 게시글을 만들었어요 (후보 ${candidates.length}건, 실패 출처 ${failures.length}개).`;
    this.logger.info('기술 소식 레더 게시글 생성 완료', {
      postId: post.id,
      selected: selection.selected.length,
      failures: failures.length,
    });
    return {
      created: true,
      postId: post.id,
      postTitle: post.title,
      selectedItems: selection.selected,
      skippedSources,
      failures,
      totalCandidates: candidates.length,
      alreadySeenCount: selection.alreadySeenCount,
      duplicateCount: selection.duplicateCount,
      irrelevantCount: selection.irrelevantCount,
      summary,
    };
  }
}
