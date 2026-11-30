// generate-animal-episodes.mjs — 7개 로케일 사전 생성 동물 토론 에피소드 배치 생성기
//
// GitHub Actions 크론(하루 2회) 또는 로컬에서 실행한다.
//   node reportist-video/scripts/generate-animal-episodes.mjs --locale=all --dry-run
//   node reportist-video/scripts/generate-animal-episodes.mjs --locale=en,ja,zh --count=1 --dry-run
//
// 파이프라인(로케일별 독립): RSS 화제 수집(LLM 0회) → 근거 헤드라인(LLM 0회)
//   → 주제당 LLM 1회(X-Output-Language) → 파싱·검증 → Supabase upsert → 로케일별 정리
//
// 외부 npm 의존성 없이 Node 22+ 내장 fetch만 사용한다.

import { isEpisodeSafe, isSafeText, normalizeTopicKey, parseEpisode } from './episode-parser.mjs';
import { LOCALES, LOCALE_ORDER, SPECIES_NAMES } from './episode-locales.mjs';

const MBTI = [
  'ENFJ', 'INTP', 'ENFP', 'ESFP', 'ISFJ', 'ENTP', 'INFP', 'ISTP',
  'ESTJ', 'ESTP', 'INFJ', 'INTJ', 'ISFP', 'ESFJ', 'ISTJ', 'ESTP',
];

const BLOCKED_URL_PATTERN = /\/(politics|judicial|crime|disaster)\//i;
const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36';

function parseArgs(argv) {
  let localesRaw = String(process.env.TARGET_LOCALES ?? 'all');
  let countOverride = process.env.EPISODE_COUNT ? Number(process.env.EPISODE_COUNT) : null;
  let dryRun = String(process.env.DRY_RUN ?? '').toLowerCase() === 'true';
  for (const arg of argv) {
    if (arg === '--dry-run') dryRun = true;
    else if (arg.startsWith('--locale=')) localesRaw = arg.slice('--locale='.length);
    else if (arg.startsWith('--count=')) countOverride = Number(arg.slice('--count='.length));
  }
  const locales = localesRaw.toLowerCase() === 'all'
    ? [...LOCALE_ORDER]
    : localesRaw.split(',').map((s) => s.trim().toLowerCase()).filter((s) => LOCALES[s]);
  if (countOverride !== null && (!Number.isFinite(countOverride) || countOverride < 1)) countOverride = null;
  return {
    locales: locales.length > 0 ? locales : [...LOCALE_ORDER],
    countOverride: countOverride === null ? null : Math.min(Math.floor(countOverride), 12),
    dryRun,
  };
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchText(url, timeoutMs = 6000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      headers: { 'User-Agent': UA, Accept: 'application/rss+xml, application/xml, text/xml' },
      signal: controller.signal,
    });
    if (!response.ok) return '';
    return await response.text();
  } catch {
    return '';
  } finally {
    clearTimeout(timer);
  }
}

/** 전역 정규식의 lastIndex 상태를 매번 초기화해 안전하게 검사한다. */
function hasTargetScript(text, rules) {
  rules.target.lastIndex = 0;
  return rules.target.test(text);
}

