#!/usr/bin/env bun
// 하이프 리더보드 일별 수집 파이프라인.
// api-gateway 잡(youtube.hypeLeaderboard / youtube.videoTranscript / llm.chatCompletions / supabase.crud)을
// 서버에서 호출해 스냅샷과 AI 요약을 전용 Supabase에 저장해요. 시크릿은 이 프로세스에서만 써요.
//
// 사용법:
//   bun scripts/collect.mjs [--dry-run] [--no-summary] [--summary-limit=30]
// 환경변수: API_GATEWAY_URL(기본 https://younginpiniti-api-gateway.hf.space), API_GATEWAY_SECRET,
//           SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, LLM_MODEL(선택)

const args = new Set(process.argv.slice(2));
const dryRun = args.has('--dry-run');
const noSummary = args.has('--no-summary');
const summaryLimitArg = [...args].find((arg) => arg.startsWith('--summary-limit='));
const summaryLimit = summaryLimitArg ? Number(summaryLimitArg.split('=')[1]) : 100;

const GATEWAY_URL = (process.env.API_GATEWAY_URL ?? 'https://younginpiniti-api-gateway.hf.space').replace(/\/$/, '');
const GATEWAY_SECRET = process.env.API_GATEWAY_SECRET ?? '';
const SUPABASE_URL = process.env.SUPABASE_URL ?? '';
const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY ?? '';
const LLM_MODEL = process.env.LLM_MODEL ?? '';

if (!dryRun && (!GATEWAY_SECRET || !SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY)) {
  console.error('API_GATEWAY_SECRET, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY가 필요해요. --dry-run으로 먼저 확인할 수 있어요.');
  process.exit(1);
}

async function execute(jobId, input) {
  const response = await fetch(`${GATEWAY_URL}/jobs/${jobId}/execute`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${GATEWAY_SECRET}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify({ input }),
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(`${jobId} 실행 실패 (${response.status}): ${JSON.stringify(body.error ?? body).slice(0, 300)}`);
  }
  return body.output;
}

async function supabaseCrud(input) {
  return execute('supabase.crud', {
    ...input,
    url: SUPABASE_URL,
    key: SUPABASE_SERVICE_ROLE_KEY,
  });
}

function kstToday() {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Seoul',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());
  const get = (type) => parts.find((part) => part.type === type)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}

function parseSummaryJson(text) {
  const fenced = text.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  const start = fenced.indexOf('{');
  const end = fenced.lastIndexOf('}');
  if (start < 0 || end <= start) throw new Error('요약 JSON을 찾지 못했어요');
  const parsed = JSON.parse(fenced.slice(start, end + 1));
  const strings = (value) =>
    Array.isArray(value) ? value.filter((item) => typeof item === 'string' && item.trim()) : [];
  if (typeof parsed.core !== 'string' || !parsed.core.trim()) {
    throw new Error('요약 core가 비어 있어요');
  }
  return {
    core: parsed.core.trim(),
    timeline: strings(parsed.timeline).slice(0, 8),
    hypeFactors: strings(parsed.hypeFactors).slice(0, 6),
    keywords: strings(parsed.keywords).slice(0, 10),
  };
}

const SUMMARY_SYSTEM =
  '당신은 유튜브 영상 큐레이션 편집자입니다. 주어진 자료(자막 또는 설명란) 안에서만 요약하고, 자료에 없는 내용을 추측해서 지어내지 마세요. 원문을 길게 인용하지 말고 구조화된 분석으로 재가공하세요. 반드시 JSON만 출력하세요.';

function buildSummaryPrompt({ title, channelName, description, captionText, source }) {
  const material = (source === 'captions' && captionText ? captionText : description || '').slice(0, 9000);
  return `다음 유튜브 영상의 분석 요약을 JSON으로 만들어 주세요.

영상 제목: ${title}
채널명: ${channelName ?? ''}
자료 종류: ${source === 'captions' ? '자막' : '설명란'}
자료:
${material || '(자료 없음. 제목만으로 만들 수 있는 범위에서만 쓰고, 핵심 요약에 자료가 부족하다고 명시하세요.)'}

출력 형식 (JSON만):
{
  "core": "영상을 안 봐도 이해할 수 있도록 핵심 메시지·결과를 3~5문장으로 요약",
  "timeline": ["전개 순서대로 주요 장면/논점을 짧게 나눈 항목들 (자료에 있는 흐름만)"],
  "hypeFactors": ["시청자가 하이프 포인트를 보낼 만큼 반응한 이유를 자료 근거로 해석한 항목들"],
  "keywords": ["핵심 키워드 5~10개"]
}`;
}

// 1) 리더보드 수집
const leaderboard = dryRun
  ? await execute('youtube.hypeLeaderboard', { scope: 'all' }).catch(() => null)
  : await execute('youtube.hypeLeaderboard', { scope: 'all' });
if (!leaderboard) {
  console.error('dry-run: 게이트웨이(youtube.hypeLeaderboard) 응답이 없어 스킵했어요. API_GATEWAY_SECRET을 설정하면 실제 수집 내용을 확인할 수 있어요.');
  process.exit(0);
}

