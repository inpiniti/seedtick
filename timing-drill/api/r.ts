/**
 * `/r?d=...`를 소셜 크롤러가 열 때 동적으로 OG 메타태그를 돌려주는 엔드포인트.
 *
 * 이 파일은 Vercel Function으로 독립 빌드되므로 `src/`를 import하지 않고
 * 디코딩 로직을 직접 포함한다. (번들에서 누락되면 FUNCTION_INVOCATION_FAILED)
 * 일반 사용자는 vercel.json rewrite에서 제외되어 SPA index.html을 받는다.
 * 카톡 인앱 브라우저는 봇 UA로 rewrite에 걸리므로 `?direct=1`로 재이동시켜
 * OG 페이지에 머물지 않게 한다.
 */

const SITE_URL = "https://timing-drill.vercel.app";
const DEFAULT_TITLE = "타이밍 드릴 — 매수·매도 감각 연습";
const DEFAULT_DESCRIPTION =
  "전 세계 증시에서 랜덤 종목과 시점을 뽑아요. 기간을 골라 챌린지를 완주하고 닉네임으로 순위에 도전해 보세요.";
const DEFAULT_IMAGE = `${SITE_URL}/og.png`;

const YEAR_CODES = [1, 3, 5, 10] as const;
const MODE_CODES = ["1s", "3s", "5s", "manual"] as const;
const TIER_CODES = [
  "챌린저",
  "마스터",
  "다이아몬드",
  "플래티넘",
  "골드",
  "실버",
  "브론즈",
] as const;
const ARCHETYPE_TAGS = [
  "#신중한_관망가",
  "#버티기_수행자",
  "#무패_스나이퍼",
  "#손실_존버주의",
  "#칼손절_추세추종",
  "#밸런스_트레이더",
] as const;
const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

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

