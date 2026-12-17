export type SummarySource = 'captions' | 'description';

export interface VideoSummary {
  source: SummarySource;
  /** 핵심 요약 (3줄 내외 문단) */
  core: string;
  /** 타임라인별 전개 요약 */
  timeline: string[];
  /** 하이프 인기 요인 분석 */
  hypeFactors: string[];
  keywords: string[];
  summarizedAt?: string | null;
}

export interface HypeEntryView {
  rank: number;
  videoId: string;
  title: string;
  channelName: string | null;
  channelId: string | null;
  viewCountText: string | null;
  publishedTimeText: string | null;
  durationText: string | null;
  badgeLabel: string | null;
  description: string | null;
  summary: VideoSummary | null;
}

export interface HypeBoardView {
  board: 'overall' | 'topic';
  topic: string | null;
  title: string;
  entries: HypeEntryView[];
}

export interface SnapshotView {
  /** YYYY-MM-DD (KST 기준 수집 날짜) */
  date: string;
  capturedAt: string;
  country: string;
  boards: HypeBoardView[];
}

export function watchUrl(videoId: string): string {
  return `https://www.youtube.com/watch?v=${videoId}`;
}

export function thumbnailUrl(videoId: string): string {
  return `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;
}