const allEntries = leaderboard.boards.flatMap((board) =>
  board.entries.map((entry) => ({ board: board.board, topic: board.topic, entry }))
);
console.log(
  `수집 완료: 보드 ${leaderboard.boards.length}개, 엔트리 ${allEntries.length}개 (capturedAt=${leaderboard.capturedAt})`
);

if (dryRun) {
  for (const board of leaderboard.boards) {
    console.log(`- ${board.title}: ${board.entries.length}개 (source=${board.source})`);
  }
  console.log('dry-run이라 DB에 쓰지 않았어요.');
  process.exit(0);
}

// 2) 영상 마스터 upsert (중복 제거)
const videosById = new Map();
for (const { entry } of allEntries) {
  const existing = videosById.get(entry.videoId) ?? {};
  videosById.set(entry.videoId, {
    video_id: entry.videoId,
    title: entry.title || existing.title || '',
    channel_id: entry.channelId ?? existing.channel_id ?? null,
    channel_name: entry.channelName ?? existing.channel_name ?? null,
    duration_text: entry.durationText ?? existing.duration_text ?? null,
    view_count_text: entry.viewCountText ?? existing.view_count_text ?? null,
    published_time_text: entry.publishedTimeText ?? existing.published_time_text ?? null,
    last_seen_at: new Date().toISOString(),
  });
}
const videoRows = [...videosById.values()];
await supabaseCrud({ operation: 'upsert', table: 'videos', rows: videoRows, onConflict: 'video_id' });
console.log(`videos upsert: ${videoRows.length}개`);

// 3) 스냅샷 upsert 후 기존 엔트리 교체
const snapshotDate = kstToday();
const snapshotResult = await supabaseCrud({
  operation: 'upsert',
  table: 'snapshots',
  rows: [
    {
      snapshot_date: snapshotDate,
      captured_at: leaderboard.capturedAt,
      country: leaderboard.country,
      source_url: leaderboard.sourceUrl,
      entry_count: allEntries.length,
    },
  ],
  onConflict: 'snapshot_date,country',
  select: 'id',
  single: true,
});
const snapshotId = Array.isArray(snapshotResult.data) ? snapshotResult.data[0]?.id : snapshotResult.data?.id;
if (!snapshotId) throw new Error('스냅샷 id를 받지 못했어요');

await supabaseCrud({
  operation: 'delete',
  table: 'snapshot_entries',
  filters: { snapshot_id: snapshotId },
});
await supabaseCrud({
  operation: 'insert',
  table: 'snapshot_entries',
  rows: allEntries.map(({ board, topic, entry }) => ({
    snapshot_id: snapshotId,
    board,
    topic_key: topic ?? '',
    topic,
    rank: entry.rank,
    badge_label: entry.badgeLabel,
    video_id: entry.videoId,
  })),
});
console.log(`스냅샷 저장: ${snapshotDate} (${allEntries.length}개 엔트리)`);

// 4) 요약 없는 영상에 AI 요약 생성
if (noSummary) {
  console.log('--no-summary라 요약 생성을 건너뛰었어요.');
  process.exit(0);
}

const existing = await supabaseCrud({
  operation: 'select',
  table: 'videos',
  select: 'video_id,summary_core',
  limit: 1000,
});
const summarizedIds = new Set(
  (Array.isArray(existing.data) ? existing.data : [])
    .filter((row) => row.summary_core)
    .map((row) => row.video_id)
);
const targets = videoRows.filter((row) => !summarizedIds.has(row.video_id)).slice(0, summaryLimit);
console.log(`요약 대상: ${targets.length}개 (상한 ${summaryLimit}개)`);

let done = 0;
for (const video of targets) {
  try {
    const transcript = await execute('youtube.videoTranscript', { videoId: video.video_id });
    const llm = await execute('llm.chatCompletions', {
      system: SUMMARY_SYSTEM,
      prompt: buildSummaryPrompt({
        title: transcript.title || video.title,
        channelName: transcript.channelName ?? video.channel_name,
        description: transcript.description ?? '',
        captionText: transcript.captionText ?? '',
        source: transcript.source,
      }),
      ...(LLM_MODEL ? { model: LLM_MODEL } : {}),
      reasoningEffort: 'low',
    });
    const summary = parseSummaryJson(llm.text ?? '');
    const values = {
      description: transcript.description || null,
      caption_language: transcript.captionLanguage ?? null,
      summary_source: transcript.source,
      summary_core: summary.core,
      summary_timeline: summary.timeline,
      summary_hype_factors: summary.hypeFactors,
      summary_keywords: summary.keywords,
      summarized_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };
    if (video.channel_id) values.channel_id = video.channel_id;
    await supabaseCrud({
      operation: 'update',
      table: 'videos',
      filters: { video_id: video.video_id },
      values,
    });
    done += 1;
    console.log(`요약 완료 (${done}/${targets.length}): ${video.video_id} [${transcript.source}]`);
  } catch (cause) {
    console.error(`요약 실패: ${video.video_id} - ${cause instanceof Error ? cause.message : cause}`);
  }
}
console.log(`완료: 요약 ${done}개 생성했어요.`);
