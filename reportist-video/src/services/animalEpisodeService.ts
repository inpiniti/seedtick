// animalEpisodeService.ts — 사전 생성 동물 에피소드 풀 조회·시청 기록·폴백
//
// 브라우저에서 LLM(/v1/chat/completions), 트렌드(/v1/trends),
// 브리핑(/v1/discussions/prepare)을 호출하지 않는다. Supabase SELECT는
// 로케일별 최초 1회만 발생하고 이후 30분간 메모리 캐시를 사용한다.

import {
  ANIMAL_SPECIES,
  type AnimalSpecies,
} from '../components/studio-v2/penguin-stage/species.ts';
import { getSeedEpisodes } from '../data/animalSeedEpisodes.ts';
import type { Locale } from '../i18n/types.ts';
import { supabase } from './supabaseClient.ts';

/** 한 발언. */
export interface DiscussionEntry {
  speaker: AnimalSpecies;
  text: string;
}

/** 조사 자료의 출처 있는 사실 하나. */
export interface DiscussionFact {
  claim: string;
  source: string;
  url?: string;
}

/** 기존 DiscussionBriefing 과 100% 호환. */
export interface DiscussionBriefing {
  background: string;
  facts: DiscussionFact[];
  questions: string[];
  limitation?: string;
}

/** 재생 가능한 완성 에피소드 한 편. */
export interface AnimalEpisode {
  id: string;
  locale: Locale;
  keyword: string;
  topic: string;
  context: string;
  briefing: DiscussionBriefing;
  lines: DiscussionEntry[];
  summaryLine?: string;
  createdAt: string;
}

const EPISODE_POOL_TTL_MS = 30 * 60 * 1000;
const MAX_SEEN_IDS = 80;

function seenStorageKey(locale: Locale): string {
  return `penguincut_seen_episode_ids_v2_${locale}`;
}

const poolCacheByLocale = new Map<Locale, { pool: AnimalEpisode[]; fetchedAt: number }>();
const poolInFlightByLocale = new Map<Locale, Promise<AnimalEpisode[]>>();

type RawRow = {
  id?: unknown;
  locale?: unknown;
  keyword?: unknown;
  topic?: unknown;
  context?: unknown;
  briefing?: unknown;
  lines?: unknown;
  summary_line?: unknown;
  created_at?: unknown;
};

function asText(value: unknown, max = 240): string {
  return typeof value === 'string' ? value.slice(0, max) : '';
}

/** 손상된 row는 조용히 제외하고 유효 라인 4개 이상인 에피소드만 남긴다. */
function normalizeRow(row: RawRow, locale: Locale): AnimalEpisode | null {
  const id = asText(row.id, 80);
  const topic = asText(row.topic, 240);
  if (!id || topic.length < 4) return null;

  const rawLines = Array.isArray(row.lines) ? row.lines : [];
  const lines: DiscussionEntry[] = [];
  for (const item of rawLines) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as { speaker?: unknown; text?: unknown };
    if (!ANIMAL_SPECIES.includes(rec.speaker as AnimalSpecies)) continue;
    const text = asText(rec.text, 180);
    if (text.length < 4) continue;
    lines.push({ speaker: rec.speaker as AnimalSpecies, text });
  }
  if (lines.length < 4) return null;

  const rawBriefing =
    row.briefing && typeof row.briefing === 'object' ? (row.briefing as Record<string, unknown>) : {};
  const rawFacts = Array.isArray(rawBriefing.facts) ? rawBriefing.facts : [];
  const facts: DiscussionFact[] = [];
  for (const fact of rawFacts) {
    if (!fact || typeof fact !== 'object') continue;
    const rec = fact as { claim?: unknown; source?: unknown; url?: unknown };
    const claim = asText(rec.claim, 180);
    if (!claim) continue;
    facts.push({
      claim,
      source: asText(rec.source, 48) || 'Google News',
      ...(typeof rec.url === 'string' ? { url: rec.url.slice(0, 300) } : {}),
    });
  }
  const rawQuestions = Array.isArray(rawBriefing.questions) ? rawBriefing.questions : [];
  const questions = rawQuestions.filter((q): q is string => typeof q === 'string').slice(0, 3);

  return {
    id,
    locale,
    keyword: asText(row.keyword, 24),
    topic,
    context: asText(row.context, 120),
    briefing: {
      background: asText(rawBriefing.background, 320) || `${topic} — ${asText(row.keyword, 24)}`,
      facts,
      questions,
      ...(typeof rawBriefing.limitation === 'string'
        ? { limitation: rawBriefing.limitation.slice(0, 160) }
        : {}),
    },
    lines,
    ...(typeof row.summary_line === 'string' ? { summaryLine: row.summary_line.slice(0, 140) } : {}),
    createdAt: asText(row.created_at, 40) || new Date().toISOString(),
  };
}

