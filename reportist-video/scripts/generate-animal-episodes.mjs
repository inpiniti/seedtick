// generate-animal-episodes.mjs — 사전 생성 동물 토론 에피소드 배치 생성기
//
// GitHub Actions 크론(하루 4회) 또는 로컬에서 실행한다.
//   node reportist-video/scripts/generate-animal-episodes.mjs --count=4 --dry-run
//
// 파이프라인: RSS 화제 수집(LLM 0회) → 근거 헤드라인(LLM 0회) → 주제당 LLM 1회 호출
//             → 파싱·검증 → Supabase upsert → 만료/초과분 정리
//
// 외부 npm 의존성 없이 Node 22+ 내장 fetch만 사용한다.

import {
  ANIMAL_SPECIES_IDS,
  BLOCKED_PATTERN,
  isEpisodeSafe,
  isSafeText,
  normalizeTopicKey,
  parseEpisode,
} from './episode-parser.mjs';

const RSS_FEEDS = [
  { kind: 'google-trends', url: 'https://trends.google.com/trending/rss?geo=KR' },
  {
    kind: 'google-news',
    url: 'https://news.google.com/rss/headlines/section/topic/ENTERTAINMENT?hl=ko&gl=KR&ceid=KR:ko',
  },
  {
    kind: 'google-news',
    url: 'https://news.google.com/rss/headlines/section/topic/TECHNOLOGY?hl=ko&gl=KR&ceid=KR:ko',
  },
];

const BLOCKED_URL_PATTERN = /\/(politics|judicial|crime|disaster)\//i;
const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36';

/** 오프라인/게이트웨이 미설정 환경에서도 배치 파이프라인을 검증할 수 있는 안전한 예비 후보. */
const FALLBACK_CANDIDATES = [
  {
    keyword: '겨울 간식',
    headline: '동네 노점 붕어빵 지도 앱이 다시 인기야',
    context: '날씨가 추워지면서 노점 위치 공유가 활발해졌대',
  },
  {
    keyword: '러닝 크루',
    headline: '밤공기 마시며 여럿이 같이 뛰는 러닝 모임이 유행이래',
    context: '혼자보다 함께 기록을 공유하는 문화가 자리 잡았대',
  },
  {
    keyword: 'AI 비서',
    headline: '일정 정리부터 메뉴 추천까지 AI한테 맡기는 사람이 늘었대',
    context: '개인 맞춤형 도구가 일상 전반으로 번지고 있대',
  },
  {
    keyword: 'OTT 정주행',
    headline: '새 시즌 공개되자마자 밤새 정주행하는 사람이 많대',
    context: '전편 동시 공개 작품이 늘며 몰아보기 수요가 커졌대',
  },
  {
    keyword: '무지출 챌린지',
    headline: '돈 한 푼 안 쓰고 재밌게 버티는 절약 챌린지가 화제야',
    context: '고물가 흐름 속 소소한 절약 인증이 유행하고 있대',
  },
  {
    keyword: '오픈런 맛집',
    headline: '한정 디저트 먹으려고 새벽부터 오픈런 줄 서는 게 유행이래',
    context: '희소성 높은 한정 메뉴 대기 행렬이 길어지고 있대',
  },
];

const SPECIES_TABLE = [
  ['penguin', '펭귄', 'ENFJ', '다정한 진행러', '화제를 따뜻하게 꺼내고 친구들 의견을 챙김'],
  ['cat', '고양이', 'INTP', '시크한 분석가', '쿨하게 원리나 팩트를 툭 던지는 호기심파'],
  ['dog', '강아지', 'ENFP', '해피 리액션러', '뭐든 신나서 같이 해보자고 반기는 열정파'],
  ['rabbit', '토끼', 'ESFP', '트렌드 인싸', '요즘 유행에 제일 민감하고 통통 튀는 현장파'],
  ['bear', '곰', 'ISFJ', '포근한 수호자', '먹을 것·안정감·현실적인 편안함을 중시'],
  ['fox', '여우', 'ENTP', '재치 반박러', '익살스러운 반문과 색다른 관점으로 티키타카 유도'],
  ['panda', '판다', 'INFP', '느긋한 몽상가', '누워서 감성적이고 평화로운 상상을 덧붙임'],
  ['koala', '코알라', 'ISTP', '마이웨이 효율러', '에너지 절약주의, 짧고 담백한 현실 한마디'],
  ['squirrel', '다람쥐', 'ESTJ', '꼼꼼한 계획러', '가성비·실용성·준비물부터 따지는 실행파'],
  ['raccoon', '너구리', 'ESTP', '호기심 해결사', '고민보다 일단 직접 해봐야 직성이 풀리는 행동파'],
  ['polar-bear', '북극곰', 'INFJ', '차분한 통찰가', '설원의 큰형님처럼 깊고 다정한 통찰 한마디'],
  ['owl', '올빼미', 'INTJ', '밤의 전략가', '유행 이면의 흐름과 결론을 차분히 정리'],
  ['deer', '사슴', 'ISFP', '조용한 관찰가', '가볍게 두리번거리며 분위기를 살짝 건드림'],
  ['elephant', '코끼리', 'ESFJ', '든든한 기억력', '예전 이야기를 꺼내며 다정하게 정리해줌'],
  ['hedgehog', '고슴도치', 'ISTJ', '조심스러운 원칙가', '한 가지씩 따져보고 조용히 의견을 냄'],
  ['frog', '개구리', 'ESTP', '통통 튀는 분위기메이커', '뜬금없이 튀는 농담으로 대화를 살림'],
];

