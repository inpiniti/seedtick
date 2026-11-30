// DiscussionPrepService.ts - 토론 주제에 대한 공통 배경 자료 조사·캐시 서비스
//
// 게이트웨이에서만 뉴스 검색을 수행해 검색 키·출처를 브라우저에 노출하지 않는다.
// 모든 동물이 같은 자료를 공유하도록 주제별로 30분 캐시한다.

import {
  filterSafeCandidates,
  isSafeTopicText,
  parseRssCandidates,
} from '../trends/TrendsService.ts';

export interface DiscussionFact {
  claim: string;
  source: string;
  url?: string;
}

export interface DiscussionBriefing {
  background: string;
  facts: DiscussionFact[];
  questions: string[];
  /** 출처가 헤드라인 수준이거나 확인이 부족할 때 표시한다. */
  limitation?: string;
}

export interface DiscussionPrepPayload {
  topic: string;
  briefing: DiscussionBriefing;
  source: 'rss+llm' | 'rss' | 'fallback';
  preparedAt: string;
}

interface CacheEntry {
  payload: DiscussionPrepPayload;
  fetchedAt: number;
}

const CACHE_TTL_MS = 30 * 60 * 1000;
const SEARCH_TIMEOUT_MS = 5000;
const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36';

const QUERY_STOP_WORDS = new Set([
  '요즘',
  '진짜',
  '정말',
  '혹시',
  '다들',
  '너희',
  '우리',
  '이거',
  '그거',
  '저거',
  '어때',
  '어때요',
  '할까',
  '할래',
  '될까',
  '있어',
  '있을까',
  '많대',
  '인기래',
  '화제래',
  '어떻게',
  '생각해',
  '생각하나요',
  '뭐가',
  '무엇이',
  '좋을까',
  '가능해',
  '얘기',
  '이야기',
  '사람들이',
  '아니면',
  '관련',
]);

export function buildNewsSearchQuery(topic: string, context?: string, keyword?: string): string {
  const tokenize = (text: string): string[] =>
    text
      .replace(/[[\]()'"“”‘’…·,:!?~./]/g, ' ')
      .trim()
      .split(/\s+/)
      .filter((token) => token.length >= 2 && !QUERY_STOP_WORDS.has(token));

  const picked: string[] = [];
  const seen = new Set<string>();
  const addTokens = (tokens: string[], limit: number): void => {
    for (const token of tokens) {
      const norm = token.toLowerCase();
      if (seen.has(norm)) continue;
      seen.add(norm);
      picked.push(token);
      if (picked.length >= limit) break;
    }
  };

  if (keyword?.trim()) addTokens(tokenize(keyword), 3);
  if (context?.trim()) addTokens(tokenize(context), 5);
  if (picked.length < 4) addTokens(tokenize(topic.split(/[.?!]\s/)[0] ?? topic), 5);

  const built = picked.join(' ').trim();
  return (built || topic.replace(/[?~…!]/g, ' ').trim()).slice(0, 60);
}

function normalizeTopic(topic: string): string {
  return topic.toLowerCase().replace(/\s+/g, '').slice(0, 240);
}

export class DiscussionPrepService {
  private cache = new Map<string, CacheEntry>();
  private inFlight = new Map<string, Promise<DiscussionPrepPayload>>();

  async prepare(topic: string, context?: string, keyword?: string): Promise<DiscussionPrepPayload> {
    const key = normalizeTopic(topic);
    const hit = this.cache.get(key);
    if (hit && Date.now() - hit.fetchedAt < CACHE_TTL_MS) return hit.payload;

    const pending = this.inFlight.get(key);
    if (pending) return pending;

    const task = this.refresh(topic, context, keyword)
      .then((payload) => {
        this.cache.set(key, { payload, fetchedAt: Date.now() });
        return payload;
      })
      .finally(() => {
        this.inFlight.delete(key);
      });
    this.inFlight.set(key, task);
    return task;
  }

  private async fetchSearchCandidates(
    rawQuery: string
  ): Promise<ReturnType<typeof filterSafeCandidates>> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), SEARCH_TIMEOUT_MS);
    try {
      const query = encodeURIComponent(rawQuery.trim().slice(0, 60));
      if (!query) return [];
      const url = `https://news.google.com/rss/search?q=${query}&hl=ko&gl=KR&ceid=KR:ko`;
      const response = await fetch(url, {
        headers: { 'User-Agent': UA, Accept: 'application/rss+xml, application/xml, text/xml' },
        signal: controller.signal,
      });
      if (!response.ok) return [];
      const xml = await response.text();
      return filterSafeCandidates(parseRssCandidates(xml, 'google-news')).slice(0, 5);
    } catch {
      return [];
    } finally {
      clearTimeout(timer);
    }
  }

  /** 주제/키워드로 뉴스 검색을 수행해 출처 후보를 모은다. 실패하면 빈 배열. */
  private async searchNews(
    topic: string,
    context?: string,
    keyword?: string
  ): Promise<ReturnType<typeof filterSafeCandidates>> {
    const primaryQuery = buildNewsSearchQuery(topic, context, keyword);
    const results = await this.fetchSearchCandidates(primaryQuery);
    if (results.length > 0) return results;

    const fallbackKeyword = keyword?.trim();
    if (fallbackKeyword && fallbackKeyword !== primaryQuery) {
      return this.fetchSearchCandidates(fallbackKeyword);
    }
    return [];
  }

  /** 검색 결과만으로 만드는 안전한 최소 자료. (LLM 호출 0회) */
  private deterministic(
    topic: string,
    context: string | undefined,
    sources: ReturnType<typeof filterSafeCandidates>
  ): DiscussionBriefing {
    const facts: DiscussionFact[] = sources.slice(0, 4).map((item) => ({
      claim: item.headline.slice(0, 120),
      source: 'Google News 검색',
      url: item.url,
    }));
    return {
      background: context
        ? `${context}. 아래 보도에서 확인되는 내용을 바탕으로 이야기해보자.`
        : `'${topic}'에 대해 아래 보도들이 확인된다.`,
      facts,
      questions: [`${topic}에서 제일 중요한 쟁점은 뭐일까?`, '이 내용을 어떻게 받아들이면 좋을까?'],
      limitation:
        facts.length === 0
          ? '검색 결과가 없어 확인된 근거가 없어요.'
          : '헤드라인 수준의 정보라 본문 확인이 필요해요.',
    };
  }

  private async refresh(
    topic: string,
    context?: string,
    keyword?: string
  ): Promise<DiscussionPrepPayload> {
    const sources = isSafeTopicText(topic) ? await this.searchNews(topic, context, keyword) : [];
    const briefing = this.deterministic(topic, context, sources);
    return {
      topic,
      briefing,
      source: sources.length > 0 || context ? 'rss' : 'fallback',
      preparedAt: new Date().toISOString(),
    };
  }
}

export const discussionPrepService = new DiscussionPrepService();