async function queryPool(locale: Locale, liveOnly: boolean): Promise<AnimalEpisode[]> {
  if (!supabase) return [];
  let query = supabase
    .from('animal_episodes')
    .select('id, keyword, topic, context, briefing, lines, summary_line, created_at')
    .eq('locale', locale)
    .order('created_at', { ascending: false });
  if (liveOnly) query = query.gt('expires_at', new Date().toISOString());
  const { data, error } = await query.limit(liveOnly ? 30 : 20);
  if (error || !Array.isArray(data)) return [];
  return data
    .map((row) => normalizeRow(row as RawRow, locale))
    .filter((episode): episode is AnimalEpisode => episode !== null);
}

/**
 * 해당 로케일의 최신 에피소드 풀을 1회만 조회한다.
 * 만료 행이 없으면 아카이브라도 재생하고, 실패/빈 결과면 해당 언어의 내장 시드로 폴백한다.
 */
export async function fetchEpisodePool(locale: Locale): Promise<AnimalEpisode[]> {
  const cached = poolCacheByLocale.get(locale);
  const now = performance.now();
  if (cached && now - cached.fetchedAt < EPISODE_POOL_TTL_MS) return cached.pool;

  const pending = poolInFlightByLocale.get(locale);
  if (pending) return pending;

  const task = (async () => {
    let pool: AnimalEpisode[] = [];
    try {
      pool = await queryPool(locale, true);
      if (pool.length === 0) pool = await queryPool(locale, false);
    } catch {
      pool = [];
    }
    if (pool.length === 0) pool = getSeedEpisodes(locale);
    poolCacheByLocale.set(locale, { pool, fetchedAt: performance.now() });
    return pool;
  })().finally(() => {
    poolInFlightByLocale.delete(locale);
  });

  poolInFlightByLocale.set(locale, task);
  return task;
}

function readSeen(locale: Locale): string[] {
  try {
    const raw = localStorage.getItem(seenStorageKey(locale));
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string') : [];
  } catch {
    return [];
  }
}

/** 선택 즉시 로케일별 시청 기록에 남긴다. 최대 80개만 유지한다. */
export function markEpisodeSeen(id: string, locale: Locale): void {
  if (!id) return;
  try {
    const seen = readSeen(locale).filter((value) => value !== id);
    seen.push(id);
    while (seen.length > MAX_SEEN_IDS) seen.shift();
    localStorage.setItem(seenStorageKey(locale), JSON.stringify(seen));
  } catch {
    // 저장 실패는 재생에 영향을 주지 않는다.
  }
}

function randomFrom(items: AnimalEpisode[]): AnimalEpisode | null {
  if (items.length === 0) return null;
  return items[Math.floor(Math.random() * items.length)] ?? items[0] ?? null;
}

/**
 * 미시청 최신편 중 하나를 고른다. 전부 봤다면 현재 편만 제외하고 기록을 되돌려 재순환한다.
 */
export function pickNextEpisode(
  pool: AnimalEpisode[],
  locale: Locale,
  lastEpisodeId?: string | null
): AnimalEpisode | null {
  if (pool.length === 0) return null;
  const seen = new Set(readSeen(locale));
  const unseen = pool.filter((episode) => !seen.has(episode.id));
  let picked: AnimalEpisode | null;

  if (unseen.length > 0) {
    picked = randomFrom(unseen.slice(0, 5));
  } else {
    try {
      localStorage.setItem(
        seenStorageKey(locale),
        JSON.stringify(lastEpisodeId ? [lastEpisodeId] : [])
      );
    } catch {
      // 무시
    }
    const recycled = pool.filter((episode) => episode.id !== lastEpisodeId);
    picked = randomFrom(recycled.slice(0, 5)) ?? randomFrom(pool.slice(0, 5));
  }

  if (picked) markEpisodeSeen(picked.id, locale);
  return picked;
}
