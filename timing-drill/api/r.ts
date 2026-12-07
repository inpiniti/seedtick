import { decodeSharedResult } from "../src/sharePayload.ts";

/**
 * `/r?d=...`를 소셜 크롤러가 열 때만 동적으로 OG 메타태그를 돌려준다.
 * 일반 사용자는 vercel.json rewrite에서 제외되어 SPA index.html을 바로 받는다.
 * 외부 API/DB 호출이 없어 토큰 디코딩만으로 응답한다.
 */

const SITE_URL = "https://timing-drill.vercel.app";
const DEFAULT_TITLE = "타이밍 드릴 — 매수·매도 감각 연습";
const DEFAULT_DESCRIPTION =
  "전 세계 증시에서 랜덤 종목과 시점을 뽑아요. 기간을 골라 챌린지를 완주하고 닉네임으로 순위에 도전해 보세요.";
const DEFAULT_IMAGE = `${SITE_URL}/og.png`;

/** 성향 태그 → 정적 OG 이미지 슬러그 (src/archetypes.ts와 같은 순서). */
const ARCHETYPE_SLUGS: Record<string, string> = {
  "#신중한_관망가": "watcher",
  "#버티기_수행자": "holder",
  "#무패_스나이퍼": "sniper",
  "#손실_존버주의": "hold-on",
  "#칼손절_추세추종": "cutter",
  "#밸런스_트레이더": "balance",
};

interface VercelRequest {
  url?: string;
  headers?: Record<string, string | string[] | undefined>;
}

interface VercelResponse {
  status(code: number): VercelResponse;
  setHeader(name: string, value: string): VercelResponse;
  send(body: string): VercelResponse;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function signed(value: number): string {
  return `${value > 0 ? "+" : ""}${value.toFixed(2)}%`;
}

function meta(property: string, content: string): string {
  return `<meta property="${property}" content="${escapeHtml(content)}" />`;
}

export default function handler(req: VercelRequest, res: VercelResponse): void {
  const rawUrl = req.url ?? "";
  const queryIndex = rawUrl.indexOf("?");
  const search = queryIndex >= 0 ? rawUrl.slice(queryIndex) : "";
  const params = new URLSearchParams(search);
  const result = decodeSharedResult(params.get("d") ?? params.get("s"));

  const slug = result ? ARCHETYPE_SLUGS[result.dispositionTag] ?? "balance" : null;
  const title = result
    ? `${result.nickname}님의 ${result.years}년 챌린지 ${result.isWin ? "승리" : "패배"} ${signed(result.totalReturnPct)} (${result.tier})`
    : DEFAULT_TITLE;
  const description = result
    ? `S&P 500(${signed(result.benchmarkReturnPct)}) 대비 ${signed(result.alphaPct)} · 총 ${result.tradesCount}회 매매(승률 ${result.winRatePct}%) · ${result.dispositionTag}`
    : DEFAULT_DESCRIPTION;
  const image = slug ? `${SITE_URL}/archetypes/${slug}/og.png` : DEFAULT_IMAGE;
  const canonical = `${SITE_URL}/r${search}`;

  // 직접 /api/r을 연 사람은 결과 화면으로 보낸다. 크롤러는 script를 실행하지 않으므로 OG만 읽는다.
  const jsTarget = JSON.stringify(`/r${search}`).replace(/</g, "\\u003c");
  const redirect = `<script>if(!/kakaotalk|facebookexternalhit|twitterbot|slackbot|discordbot|applebot|linkedinbot|telegrambot|whatsapp|line|googlebot/i.test(navigator.userAgent)){window.location.replace(${jsTarget});}</script>`;

  const html = `<!doctype html>
<html lang="ko">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>${escapeHtml(title)}</title>
    ${meta("og:type", "website")}
    ${meta("og:site_name", "타이밍 드릴")}
    ${meta("og:title", title)}
    ${meta("og:description", description)}
    ${meta("og:url", canonical)}
    ${meta("og:image", image)}
    ${meta("og:image:width", "1200")}
    ${meta("og:image:height", "630")}
    <meta name="twitter:card" content="summary_large_image" />
    <meta name="twitter:title" content="${escapeHtml(title)}" />
    <meta name="twitter:description" content="${escapeHtml(description)}" />
    <meta name="twitter:image" content="${escapeHtml(image)}" />
    <link rel="canonical" href="${escapeHtml(canonical)}" />
  </head>
  <body>
    <p>타이밍 드릴 결과</p>
    ${redirect}
  </body>
</html>`;

  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.setHeader("Cache-Control", "public, max-age=0, s-maxage=600");
  res.status(200).send(html);
}