/** 결정론적 대사 템플릿. 게이트웨이 미설정/장애 시에도 최소 에피소드를 만든다. */
const DETERMINISTIC_TEMPLATES = [
  (k) => `오늘 '${k}' 이야기 꺼냈는데 다들 어떻게 생각해?`,
  (k) => `그 말 듣고 기분이 좋았어. 나도 궁금했거든, ${k} 진짜 어떨까?`,
  (k) => `일단 팩트부터 보자. ${k} 관련해서 확인된 건 뭐가 있을까?`,
  (k) => `나는 좀 다르게 보고 있어. ${k} 이거 생각보다 재밌지 않아?`,
  (k) => `그건 나도 공감해. 근데 ${k} 하려면 준비물이 더 필요할 것 같아`,
  (k) => `진짜? 나는 반대! ${k} 이렇게까지 좋은 건가 싶더라`,
  (k) => `천천히 이야기하자. ${k} 급하게 결정 안 해도 괜찮아`,
  (k) => `에너지 아끼자. ${k} 짧게 말하면 나는 찬성이야`,
  (k) => `내가 직접 해봤는데 ${k} 생각보다 어렵지 않았어`,
  (k) => `오래 두고 생각해볼게. ${k} 속에 뭐가 있을까?`,
  (k) => `결론부터 말하면 ${k} 흐름을 보면 다 보여`,
  (k) => `살짝 구경만 할게. ${k} 분위기가 궁금해`,
  (k) => `예전에도 비슷한 얘기 기억나. ${k} 다들 잘하고 있어`,
  (k) => `한 가지만 더 따져보자. ${k} 조심하면 괜찮을 것 같아`,
  (k) => `개굴! ${k} 나도 같이 뛰자! 완전 재밌겠다`,
  (k) => `다들 의견이 달라서 더 재밌었어. ${k} 오늘 수다 좋았어`,
];

