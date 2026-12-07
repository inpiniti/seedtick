import type { ChallengeYears, Tier, TimingMode } from "./types";

/**
 * 공유 링크 페이로드.
 *
 * v2 (`/r?d=...`)는 JSON 키를 그대로 보내던 v1(`/archetypes/...?s=...`)과 달리
 * 고정 순서 배열 + 36진수 정수로 직렬화해 URL을 200자 이하로 유지한다.
 * 자산 곡선(ec)은 결과 화면에 없으므로 아예 보내지 않는다.
 * v1 토큰도 그대로 디코딩해 예전에 공유된 링크가 열리도록 폴백한다.
 */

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

export interface SharedResult {
  nickname: string;
  years: ChallengeYears;
  mode: TimingMode;
  tier: Tier;
  isWin: boolean;
  totalReturnPct: number;
  benchmarkReturnPct: number;
  alphaPct: number;
  finalCapitalKrw: number;
  cumulativeDays: number;
  roundsPlayed: number | null;
  tradesCount: number;
  winRatePct: number;
  avgWinHold: number;
  avgLossHold: number;
  dispositionTag: string;
  dispositionMessage: string;
  rank: number | null;
  totalPlayers: number | null;
  percentile: number | null;
}

/** 인코딩에 필요한 최소 필드. ShareCardData의 나머지는 공유 링크에 포함되지 않는다. */
export interface ShareResultInput {
  years: ChallengeYears;
  mode: TimingMode;
  nickname: string;
  tier: Tier;
  isWin: boolean;
  totalReturnPct: number;
  benchmarkReturnPct: number;
  finalCapitalKrw: number;
  cumulativeDays: number;
  roundsPlayed: number | null;
  tradesCount: number;
  winRatePct: number;
  avgWinHold: number;
  avgLossHold: number;
  rank: number | null;
  totalPlayers: number | null;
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

function indexOfCode<T extends string | number>(codes: readonly T[], value: T): number {
  const index = codes.indexOf(value);
  return index < 0 ? 0 : index;
}

/** UTF-8 문자열 → Base64URL (브라우저·Node·Edge 어디서나 동작하도록 직접 구현). */
function textToBase64Url(text: string): string {
  const bytes: number[] = [];
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0;
    if (code <= 0x7f) {
      bytes.push(code);
    } else if (code <= 0x7ff) {
      bytes.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
    } else if (code <= 0xffff) {
      bytes.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f));
    } else {
      const cp = code - 0x10000;
      bytes.push(
        0xf0 | (cp >> 18),
        0x80 | ((cp >> 12) & 0x3f),
        0x80 | ((cp >> 6) & 0x3f),
        0x80 | (cp & 0x3f),
      );
    }
  }

  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i];
    const b = i + 1 < bytes.length ? bytes[i + 1] : -1;
    const c = i + 2 < bytes.length ? bytes[i + 2] : -1;
    out += B64[a >> 2];
    out += B64[((a & 0x03) << 4) | (b < 0 ? 0 : b >> 4)];
    if (b < 0) break;
    out += B64[((b & 0x0f) << 2) | (c < 0 ? 0 : c >> 6)];
    if (c < 0) break;
    out += B64[c & 0x3f];
  }
  return out;
}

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
      const cp =
        ((a & 0x07) << 18) | ((b & 0x3f) << 12) | ((c & 0x3f) << 6) | (d & 0x3f);
      const adjusted = cp - 0x10000;
      out += String.fromCharCode(0xd800 + (adjusted >> 10), 0xdc00 + (adjusted & 0x3ff));
      i += 4;
    } else {
      return null;
    }
  }
  return out;
}

function toBase36(value: number): string {
  const rounded = Math.round(value);
  return rounded < 0 ? `-${(-rounded).toString(36)}` : rounded.toString(36);
}

function fromBase36(token: string): number | null {
  if (!/^-?[0-9a-z]+$/.test(token)) return null;
  const value = Number.parseInt(token, 36);
  return Number.isFinite(value) ? value : null;
}