interface SharedResult {
  nickname: string;
  years: number;
  mode: string;
  tier: string;
  isWin: boolean;
  totalReturnPct: number;
  benchmarkReturnPct: number;
  alphaPct: number;
  finalCapitalKrw: number;
  cumulativeDays: number;
  roundsPlayed: number | null;
  tradesCount: number;
  winRatePct: number;
  dispositionTag: string;
  rank: number | null;
  totalPlayers: number | null;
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

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function roundTo(value: number, digits: number): number {
  if (!Number.isFinite(value)) return 0;
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

function normalizeNickname(value: string): string {
  const cleaned = Array.from((value || "").trim())
    .filter((char) => {
      const code = char.codePointAt(0) ?? 0;
      return code >= 32 && code !== 0x7f;
    })
    .slice(0, 12)
    .join("");
  return cleaned || "아무개";
}

/** UTF-8 Base64URL → 문자열 (src/sharePayload.ts와 같은 규칙). */
function base64UrlToText(token: string): string | null {
  if (!/^[A-Za-z0-9_-]+$/.test(token)) return null;
  const bytes: number[] = [];
  let buffer = 0;
  let bits = 0;
  for (const char of token) {
    const value = B64.indexOf(char);
    if (value < 0) return null;
    buffer = (buffer << 6) | value;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((buffer >> bits) & 0xff);
    }
  }

  let out = "";
  let i = 0;
  while (i < bytes.length) {
    const a = bytes[i];
    if (a < 0x80) {
      out += String.fromCharCode(a);
      i += 1;
    } else if ((a & 0xe0) === 0xc0 && i + 1 < bytes.length) {
      const b = bytes[i + 1];
      if ((b & 0xc0) !== 0x80) return null;
      out += String.fromCharCode(((a & 0x1f) << 6) | (b & 0x3f));
      i += 2;
    } else if ((a & 0xf0) === 0xe0 && i + 2 < bytes.length) {
      const b = bytes[i + 1];
      const c = bytes[i + 2];
      if ((b & 0xc0) !== 0x80 || (c & 0xc0) !== 0x80) return null;
      out += String.fromCharCode(((a & 0x0f) << 12) | ((b & 0x3f) << 6) | (c & 0x3f));
      i += 3;
    } else if ((a & 0xf8) === 0xf0 && i + 3 < bytes.length) {
      const b = bytes[i + 1];
      const c = bytes[i + 2];
      const d = bytes[i + 3];
      if ((b & 0xc0) !== 0x80 || (c & 0xc0) !== 0x80 || (d & 0xc0) !== 0x80) return null;
      const cp = ((a & 0x07) << 18) | ((b & 0x3f) << 12) | ((c & 0x3f) << 6) | (d & 0x3f);
      const adjusted = cp - 0x10000;
      out += String.fromCharCode(0xd800 + (adjusted >> 10), 0xdc00 + (adjusted & 0x3ff));
      i += 4;
    } else {
      return null;
    }
  }
  return out;
}

function fromBase36(token: string): number | null {
  if (!/^-?[0-9a-z]+$/.test(token)) return null;
  const value = Number.parseInt(token, 36);
  return Number.isFinite(value) ? value : null;
}

function dispositionFromHold(
  tradesCount: number,
  winRatePct: number,
  avgWinHold: number,
  avgLossHold: number,
): string {
  const winTrades = Math.round((tradesCount * winRatePct) / 100);
  const lossTrades = Math.max(0, tradesCount - winTrades);
  const lossDays = Math.round(avgLossHold);
  if (tradesCount <= 0) return ARCHETYPE_TAGS[0];
  if (winTrades <= 0) return ARCHETYPE_TAGS[1];
  if (lossTrades <= 0) return ARCHETYPE_TAGS[2];
  const ratio = avgLossHold / Math.max(avgWinHold, 0.5);
  if (ratio >= 1.5) return ARCHETYPE_TAGS[3];
  if (ratio <= 0.7) return ARCHETYPE_TAGS[4];
  return ARCHETYPE_TAGS[5];
}

function decodeV2(token: string): SharedResult | null {
  const parts = token.split(".");
  if (parts.length !== 17 || parts[0] !== "2") return null;
  const nicknameText = base64UrlToText(parts[1]);
  if (nicknameText === null) return null;
  const codes = parts.slice(2).map(fromBase36);
  if (codes.some((value) => value === null)) return null;
  const [yi, mi, ti, win, rScaled, bScaled, , , , trades, winRate, winHold, lossHold] =
    codes as number[];

  if (yi < 0 || yi >= YEAR_CODES.length) return null;
  if (mi < 0 || mi >= MODE_CODES.length) return null;
  if (ti < 0 || ti >= TIER_CODES.length) return null;
  if (win !== 0 && win !== 1) return null;
  if (Math.abs(rScaled) > 1_000_000 || Math.abs(bScaled) > 1_000_000) return null;

  const totalReturnPct = roundTo(rScaled / 100, 2);
  const benchmarkReturnPct = roundTo(bScaled / 100, 2);
  const safeTrades = Math.round(trades);
  const safeWinRate = Math.round(winRate);
  const safeWinHold = Math.round(winHold);
  const safeLossHold = Math.round(lossHold);

  return {
    nickname: normalizeNickname(nicknameText),
    years: YEAR_CODES[yi],
    mode: MODE_CODES[mi],
    tier: TIER_CODES[ti],
    isWin: win === 1,
    totalReturnPct,
    benchmarkReturnPct,
    alphaPct: roundTo(totalReturnPct - benchmarkReturnPct, 2),
    finalCapitalKrw: 0,
    cumulativeDays: 0,
    roundsPlayed: null,
    tradesCount: safeTrades,
    winRatePct: safeWinRate,
    dispositionTag: dispositionFromHold(safeTrades, safeWinRate, safeWinHold, safeLossHold),
    rank: null,
    totalPlayers: null,
  };
}

function isFiniteNum(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

/** 예전 `/archetypes/{slug}/?s=` 토큰(JSON Base64URL) 복원. */
function decodeV1(token: string): SharedResult | null {
  try {
    const text = base64UrlToText(token);
    if (!text) return null;
    const raw = JSON.parse(text) as Record<string, unknown>;
    if (!raw || typeof raw !== "object" || raw.v !== 1) return null;
    if (typeof raw.n !== "string" || typeof raw.y !== "number" || !YEAR_CODES.includes(raw.y as 1)) {
      return null;
    }
    if (typeof raw.m !== "string" || !MODE_CODES.includes(raw.m as (typeof MODE_CODES)[number])) {
      return null;
    }
    if (typeof raw.t !== "string" || !TIER_CODES.includes(raw.t as (typeof TIER_CODES)[number])) {
      return null;
    }
    if (
      !isFiniteNum(raw.r) ||
      !isFiniteNum(raw.b) ||
      !isFiniteNum(raw.a) ||
      !isFiniteNum(raw.tc) ||
      !isFiniteNum(raw.wr) ||
      !isFiniteNum(raw.wh) ||
      !isFiniteNum(raw.lh)
    ) {
      return null;
    }

    const totalReturnPct = roundTo(raw.r, 2);
    const benchmarkReturnPct = roundTo(raw.b, 2);
    const trades = Math.max(0, Math.round(raw.tc));
    const winRate = clamp(Math.round(raw.wr), 0, 100);
    const winHold = Math.max(0, Math.round(raw.wh));
    const lossHold = Math.max(0, Math.round(raw.lh));

    return {
      nickname: normalizeNickname(raw.n),
      years: raw.y,
      mode: raw.m,
      tier: raw.t,
      isWin: raw.w === 1,
      totalReturnPct,
      benchmarkReturnPct,
      alphaPct: roundTo(raw.a, 2),
      finalCapitalKrw: isFiniteNum(raw.c) ? Math.max(0, Math.round(raw.c)) : 0,
      cumulativeDays: isFiniteNum(raw.d) ? Math.max(0, Math.round(raw.d)) : 0,
      roundsPlayed: isFiniteNum(raw.rp) ? Math.max(0, Math.round(raw.rp)) : null,
      tradesCount: trades,
      winRatePct: winRate,
      dispositionTag: dispositionFromHold(trades, winRate, winHold, lossHold),
      rank: isFiniteNum(raw.rk) ? Math.max(1, Math.round(raw.rk)) : null,
      totalPlayers: isFiniteNum(raw.tot) ? Math.max(1, Math.round(raw.tot)) : null,
    };
  } catch {
    return null;
  }
}

function decodeSharedResult(token: string | null | undefined): SharedResult | null {
  if (!token || typeof token !== "string") return null;
  if (token.startsWith("2.")) return decodeV2(token);
  return decodeV1(token);
}

export default function handler(req: VercelRequest, res: VercelResponse): void {
  const rawUrl = req.url ?? "";
  const queryIndex = rawUrl.indexOf("?");
  const search = queryIndex >= 0 ? rawUrl.slice(queryIndex) : "";
  const params = new URLSearchParams(search);
  const tokenKey = params.has("d") ? "d" : "s";
  const token = params.get(tokenKey);
  const result = decodeSharedResult(token);

  const slug = result ? ARCHETYPE_SLUGS[result.dispositionTag] ?? "balance" : null;
  const title = result
    ? `${result.nickname}님의 ${result.years}년 챌린지 ${result.isWin ? "승리" : "패배"} ${signed(result.totalReturnPct)} (${result.tier})`
    : DEFAULT_TITLE;
  const description = result
    ? `S&P 500(${signed(result.benchmarkReturnPct)}) 대비 ${signed(result.alphaPct)} · 총 ${result.tradesCount}회 매매(승률 ${result.winRatePct}%) · ${result.dispositionTag}`
    : DEFAULT_DESCRIPTION;
  const image = slug ? `${SITE_URL}/archetypes/${slug}/og.png` : DEFAULT_IMAGE;
  const canonical = `${SITE_URL}/r${token ? `?${tokenKey}=${encodeURIComponent(token)}` : ""}`;

  // 카톡 인앱 브라우저도 봇 UA로 이 함수에 들어온다. `direct=1`은 rewrite에서
  // 제외되므로 그쪽으로 보내면 결과 화면(SPA)이 열린다. 순수 크롤러는 JS를
  // 실행하지 않으니 OG 메타만 읽는다.
  const jsTarget = token ? `/r?${tokenKey}=${encodeURIComponent(token)}&direct=1` : "/r";
  const redirect = `<script>window.location.replace(${JSON.stringify(jsTarget).replace(/</g, "\\u003c")});</script>`;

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
