// Vercel 서버리스 함수: 고정 허용목록에 있는 서비스만 서버에서 상태를 확인한다.
// 클라이언트가 URL을 넘길 수 없으므로 SSRF 경로가 열리지 않는다.

const TIMEOUT_MS = 4500;

const TARGETS = {
  'reportist-admin': 'https://www.reportist.kr/',
  'reportist-chat': 'https://chat.reportist.kr/',
  'reportist-game': 'https://game.reportist.kr/',
  'reportist-video': 'https://penguincut.com/',
  'timing-drill': 'https://timing-drill.vercel.app/',
  'hype-archive': 'https://hype-archive.vercel.app/',
  'knowledge-drill': 'https://seedtick-production.up.railway.app/',
  'agent-board': 'https://web-alpha-silk-vpgst9ht7z.vercel.app/',
  'reportist-vault': 'https://reportist-vault-sigma.vercel.app/vault',
  'reportist-ai-gateway': 'https://younginpiniti-ai-gateway.hf.space/health',
  'api-gateway': 'https://younginpiniti-api-gateway.hf.space/health',
  'reportist-analyzer': 'https://younginpiniti-coin-bridge.hf.space/health',
  'reportist-ai-model': 'https://younginpiniti-ai-model.hf.space/health',
};

async function check(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      method: 'GET',
      redirect: 'manual',
      signal: controller.signal,
      headers: { 'user-agent': 'seedtick-service-hub/1.0' },
    });
    if (res.body) {
      try {
        await res.body.cancel();
      } catch {
        // 응답 본문 정리 실패는 상태 판정에 영향 없음
      }
    }
    return { ok: res.status >= 200 && res.status < 400, status: res.status };
  } catch {
    return { ok: false, status: null };
  } finally {
    clearTimeout(timer);
  }
}

export default async function handler(_req, res) {
  const entries = await Promise.all(
    Object.entries(TARGETS).map(async ([id, url]) => [id, await check(url)]),
  );
  res.setHeader('Cache-Control', 's-maxage=60, stale-while-revalidate=300');
  res.status(200).json(Object.fromEntries(entries));
}