function parseArgs(argv) {
  let count = Number(process.env.EPISODE_COUNT ?? 4);
  let dryRun = String(process.env.DRY_RUN ?? '').toLowerCase() === 'true';
  for (const arg of argv) {
    if (arg === '--dry-run') dryRun = true;
    else if (arg.startsWith('--count=')) count = Number(arg.slice('--count='.length));
  }
  if (!Number.isFinite(count) || count < 1) count = 4;
  return { count: Math.min(Math.floor(count), 12), dryRun };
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

function cleanNewsTitle(raw) {
  return decodeXmlEntities(raw)
    .replace(/^\s*\[[^\]]{1,12}\]\s*/g, '')
    .replace(/(?:\s*\[[^\]]{1,12}\])+\s*$/g, '')
    .replace(/^\s*(단독|속보|긴급|영상|포토|인터뷰|종합)\s*[:：]?\s*/g, '')
    .replace(/ - [^-]{1,20}$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** RSS <item>을 {keyword, headline, url}로 변환한다. */
function parseRssCandidates(xml, kind) {
  const out = [];
  for (const match of String(xml ?? '').matchAll(/<item>([\s\S]*?)<\/item>/g)) {
    const block = match[1] ?? '';
    const cleanTitle = cleanNewsTitle(block.match(/<title>([\s\S]*?)<\/title>/)?.[1] ?? '');
    if (!cleanTitle || !/[가-힣]/.test(cleanTitle)) continue;
    const url = decodeXmlEntities(block.match(/<link>([\s\S]*?)<\/link>/)?.[1] ?? '');
    if (url && BLOCKED_URL_PATTERN.test(url)) continue;
    if (BLOCKED_PATTERN.test(cleanTitle)) continue;

    if (kind === 'google-trends') {
      const newsTitle = cleanNewsTitle(
        block.match(/<ht:news_item_title>([\s\S]*?)<\/ht:news_item_title>/)?.[1] ?? ''
      );
      const newsUrl = decodeXmlEntities(
        block.match(/<ht:news_item_url>([\s\S]*?)<\/ht:news_item_url>/)?.[1] ?? ''
      );
      if (newsUrl && BLOCKED_URL_PATTERN.test(newsUrl)) continue;
      const headline = (newsTitle || cleanTitle).slice(0, 180);
      if (!/[가-힣]/.test(headline) || BLOCKED_PATTERN.test(headline)) continue;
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

/** 1단계: 최근 72시간 내 다룬 topic_key / keyword 집합. */
async function fetchRecentKeys(config) {
  if (!config.supabaseUrl || !config.serviceKey) return { topicKeys: new Set(), keywords: new Set() };
  const since = new Date(Date.now() - 72 * 60 * 60 * 1000).toISOString();
  const url = `${config.supabaseUrl}/rest/v1/animal_episodes?select=topic_key,keyword&created_at=gte.${encodeURIComponent(since)}&order=created_at.desc&limit=100`;
  try {
    const response = await fetch(url, {
      headers: {
        apikey: config.serviceKey,
        Authorization: `Bearer ${config.serviceKey}`,
      },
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

/** 2단계: RSS 화제 후보 수집 + 안전 필터 + 최근 화제 제외. */
async function collectCandidates(config, recent) {
  const lists = await Promise.all(RSS_FEEDS.map((feed) => fetchText(feed.url).then((xml) => parseRssCandidates(xml, feed.kind))));
  const merged = [];
  const maxLen = Math.max(0, ...lists.map((list) => list.length));
  for (let i = 0; i < maxLen; i += 1) {
    for (const list of lists) {
      if (list[i]) merged.push(list[i]);
    }
  }
  const safe = dedupeCandidates(merged, 40).filter((candidate) => {
    if (recent.keywords.has(normalizeTopicKey(candidate.keyword))) return false;
    return !recent.topicKeys.has(`${normalizeTopicKey(candidate.keyword)}-${kstDate()}`);
  });
  const picked = safe.slice(0, 12);
  return picked.length > 0 ? picked : FALLBACK_CANDIDATES;
}

/** 3단계: Google News 검색 RSS로 결정론적 facts 구성 (LLM 0회). */
async function collectFacts(candidate) {
  const query = encodeURIComponent(candidate.keyword.trim().slice(0, 40));
  const xml = await fetchText(
    `https://news.google.com/rss/search?q=${query}&hl=ko&gl=KR&ceid=KR:ko`
  );
  const items = dedupeCandidates(parseRssCandidates(xml, 'google-news'), 4);
  const facts = items.map((item) => ({
    claim: item.headline.slice(0, 120),
    source: 'Google News 검색',
    ...(item.url ? { url: item.url.slice(0, 300) } : {}),
  }));
  return facts.length > 0
    ? facts
    : [{ claim: candidate.headline.slice(0, 120), source: 'Google News 검색' }];
}

function buildPrompt(candidate, facts) {
  const table = SPECIES_TABLE.map(
    ([id, label, mbti, keyword, style]) => `- ${id}(${label}, ${mbti}, ${keyword}): ${style}`
  ).join('\n');
  const headlines = facts.map((fact, i) => `${i + 1}. ${fact.claim}`).join('\n');
  const system = [
    '너는 PenguinCut 설원에 사는 아기 동물 16종의 토론 대본 작가다. 아래 성향을 살려 대화를 써라.',
    table,
    '',
    '절대 규칙:',
    '- 아래 확인된 헤드라인만 근거로 쓴다. 없는 날짜·수치·인물을 만들지 마라.',
    '- 확인 안 된 부분은 추측이나 질문으로 표현하고, 단정하지 마라.',
    '- 100% 한국어 반말만 쓴다. 마크다운·따옴표·이모지·코드블록·JSON·설명은 절대 쓰지 마라.',
    '- 오직 아래 포맷의 라인만 출력한다. 포맷 밖 문장은 한 글자도 쓰지 마라.',
    '- 전개: 도입(1~3턴) → 근거·배경 짚기(4~8턴) → 반박·다른 시각(9~14턴) → 마무리·정리(15~18턴).',
    '- LINE은 16~20줄. 16종 중 10종 이상 골고루 등장하고, 연속 같은 화자는 금지.',
    '- 각 LINE 대사는 40~95자 한국어 반말. 앞 발언을 구체적으로 받아치고 새 내용(질문·이유·반박·예시)을 하나 더해라.',
    '',
    '출력 포맷:',
    'TOPIC|<배경 1문장 + 친구에게 묻는 자연스러운 질문 1문장, 60~140자, 반드시 ?로 끝냄>',
    'CONTEXT|<원인·수치·관전 포인트 한 줄, 25~70자>',
    'BG|<주제 배경 요약 2문장, 60~180자>',
    'Q|<토론 쟁점 질문 1>',
    'Q|<토론 쟁점 질문 2>',
    'LINE|<영문 ID 또는 한글 이름>|<40~95자 한국어 반말 대사>',
    'SUMMARY|<전체 토론을 한 줄로 정리하는 마무리 멘트, 30~90자>',
  ].join('\n');
  const user = [
    `화제 키워드: ${candidate.keyword}`,
    `대표 헤드라인: ${candidate.headline}`,
    `화제 배경: ${candidate.context ?? ''}`,
    '확인된 보도:',
    headlines,
    '',
    '위 포맷대로 완성된 에피소드 한 편만 출력해라.',
  ].join('\n');
  return { system, user };
}

/** 4단계: 주제당 LLM 1회 호출. 실패하면 null. */
async function generateWithLlm(config, candidate, facts) {
  if (!config.gatewayBaseUrl || !config.gatewaySecret) return null;
  const { system, user } = buildPrompt(candidate, facts);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 70_000);
  try {
    const response = await fetch(`${config.gatewayBaseUrl}/v1/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${config.gatewaySecret}`,
        'X-Text-Only-Models': '1',
      },
      body: JSON.stringify({
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: user },
        ],
        temperature: 0.85,
        max_tokens: 2200,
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

/** 게이트웨이가 없을 때 RSS 사실만으로 만드는 결정론적 에피소드 (dry-run 검증용). */
function deterministicEpisode(candidate, facts) {
  const keyword = String(candidate.keyword ?? '요즘 화제').slice(0, 14);
  const lines = DETERMINISTIC_TEMPLATES.map((template, i) => ({
    speaker: ANIMAL_SPECIES_IDS[i % 8],
    text: template(keyword).replace(/\s+/g, ' ').trim().slice(0, 110),
  })).filter((entry, i, arr) => {
    if (i > 0 && arr[i - 1] && entry.speaker === arr[i - 1].speaker) return false;
    return isSafeText(entry.text);
  });
  return {
    keyword,
    topic: `${candidate.headline.replace(/[.…]+$/g, '')}. ${keyword} 이야기 어떻게 생각해?`.slice(0, 240),
    context: String(candidate.context ?? '').slice(0, 120),
    briefing: {
      background: `${candidate.context || candidate.headline} 확인된 보도를 바탕으로 함께 이야기해보자.`.slice(0, 320),
      facts,
      questions: [`${keyword}에서 제일 중요한 쟁점은 뭐일까?`],
      limitation: '헤드라인 수준의 정보라 본문 확인이 필요해요.',
    },
    lines,
    summaryLine: `오늘 '${keyword}' 이야기 다들 재밌게 들었어. 다음에도 같이 수다하자.`.slice(0, 90),
    modelUsed: 'deterministic-local',
  };
}

function kstParts(date = new Date()) {
  const shifted = new Date(date.getTime() + 9 * 60 * 60 * 1000);
  return {
    date: shifted.toISOString().slice(0, 10),
    hour: shifted.toISOString().slice(11, 13),
  };
}

function kstDate() {
  return kstParts().date;
}

function episodeRow(episode) {
  const { date, hour } = kstParts();
  const normalized = normalizeTopicKey(episode.keyword);
  return {
    topic_key: `${normalized}-${date}`,
    slot_key: `${date}-${hour}`,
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
  const body = {
    topic_key: row.topic_key,
    slot_key: row.slot_key,
    keyword: row.keyword,
    topic: row.topic,
    context: row.context,
    briefing: row.briefing,
    lines: row.lines,
    summary_line: row.summary_line,
    model_used: row.model_used,
    source: row.source,
    expires_at: row.expires_at,
  };
  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      apikey: config.serviceKey,
      Authorization: `Bearer ${config.serviceKey}`,
      Prefer: 'resolution=merge-duplicates,return=minimal',
    },
    body: JSON.stringify(body),
  });
  if (!response.ok) throw new Error(`upsert 실패 (${response.status}): ${(await response.text()).slice(0, 200)}`);
}

async function prune(config) {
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
    `${config.supabaseUrl}/rest/v1/animal_episodes?select=id&order=created_at.desc&limit=200`,
    { headers }
  );
  if (!listResponse.ok) return;
  const rows = (await listResponse.json()) ?? [];
  const stale = rows.slice(80).map((row) => row.id).filter(Boolean);
  if (stale.length === 0) return;
  await fetch(`${config.supabaseUrl}/rest/v1/animal_episodes?id=in.(${stale.join(',')})`, {
    method: 'DELETE',
    headers,
  });
}

async function main() {
  const { count, dryRun } = parseArgs(process.argv.slice(2));
  const config = {
    supabaseUrl: (process.env.SUPABASE_URL ?? '').replace(/\/$/, ''),
    serviceKey: process.env.SUPABASE_SERVICE_ROLE_KEY ?? '',
    gatewayBaseUrl: (process.env.GATEWAY_BASE_URL ?? '').replace(/\/$/, ''),
    gatewaySecret: process.env.GATEWAY_SECRET ?? '',
  };

  console.log(`[animal-episodes] 모드=${dryRun ? 'dry-run' : 'write'} 목표=${count}회`);
  const recent = await fetchRecentKeys(config);
  console.log(`[animal-episodes] 최근 72시간 키 ${recent.topicKeys.size}개 / 키워드 ${recent.keywords.size}개`);

  const candidates = await collectCandidates(config, recent);
  console.log(`[animal-episodes] 후보 ${candidates.length}개: ${candidates.map((c) => c.keyword).join(', ')}`);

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

    const facts = await collectFacts(candidate);
    let episode = null;
    let modelUsed = null;

    const llm = await generateWithLlm(config, candidate, facts);
    if (llm) {
      episode = parseEpisode(llm.content, {
        keyword: candidate.keyword,
        headline: candidate.headline,
        context: candidate.context,
        facts,
      });
      modelUsed = llm.model;
    }

    if (!episode && !config.gatewayBaseUrl) {
      // 게이트웨이 미설정(dry-run/로컬)에서는 결정론적 대본으로 파이프라인을 검증한다.
      episode = deterministicEpisode(candidate, facts);
      modelUsed = 'deterministic-local';
    }

    if (!episode || !isEpisodeSafe(episode) || episode.lines.length < 10) {
      console.warn(`[animal-episodes] 후보 '${candidate.keyword}' 검증 실패 — 건너뜀`);
      continue;
    }
    episode.modelUsed = modelUsed;
    generated.push(episode);
    console.log(
      `[animal-episodes] 생성 ${generated.length}/${count}: '${episode.topic.slice(0, 60)}' (${episode.lines.length}턴 / ${new Set(episode.lines.map((l) => l.speaker)).size}종 화자)`
    );

    if (!dryRun && generated.length < count) await sleep(4000);
  }

  if (generated.length === 0) {
    console.error('[animal-episodes] 생성된 에피소드가 없습니다.');
    process.exitCode = 1;
    return;
  }

  if (dryRun) {
    console.log('[animal-episodes] dry-run — Supabase 쓰기를 건너뜁니다.');
    console.log(
      JSON.stringify(
        generated.map((episode) => ({
          topic_key: episodeRow(episode).topic_key,
          topic: episode.topic,
          turns: episode.lines.length,
          speakers: new Set(episode.lines.map((l) => l.speaker)).size,
          facts: episode.briefing.facts.length,
          source: episode.modelUsed,
        })),
        null,
        2
      )
    );
    return;
  }

  if (!config.supabaseUrl || !config.serviceKey) {
    console.error('[animal-episodes] SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY 가 필요합니다.');
    process.exitCode = 1;
    return;
  }

  for (const episode of generated) {
    await upsertEpisode(config, episodeRow(episode, recent));
  }
  await prune(config);
  console.log(`[animal-episodes] 완료: ${generated.length}편 저장 + 만료/초과분 정리`);
}

await main();
