// scoring.ts - 기술 소식 후보 관련도 스코어링, URL 정규화·중복 제거, 적용 포인트 문구 생성

import type { RadarCandidate, RadarSourceId } from './sources.ts';

/** 우리 프로젝트 스택·관심사 키워드 (소문자 비교) */
export const RADAR_KEYWORDS: string[] = [
  'typescript',
  'javascript',
  'react',
  'react-native',
  'next',
  'vite',
  'tailwind',
  'bun',
  'elysia',
  'node',
  'supabase',
  'postgres',
  'sql',
  'expo',
  'python',
  'llm',
  'ai',
  'agent',
  'mcp',
  'skill',
  'rust',
  'tauri',
  'claude',
  'opencode',
  '에이전트',
  '스킬',
  '프롬프트',
];

const SOURCE_BONUS: Record<RadarSourceId, number> = {
  'github-trending': 2,
  bestofjs: 2,
  geeknews: 1,
  hackernews: 1,
};

const KEYWORD_WEIGHT = 3;
const MAX_POPULARITY_BONUS = 10;
export const DEFAULT_RADAR_MAX_ITEMS = 6;
export const DEFAULT_RADAR_MIN_SCORE = KEYWORD_WEIGHT;

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function matchesKeyword(text: string, keyword: string): boolean {
  if (!text || !keyword) return false;
  if (/^[a-z0-9+#.-]+$/i.test(keyword)) {
    const escaped = escapeRegExp(keyword.toLowerCase());
    // 짧은 키워드(ai, sql 등)는 단어 경계를 양쪽에 요구해 오탐을 줄인다.
    const pattern =
      keyword.length <= 3
        ? new RegExp(`(^|[^a-z0-9])${escaped}([^a-z0-9]|$)`, 'i')
        : new RegExp(`(^|[^a-z0-9])${escaped}`, 'i');
    return pattern.test(text);
  }
  return text.toLowerCase().includes(keyword.toLowerCase());
}

/** 후보 항목의 제목·요약·태그·URL에서 키워드 일치를 찾는다. */
export function matchRadarKeywords(candidate: RadarCandidate): string[] {
  const haystack = [candidate.title, candidate.summary, candidate.url, candidate.tags.join(' ')]
    .filter(Boolean)
    .join(' ');
  return RADAR_KEYWORDS.filter((keyword) => matchesKeyword(haystack, keyword));
}

function popularityBonus(candidate: RadarCandidate): number {
  const hotness = candidate.hotness ?? 0;
  if (!Number.isFinite(hotness) || hotness <= 0) return 0;
  if (candidate.source === 'hackernews') {
    return Math.min(MAX_POPULARITY_BONUS, Math.max(1, Math.round(hotness / 20)));
  }
  return Math.min(MAX_POPULARITY_BONUS, Math.ceil(Math.log2(hotness + 1)));
}

export interface ScoredRadarCandidate extends RadarCandidate {
  normalizedUrl: string;
  score: number;
  matchedKeywords: string[];
  applyHint: string;
}

/** 후보 1건의 관련도 점수(키워드 일치 + 출처 가중 + 인기 지표)를 계산한다. */
export function scoreRadarCandidate(candidate: RadarCandidate): ScoredRadarCandidate {
  const matchedKeywords = matchRadarKeywords(candidate);
  const score =
    matchedKeywords.length * KEYWORD_WEIGHT +
    SOURCE_BONUS[candidate.source] +
    popularityBonus(candidate);
  return {
    ...candidate,
    normalizedUrl: normalizeRadarUrl(candidate.url),
    score,
    matchedKeywords,
    applyHint: buildApplyHint(matchedKeywords),
  };
}

interface ApplyHintRule {
  keywords: string[];
  hint: string;
}

const APPLY_HINT_RULES: ApplyHintRule[] = [
  {
    keywords: ['react', 'react-native', 'next', 'vite', 'tailwind'],
    hint: 'React 19·Next.js·Vite 웹 UI(agent-board web, reportist-admin 등)의 구조와 성능 개선에 적용해 볼 수 있어요.',
  },
  {
    keywords: ['bun', 'elysia', 'node'],
    hint: 'Bun·Elysia 기반 백엔드 서비스의 런타임·도구 체인 개선을 검토해 볼 수 있어요.',
  },
  {
    keywords: ['supabase', 'postgres', 'sql'],
    hint: 'Supabase·Postgres 스키마와 쿼리 설계, RLS 안전성 점검에 참고할 수 있어요.',
  },
  {
    keywords: ['typescript', 'javascript'],
    hint: 'TypeScript/JS 서비스 전반의 타입 안정성과 빌드·린트 체인 개선에 참고할 수 있어요.',
  },
  {
    keywords: [
      'ai',
      'llm',
      'agent',
      'mcp',
      'skill',
      'claude',
      'opencode',
      '에이전트',
      '스킬',
      '프롬프트',
    ],
    hint: 'AI 에이전트·MCP·스킬 기반 자동화(agent-board, reportist-ai-gateway)에 접목해 볼 수 있어요.',
  },
  {
    keywords: ['expo', 'react-native'],
    hint: 'Expo/React Native 모바일 앱의 성능·구조 개선에 참고할 수 있어요.',
  },
  {
    keywords: ['python'],
    hint: 'Python 분석 엔진(api-gateway engine)과 데이터 파이프라인 개선에 적용해 볼 수 있어요.',
  },
  {
    keywords: ['rust', 'tauri'],
    hint: 'Rust·Tauri 데스크톱 앱(kids-music-studio) 유지보수에 참고할 수 있어요.',
  },
];

/**일치 키워드에 맞춰 "우리 프로젝트 적용 포인트" 문장을 생성한다. */
export function buildApplyHint(matchedKeywords: string[]): string {
  const matched = new Set(matchedKeywords);
  const lines: string[] = [];
  for (const rule of APPLY_HINT_RULES) {
    if (rule.keywords.some((keyword) => matched.has(keyword))) {
      lines.push(rule.hint);
    }
    if (lines.length >= 2) break;
  }
  if (lines.length === 0) {
    return '직접 일치하는 스택 키워드는 적지만 최신 트렌드 파악용으로 살펴볼 만해요.';
  }
  return lines.join(' ');
}

/** 추적 파라미터·해시·슬래시·대소문자 차이를 정리해 중복 판정용 URL로 만든다. */
export function normalizeRadarUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  try {
    const url = new URL(trimmed);
    url.hash = '';
    url.hostname = url.hostname.toLowerCase().replace(/^www\./, '');
    for (const key of [...url.searchParams.keys()]) {
      if (/^(utm_|ref$|source$|fbclid$|gclid$)/i.test(key)) {
        url.searchParams.delete(key);
      }
    }
    url.searchParams.sort();
    let pathname = url.pathname.replace(/\/+$/, '');
    if (url.hostname === 'github.com') {
      pathname = pathname.toLowerCase();
    }
    url.pathname = pathname || '/';
    const query = url.searchParams.toString();
    return `${url.protocol}//${url.hostname}${url.pathname}${query ? `?${query}` : ''}`;
  } catch {
    return trimmed.toLowerCase().replace(/\/+$/, '');
  }
}