function decodeXmlEntities(raw) {
  return String(raw ?? '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/&#(\d+);/g, (_m, code) => String.fromCharCode(Number(code)))
    .replace(/<[^>]+>/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** RSS <item> → {keyword, headline, url}. 언어별 안전 필터·문자셋 검증 적용. */
function parseRssCandidates(xml, kind, locale) {
  const cfg = LOCALES[locale];
  const out = [];
  for (const match of String(xml ?? '').matchAll(/<item>([\s\S]*?)<\/item>/g)) {
    const block = match[1] ?? '';
    const cleanTitle = cfg.titleCleanup(decodeXmlEntities(block.match(/<title>([\s\S]*?)<\/title>/)?.[1] ?? ''));
    if (!cleanTitle || !hasTargetScript(cleanTitle, cfg.scriptRules)) continue;
    const url = decodeXmlEntities(block.match(/<link>([\s\S]*?)<\/link>/)?.[1] ?? '');
    if (url && BLOCKED_URL_PATTERN.test(url)) continue;
    if (cfg.blockedPattern.test(cleanTitle)) continue;

    if (kind === 'google-trends') {
      const newsTitle = cfg.titleCleanup(
        decodeXmlEntities(block.match(/<ht:news_item_title>([\s\S]*?)<\/ht:news_item_title>/)?.[1] ?? '')
      );
      const newsUrl = decodeXmlEntities(
        block.match(/<ht:news_item_url>([\s\S]*?)<\/ht:news_item_url>/)?.[1] ?? ''
      );
      if (newsUrl && BLOCKED_URL_PATTERN.test(newsUrl)) continue;
      const headline = (newsTitle || cleanTitle).slice(0, 180);
      if (!hasTargetScript(headline, cfg.scriptRules) || cfg.blockedPattern.test(headline)) continue;
      out.push({ keyword: cleanTitle.slice(0, 24), headline, url: newsUrl || url });
    } else {
      out.push({ keyword: cleanTitle.slice(0, 18), headline: cleanTitle.slice(0, 180), url });
    }
  }
  return out;
}

function dedupeCandidates(candidates, limit) {
  const seen = new Set();
  const out = [];
  for (const candidate of candidates) {
    const key = normalizeTopicKey(candidate.keyword);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(candidate);
    if (out.length >= limit) break;
  }
  return out;
}

/** 1단계: 로케일별 최근 72시간 키. */
async function fetchRecentKeys(config, locale) {
  if (!config.supabaseUrl || !config.serviceKey) return { topicKeys: new Set(), keywords: new Set() };
  const since = new Date(Date.now() - 72 * 60 * 60 * 1000).toISOString();
  const url = `${config.supabaseUrl}/rest/v1/animal_episodes?select=topic_key,keyword&locale=eq.${locale}&created_at=gte.${encodeURIComponent(since)}&order=created_at.desc&limit=100`;
  try {
    const response = await fetch(url, {
      headers: { apikey: config.serviceKey, Authorization: `Bearer ${config.serviceKey}` },
    });
    if (!response.ok) return { topicKeys: new Set(), keywords: new Set() };
    const rows = (await response.json()) ?? [];
    return {
      topicKeys: new Set(rows.map((row) => row.topic_key).filter(Boolean)),
      keywords: new Set(rows.map((row) => normalizeTopicKey(row.keyword)).filter(Boolean)),
    };
  } catch {
    return { topicKeys: new Set(), keywords: new Set() };
  }
}

/** 2단계: 로케일별 RSS 후보 수집 + 안전 필터 + 최근 화제 제외. */
async function collectCandidates(locale, recent) {
  const cfg = LOCALES[locale];
  const lists = await Promise.all(
    cfg.feeds.map((feed) => fetchText(feed.url).then((xml) => parseRssCandidates(xml, feed.kind, locale)))
  );
  const merged = [];
  const maxLen = Math.max(0, ...lists.map((list) => list.length));
  for (let i = 0; i < maxLen; i += 1) {
    for (const list of lists) {
      if (list[i]) merged.push(list[i]);
    }
  }
  const safe = dedupeCandidates(merged, 40).filter((candidate) => {
    if (recent.keywords.has(normalizeTopicKey(candidate.keyword))) return false;
    return !recent.topicKeys.has(`${locale}:${normalizeTopicKey(candidate.keyword)}-${utcDate()}`);
  });
  const picked = safe.slice(0, 12);
  return picked.length > 0 ? picked : cfg.fallbackCandidates;
}

/** 3단계: Google News 검색 RSS로 결정론적 facts 구성 (LLM 0회). */
async function collectFacts(candidate, locale) {
  const cfg = LOCALES[locale];
  const xml = await fetchText(cfg.searchUrl(candidate.keyword.trim().slice(0, 40)));
  const items = dedupeCandidates(parseRssCandidates(xml, 'google-news', locale), 4);
  const facts = items.map((item) => ({
    claim: item.headline.slice(0, cfg.scriptRules.maxLen),
    source: cfg.sourceLabel,
    ...(item.url ? { url: item.url.slice(0, 300) } : {}),
  }));
  return facts.length > 0
    ? facts
    : [{ claim: candidate.headline.slice(0, cfg.scriptRules.maxLen), source: cfg.sourceLabel }];
}

/** 4단계 프롬프트: 16종 성향표 + 현지어 말투 규칙. */
function buildPrompt(candidate, facts, locale) {
  const cfg = LOCALES[locale];
  const names = SPECIES_NAMES[locale];
  const table = names
    .map((name, i) => `- ${['penguin','cat','dog','rabbit','bear','fox','panda','koala','squirrel','raccoon','polar-bear','owl','deer','elephant','hedgehog','frog'][i]} (${name}, ${MBTI[i]}): ${cfg.prompt.styleHint}`)
    .join('\n');
  const headlines = facts.map((fact, i) => `${i + 1}. ${fact.claim}`).join('\n');
  const system = [
    `You are the scriptwriter for 16 baby animals in the PenguinCut snowy stage. Write the discussion in ${cfg.prompt.language}.`,
    'Each animal below speaks according to its personality:',
    table,
    '',
    'Absolute rules:',
    '- Use only the verified headlines below as evidence. Never invent dates, numbers or people.',
    '- Express uncertain parts as guesses or questions. Never present them as facts.',
    `- ${cfg.prompt.banter}`,
    '- Output ONLY the exact format lines below. No other text.',
    `- Flow: ${cfg.prompt.structure}`,
    '- Write 16 to 20 LINE rows. Use at least 10 of the 16 animals. Never repeat the same speaker twice in a row.',
    `- ${cfg.prompt.lineRule}`,
    '',
    'Output format (keep the labels exactly as written):',
    'TOPIC|<background sentence + a natural question to friends, end with a question mark>',
    'CONTEXT|<one line about the cause, number or what to watch>',
    'BG|<two sentences of background>',
    'Q|<discussion question 1>',
    'Q|<discussion question 2>',
    'LINE|<animal ID>|<one line of dialogue>',
    'SUMMARY|<one final line wrapping up the discussion>',
  ].join('\n');
  const user = [
    `Topic keyword: ${candidate.keyword}`,
    `Main headline: ${candidate.headline}`,
    `Context: ${candidate.context ?? ''}`,
    'Verified reports:',
    headlines,
    '',
    `Write one complete episode in ${cfg.prompt.language} using the format above.`,
  ].join('\n');
  return { system, user };
}

/** 4단계: 주제당 LLM 1회. 실패하면 null. */
async function generateWithLlm(config, locale, candidate, facts) {
  if (!config.gatewayBaseUrl || !config.gatewaySecret) return null;
  const { system, user } = buildPrompt(candidate, facts, locale);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 70_000);
  try {
    const response = await fetch(`${config.gatewayBaseUrl}/v1/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${config.gatewaySecret}`,
        'X-Text-Only-Models': '1',
        'X-Output-Language': locale,
      },
      body: JSON.stringify({
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: user },
        ],
        temperature: 0.85,
        max_tokens: 2800,
        reasoning_effort: 'none',
        stream: false,
      }),
      signal: controller.signal,
    });
    if (!response.ok) return null;
    const result = await response.json();
    const content = result.choices?.[0]?.message?.content;
    if (typeof content !== 'string') return null;
    return { content, model: typeof result.model === 'string' ? result.model : null };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** 게이트웨이 미설정 시 현지어 결정론적 에피소드 (dry-run 검증용). */