/** 보유일 비율로 매매 성향 태그·설명을 복원한다. analytics.dispositionOf와 같은 규칙. */
export function dispositionFromHold(
  tradesCount: number,
  winRatePct: number,
  avgWinHold: number,
  avgLossHold: number,
): { tag: string; message: string } {
  const winTrades = Math.round((tradesCount * winRatePct) / 100);
  const lossTrades = Math.max(0, tradesCount - winTrades);
  const lossDays = Math.round(avgLossHold);
  if (tradesCount <= 0) {
    return { tag: ARCHETYPE_TAGS[0], message: "매수 없이 관망으로 완주했어요." };
  }
  if (winTrades <= 0) {
    return {
      tag: ARCHETYPE_TAGS[1],
      message: `익절 거래가 없었어요. 손절은 평균 ${lossDays}일 버텼어요.`,
    };
  }
  if (lossTrades <= 0) {
    return { tag: ARCHETYPE_TAGS[2], message: "손절 없이 모든 거래를 수익으로 마쳤어요." };
  }
  const ratio = avgLossHold / Math.max(avgWinHold, 0.5);
  if (ratio >= 1.5) {
    return {
      tag: ARCHETYPE_TAGS[3],
      message: "수익은 빨리 챙기고, 손실은 오래 버티는 편이에요.",
    };
  }
  if (ratio <= 0.7) {
    return {
      tag: ARCHETYPE_TAGS[4],
      message: "손실은 짧게 끊고, 수익은 길게 가져가는 편이에요.",
    };
  }
  return { tag: ARCHETYPE_TAGS[5], message: "익절과 손절의 보유 호흡이 균형 잡혀 있어요." };
}

function nullableCode(value: number | null): number {
  return value !== null && Number.isFinite(value) ? Math.max(0, Math.round(value)) : -1;
}

/** v2 토큰 생성. `2.<닉네임 Base64URL>.<고정순서 36진수 15개>` */
export function encodeShareResult(data: ShareResultInput): string {
  const nickname = normalizeNickname(data.nickname);
  const parts = [
    "2",
    textToBase64Url(nickname),
    String(indexOfCode(YEAR_CODES, data.years)),
    String(indexOfCode(MODE_CODES, data.mode)),
    String(indexOfCode(TIER_CODES, data.tier)),
    data.isWin ? "1" : "0",
    toBase36(clamp(Math.round(data.totalReturnPct * 100), -1_000_000, 1_000_000)),
    toBase36(clamp(Math.round(data.benchmarkReturnPct * 100), -1_000_000, 1_000_000)),
    toBase36(clamp(Math.round(data.finalCapitalKrw), 0, 1_000_000_000_000)),
    toBase36(clamp(Math.round(data.cumulativeDays), 0, 1_000_000)),
    toBase36(nullableCode(data.roundsPlayed)),
    toBase36(clamp(Math.round(data.tradesCount), 0, 1_000_000)),
    toBase36(clamp(Math.round(data.winRatePct), 0, 100)),
    toBase36(clamp(Math.round(data.avgWinHold), 0, 1_000_000)),
    toBase36(clamp(Math.round(data.avgLossHold), 0, 1_000_000)),
    toBase36(nullableCode(data.rank)),
    toBase36(nullableCode(data.totalPlayers)),
  ];
  return parts.join(".");
}