export interface SelectRadarItemsOptions {
  seenUrls: Set<string>;
  limit?: number;
  minScore?: number;
}

export interface SelectRadarItemsResult {
  selected: ScoredRadarCandidate[];
  /** 이미 게시한 URL이라 제외된 후보 수 */
  alreadySeenCount: number;
  /** 후보 간 중복 URL 제거 수 */
  duplicateCount: number;
  /** 관련도 기준 미달로 제외된 후보 수 */
  irrelevantCount: number;
}

/** 후보를 중복 제거·스코어링하고 관련도 상위 항목만 선정한다. */
export function selectRadarItems(
  candidates: RadarCandidate[],
  options: SelectRadarItemsOptions
): SelectRadarItemsResult {
  const limit = options.limit ?? DEFAULT_RADAR_MAX_ITEMS;
  const minScore = options.minScore ?? DEFAULT_RADAR_MIN_SCORE;
  const seenUrls = options.seenUrls;
  const byUrl = new Map<string, ScoredRadarCandidate>();
  let alreadySeenCount = 0;
  let duplicateCount = 0;

  for (const candidate of candidates) {
    const scored = scoreRadarCandidate(candidate);
    if (!scored.normalizedUrl) continue;
    if (seenUrls.has(scored.normalizedUrl)) {
      alreadySeenCount += 1;
      continue;
    }
    const existing = byUrl.get(scored.normalizedUrl);
    if (existing) {
      duplicateCount += 1;
      if (scored.score > existing.score) {
        byUrl.set(scored.normalizedUrl, scored);
      }
      continue;
    }
    byUrl.set(scored.normalizedUrl, scored);
  }

  const ranked = [...byUrl.values()]
    .filter((item) => item.matchedKeywords.length > 0 && item.score >= minScore)
    .sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      if (b.matchedKeywords.length !== a.matchedKeywords.length) {
        return b.matchedKeywords.length - a.matchedKeywords.length;
      }
      return a.title.localeCompare(b.title);
    });

  const irrelevantCount = byUrl.size - ranked.length;
  return {
    selected: ranked.slice(0, Math.max(0, limit)),
    alreadySeenCount,
    duplicateCount,
    irrelevantCount,
  };
}
