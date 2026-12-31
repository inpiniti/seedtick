#!/usr/bin/env bun
// 수동 트리거용 얇은 클라이언트. 실제 수집/DB 저장은 api-gateway 잡(youtube.hypeCollectDaily)이 한다.
// 사용법:
//   bun scripts/collect.mjs [--dry-run] [--summary-limit=20] [--summarize-only]
// 환경변수: API_GATEWAY_URL(기본 https://younginpiniti-api-gateway.hf.space), API_GATEWAY_SECRET

const args = new Set(process.argv.slice(2));
const dryRun = args.has('--dry-run');
const summarizeOnly = args.has('--summarize-only');
const limitArg = [...args].find((arg) => arg.startsWith('--summary-limit='));
const summaryLimit = limitArg ? Number(limitArg.split('=')[1]) : undefined;

const GATEWAY_URL = (process.env.API_GATEWAY_URL ?? 'https://younginpiniti-api-gateway.hf.space').replace(/\/$/, '');
const GATEWAY_SECRET = process.env.API_GATEWAY_SECRET ?? '';

if (!GATEWAY_SECRET) {
  console.error('API_GATEWAY_SECRET이 필요해요. (게이트웨이 실행 인증)');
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

if (dryRun) {
  const leaderboard = await execute('youtube.hypeLeaderboard', { scope: 'all' });
  console.log(`capturedAt=${leaderboard.capturedAt} boards=${leaderboard.boards.length} entries=${leaderboard.entryCount}`);
  for (const board of leaderboard.boards) {
    console.log(`- ${board.title}: ${board.entries.length}개 (source=${board.source})`);
  }
  console.log('dry-run이라 DB에 쓰지 않았어요.');
} else if (summarizeOnly) {
  const result = await execute('youtube.hypeSummarize', {
    ...(summaryLimit !== undefined && Number.isFinite(summaryLimit) ? { limit: summaryLimit } : {}),
  });
  console.log('요약 백필 완료:', JSON.stringify(result));
} else {
  const result = await execute('youtube.hypeCollectDaily', {
    ...(summaryLimit !== undefined && Number.isFinite(summaryLimit) ? { summaryLimit } : {}),
  });
  console.log('수집 완료:', JSON.stringify(result));
}