function deterministicEpisode(candidate, facts, locale) {
  const cfg = LOCALES[locale];
  const keyword = String(candidate.keyword ?? '').slice(0, 16);
  const maxLen = cfg.scriptRules.maxLen;
  const species = ['penguin','cat','dog','rabbit','bear','fox','panda','koala','squirrel','raccoon','polar-bear','owl','deer','elephant','hedgehog','frog'];
  const lines = cfg.templates.map((template, i) => ({
    speaker: species[i % species.length],
    text: template(keyword).replace(/\s+/g, ' ').trim().slice(0, maxLen),
  })).filter((entry, i, arr) => {
    if (i > 0 && arr[i - 1] && entry.speaker === arr[i - 1].speaker) return false;
    return isSafeText(entry.text, locale);
  });
  return {
    locale,
    keyword,
    topic: cfg.fallbackTopic(keyword, candidate.headline).slice(0, 240),
    context: String(candidate.context ?? '').slice(0, 120),
    briefing: {
      background: cfg.fallbackBackground(candidate.context || candidate.headline, keyword).slice(0, 320),
      facts,
      questions: [`${keyword}?`],
      limitation: cfg.limitationText,
    },
    lines,
    summaryLine: cfg.fallbackSummary(keyword).slice(0, locale === 'en' || ['es','fr','de'].includes(locale) ? 140 : 90),
    modelUsed: 'deterministic-local',
  };
}