function decodeV2(token: string): SharedResult | null {
  const parts = token.split(".");
  if (parts.length !== 17 || parts[0] !== "2") return null;
  const nicknameText = base64UrlToText(parts[1]);
  if (nicknameText === null) return null;
  const codes = parts.slice(2).map(fromBase36);
  if (codes.some((value) => value === null)) return null;
  const [
    yi,
    mi,
    ti,
    win,
    rScaled,
    bScaled,
    capital,
    days,
    rounds,
    trades,
    winRate,
    winHold,
    lossHold,
    rank,
    totalPlayers,
  ] = codes as number[];

  if (yi < 0 || yi >= YEAR_CODES.length) return null;
  if (mi < 0 || mi >= MODE_CODES.length) return null;
  if (ti < 0 || ti >= TIER_CODES.length) return null;
  if (win !== 0 && win !== 1) return null;
  if (Math.abs(rScaled) > 1_000_000 || Math.abs(bScaled) > 1_000_000) return null;
  if (capital < 0 || capital > 1_000_000_000_000) return null;
  if (days < 0 || days > 1_000_000) return null;
  if (rounds < -1 || rounds > 1_000_000) return null;
  if (trades < 0 || trades > 1_000_000) return null;
  if (winRate < 0 || winRate > 100) return null;
  if (winHold < 0 || winHold > 1_000_000 || lossHold < 0 || lossHold > 1_000_000) return null;
  if (rank < -1 || rank > 1_000_000_000 || totalPlayers < -1 || totalPlayers > 1_000_000_000) {
    return null;
  }

  const totalReturnPct = roundTo(rScaled / 100, 2);
  const benchmarkReturnPct = roundTo(bScaled / 100, 2);
  const safeRank = rank >= 1 ? rank : null;
  const safeTotal = totalPlayers >= 1 ? totalPlayers : null;
  const safeTrades = Math.round(trades);
  const safeWinRate = Math.round(winRate);
  const safeWinHold = Math.round(winHold);
  const safeLossHold = Math.round(lossHold);
  const disposition = dispositionFromHold(safeTrades, safeWinRate, safeWinHold, safeLossHold);

  return {
    nickname: normalizeNickname(nicknameText),
    years: YEAR_CODES[yi],
    mode: MODE_CODES[mi],
    tier: TIER_CODES[ti],
    isWin: win === 1,
    totalReturnPct,
    benchmarkReturnPct,
    alphaPct: roundTo(totalReturnPct - benchmarkReturnPct, 2),
    finalCapitalKrw: capital,
    cumulativeDays: days,
    roundsPlayed: rounds >= 0 ? rounds : null,
    tradesCount: safeTrades,
    winRatePct: safeWinRate,
    avgWinHold: safeWinHold,
    avgLossHold: safeLossHold,
    dispositionTag: disposition.tag,
    dispositionMessage: disposition.message,
    rank: safeRank,
    totalPlayers: safeTotal,
    percentile:
      safeRank !== null && safeTotal !== null
        ? clamp(Math.round((safeRank / safeTotal) * 100), 1, 100)
        : null,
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
    if (typeof raw.m !== "string" || !MODE_CODES.includes(raw.m as TimingMode)) return null;
    if (typeof raw.t !== "string" || !TIER_CODES.includes(raw.t as Tier)) return null;
    if (raw.w !== 0 && raw.w !== 1) return null;
    if (
      !isFiniteNum(raw.r) ||
      !isFiniteNum(raw.b) ||
      !isFiniteNum(raw.a) ||
      !isFiniteNum(raw.c) ||
      !isFiniteNum(raw.d) ||
      !isFiniteNum(raw.tc) ||
      !isFiniteNum(raw.wr) ||
      !isFiniteNum(raw.wh) ||
      !isFiniteNum(raw.lh)
    ) {
      return null;
    }

    const totalReturnPct = roundTo(raw.r, 2);
    const benchmarkReturnPct = roundTo(raw.b, 2);
    const rounds = isFiniteNum(raw.rp) ? Math.max(0, Math.round(raw.rp)) : null;
    const trades = Math.max(0, Math.round(raw.tc));
    const winRate = clamp(Math.round(raw.wr), 0, 100);
    const winHold = Math.max(0, Math.round(raw.wh));
    const lossHold = Math.max(0, Math.round(raw.lh));
    const disposition = dispositionFromHold(trades, winRate, winHold, lossHold);
    const rank = isFiniteNum(raw.rk) ? Math.max(1, Math.round(raw.rk)) : null;
    const totalPlayers = isFiniteNum(raw.tot) ? Math.max(1, Math.round(raw.tot)) : null;
    const storedPercentile = isFiniteNum(raw.pct) ? clamp(Math.round(raw.pct), 0, 100) : null;

    return {
      nickname: normalizeNickname(raw.n),
      years: raw.y as ChallengeYears,
      mode: raw.m as TimingMode,
      tier: raw.t as Tier,
      isWin: raw.w === 1,
      totalReturnPct,
      benchmarkReturnPct,
      alphaPct: roundTo(raw.a, 2),
      finalCapitalKrw: Math.max(0, Math.round(raw.c)),
      cumulativeDays: Math.max(0, Math.round(raw.d)),
      roundsPlayed: rounds,
      tradesCount: trades,
      winRatePct: winRate,
      avgWinHold: winHold,
      avgLossHold: lossHold,
      dispositionTag: disposition.tag,
      dispositionMessage: disposition.message,
      rank,
      totalPlayers,
      percentile:
        storedPercentile ??
        (rank !== null && totalPlayers !== null
          ? clamp(Math.round((rank / totalPlayers) * 100), 1, 100)
          : null),
    };
  } catch {
    return null;
  }
}

/** v2 토큰을 우선 시도하고, 실패하면 예전 v1 토큰으로 폴백한다. */
export function decodeSharedResult(token: string | null | undefined): SharedResult | null {
  if (!token || typeof token !== "string") return null;
  if (token.startsWith("2.")) return decodeV2(token);
  return decodeV1(token);
}