function utcDate() {
  return new Date().toISOString().slice(0, 10);
}

function episodeRow(episode) {
  const normalized = normalizeTopicKey(episode.keyword);
  return {
    topic_key: `${episode.locale}:${normalized}-${utcDate()}`,
    slot_key: `${utcDate()}-${new Date().toISOString().slice(11, 13)}`,
    locale: episode.locale,
    keyword: episode.keyword,
    topic: episode.topic,
    context: episode.context,
    briefing: episode.briefing,
    lines: episode.lines,
    summary_line: episode.summaryLine,
    model_used: episode.modelUsed ?? null,
    source: episode.modelUsed === 'deterministic-local' ? 'rss+offline' : 'rss+llm',
    expires_at: new Date(Date.now() + 72 * 60 * 60 * 1000).toISOString(),
  };
}

async function upsertEpisode(config, row) {
  const url = `${config.supabaseUrl}/rest/v1/animal_episodes?on_conflict=topic_key`;
  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      apikey: config.serviceKey,
      Authorization: `Bearer ${config.serviceKey}`,
      Prefer: 'resolution=merge-duplicates,return=minimal',
    },
    body: JSON.stringify(row),
  });
  if (!response.ok) {
    throw new Error(`upsert 실패 (${response.status}): ${(await response.text()).slice(0, 200)}`);
  }
}

/** 만료 전체 삭제 + 로케일별 최신 40편 초과분 삭제. */
async function prune(config, locale) {
  const headers = {
    apikey: config.serviceKey,
    Authorization: `Bearer ${config.serviceKey}`,
    Prefer: 'return=minimal',
  };
  const now = new Date().toISOString();
  await fetch(`${config.supabaseUrl}/rest/v1/animal_episodes?expires_at=lt.${encodeURIComponent(now)}`, {
    method: 'DELETE',
    headers,
  });
  const listResponse = await fetch(
    `${config.supabaseUrl}/rest/v1/animal_episodes?select=id&locale=eq.${locale}&order=created_at.desc&limit=200`,
    { headers }
  );
  if (!listResponse.ok) return;
  const rows = (await listResponse.json()) ?? [];
  const stale = rows.slice(40).map((row) => row.id).filter(Boolean);
  if (stale.length === 0) return;
  await fetch(`${config.supabaseUrl}/rest/v1/animal_episodes?id=in.(${stale.join(',')})`, {
    method: 'DELETE',
    headers,
  });
}

/** 한 로케일 생성. 예외는 호출자가 격리한다. */
async function generateLocale(config, locale, countOverride, dryRun) {
  const cfg = LOCALES[locale];
  const count = countOverride ?? cfg.defaultCount;
  const recent = await fetchRecentKeys(config, locale);
  const candidates = await collectCandidates(locale, recent);
  console.log(`[${locale}] 후보 ${candidates.length}개 / 최근 키 ${recent.topicKeys.size}개`);

  const generated = [];
  const seenKeys = new Set();
  let attempts = 0;
  const maxAttempts = count * 2;

  for (const candidate of candidates) {
    if (generated.length >= count || attempts >= maxAttempts) break;
    attempts += 1;
    const normalized = normalizeTopicKey(candidate.keyword);
    if (seenKeys.has(normalized) || recent.keywords.has(normalized)) continue;
    seenKeys.add(normalized);

    const facts = await collectFacts(candidate, locale);
    let episode = null;
    let modelUsed = null;

    const llm = await generateWithLlm(config, locale, candidate, facts);
    if (llm) {
      episode = parseEpisode(llm.content, {
        keyword: candidate.keyword,
        headline: candidate.headline,
        context: candidate.context,
        facts,
        limitation: cfg.limitationText,
      }, locale);
      modelUsed = llm.model;
    }

    if (!episode && !config.gatewayBaseUrl) {
      episode = deterministicEpisode(candidate, facts, locale);
      modelUsed = 'deterministic-local';
    }

    if (!episode || !isEpisodeSafe(episode, locale) || episode.lines.length < 10) {
      console.warn(`[${locale}] 후보 '${candidate.keyword}' 검증 실패 — 건너뜀`);
      continue;
    }
    episode.locale = locale;
    episode.modelUsed = modelUsed;
    generated.push(episode);
    console.log(
      `[${locale}] 생성 ${generated.length}/${count}: '${episode.topic.slice(0, 60)}' (${episode.lines.length}턴 / ${new Set(episode.lines.map((l) => l.speaker)).size}종 화자)`
    );
    if (!dryRun && generated.length < count) await sleep(4000);
  }
  return generated;
}

async function main() {
  const { locales, countOverride, dryRun } = parseArgs(process.argv.slice(2));
  const config = {
    supabaseUrl: (process.env.SUPABASE_URL ?? '').replace(/\/$/, ''),
    serviceKey: process.env.SUPABASE_SERVICE_ROLE_KEY ?? '',
    gatewayBaseUrl: (process.env.GATEWAY_BASE_URL ?? '').replace(/\/$/, ''),
    gatewaySecret: process.env.GATEWAY_SECRET ?? '',
  };

  console.log(`[animal-episodes] 모드=${dryRun ? 'dry-run' : 'write'} 로케일=${locales.join(',')}`);
  if (!dryRun && (!config.supabaseUrl || !config.serviceKey)) {
    console.error('[animal-episodes] SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY 가 필요합니다.');
    process.exitCode = 1;
    return;
  }

  let totalSaved = 0;
  for (const locale of locales) {
    try {
      const generated = await generateLocale(config, locale, countOverride, dryRun);
      if (generated.length === 0) {
        console.warn(`[${locale}] 생성된 에피소드가 없습니다.`);
        continue;
      }
      if (dryRun) {
        console.log(`[${locale}] dry-run — ${generated.length}편 검증 완료 (DB 쓰기 없음)`);
      } else {
        for (const episode of generated) await upsertEpisode(config, episodeRow(episode));
        await prune(config, locale);
        totalSaved += generated.length;
        console.log(`[${locale}] 저장 ${generated.length}편 + 로케일별 정리 완료`);
      }
    } catch (error) {
      // 한 로케일이 실패해도 나머지 로케일은 계속 생성한다.
      console.error(`[${locale}] 실패: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  if (!dryRun && totalSaved === 0) {
    console.error('[animal-episodes] 저장된 에피소드가 없습니다.');
    process.exitCode = 1;
    return;
  }
  console.log(`[animal-episodes] 완료: ${dryRun ? 'dry-run' : `${totalSaved}편 저장`}`);
}

await main();
