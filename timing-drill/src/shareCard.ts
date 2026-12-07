import type { DispositionInsight, EquityPoint } from "./analytics";
import { archetypePageUrl } from "./archetypes";
import type { ChallengeYears, Tier, TimingMode } from "./types";

export interface ShareCardData {
  years: ChallengeYears;
  mode: TimingMode;
  nickname: string;
  tier: Tier;
  isWin: boolean;
  totalReturnPct: number;
  benchmarkReturnPct: number;
  alphaPct: number;
  finalCapitalKrw: number;
  cumulativeDays: number;
  roundsPlayed: number | null;
  equityCurve: EquityPoint[];
  mddPct: number;
  tradesCount: number;
  winRatePct: number;
  rank: number | null;
  totalPlayers: number | null;
  percentile: number | null;
  disposition: DispositionInsight;
  siteUrl: string;
}

/** 공유 링크 쿼리(`?s=`)에 담는 플레이 기록 스키마. */
export interface SharePayloadV1 {
  v: 1;
  n: string;
  y: ChallengeYears;
  m: TimingMode;
  t: Tier;
  w: 0 | 1;
  r: number;
  b: number;
  a: number;
  c: number;
  d: number;
  rp: number | null;
  tc: number;
  wr: number;
  mdd: number;
  wh: number;
  lh: number;
  rk: number | null;
  tot: number | null;
  pct: number | null;
  ec: [number, number][];
}

/** 카드 하단·공유 링크에 쓰는 서비스 주소. 로컬에서는 접속 주소 대신 배포 주소를 쓴다. */
export const SHARE_SITE_URL = "https://timing-drill.vercel.app";

export const MODE_LABELS: Record<TimingMode, string> = {
  "1s": "1초",
  "3s": "3초",
  "5s": "5초",
  manual: "수동",
};

const VALID_YEARS = new Set<number>([1, 3, 5, 10]);
const VALID_MODES = new Set<string>(["1s", "3s", "5s", "manual"]);
const VALID_TIERS = new Set<string>([
  "챌린저",
  "마스터",
  "다이아몬드",
  "플래티넘",
  "골드",
  "실버",
  "브론즈",
]);
const MAX_EQUITY_POINTS = 24;

function roundTo(value: number, digits: number): number {
  if (!Number.isFinite(value)) return 0;
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

function downsampleEquityCurve(points: EquityPoint[]): [number, number][] {
  if (points.length === 0) return [];
  const clean = points
    .filter((point) => Number.isFinite(point.day) && Number.isFinite(point.returnPct))
    .map<[number, number]>((point) => [Math.max(0, Math.round(point.day)), roundTo(point.returnPct, 2)]);
  if (clean.length <= MAX_EQUITY_POINTS) return clean;

  const sampled: [number, number][] = [];
  const lastIdx = clean.length - 1;
  let prevPicked = -1;
  for (let i = 0; i < MAX_EQUITY_POINTS; i += 1) {
    const idx = Math.round((i * lastIdx) / (MAX_EQUITY_POINTS - 1));
    if (idx !== prevPicked) {
      sampled.push(clean[idx]);
      prevPicked = idx;
    }
  }
  return sampled;
}

function encodeBase64Url(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = "";
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function decodeBase64Url(token: string): string | null {
  if (!/^[A-Za-z0-9_-]+$/.test(token)) return null;
  const padded = token.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((token.length + 3) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new TextDecoder().decode(bytes);
}

/** 플레이 결과 데이터를 UTF-8 안전 Base64URL 토큰으로 직렬화한다. */
export function encodeSharePayload(data: ShareCardData): string {
  const nickname = (data.nickname.trim() || "아무개").slice(0, 12);
  const payload: SharePayloadV1 = {
    v: 1,
    n: nickname,
    y: data.years,
    m: data.mode,
    t: data.tier,
    w: data.isWin ? 1 : 0,
    r: roundTo(data.totalReturnPct, 2),
    b: roundTo(data.benchmarkReturnPct, 2),
    a: roundTo(data.alphaPct, 2),
    c: Math.max(0, Math.round(data.finalCapitalKrw)),
    d: Math.max(0, Math.round(data.cumulativeDays)),
    rp: data.roundsPlayed !== null && Number.isFinite(data.roundsPlayed) ? Math.max(0, Math.round(data.roundsPlayed)) : null,
    tc: Math.max(0, Math.round(data.tradesCount)),
    wr: Math.max(0, Math.min(100, Math.round(data.winRatePct))),
    mdd: Math.max(0, roundTo(data.mddPct, 1)),
    wh: Math.max(0, Math.round(data.disposition.avgWinHold)),
    lh: Math.max(0, Math.round(data.disposition.avgLossHold)),
    rk: data.rank !== null && Number.isFinite(data.rank) ? Math.max(1, Math.round(data.rank)) : null,
    tot: data.totalPlayers !== null && Number.isFinite(data.totalPlayers) ? Math.max(1, Math.round(data.totalPlayers)) : null,
    pct: data.percentile !== null && Number.isFinite(data.percentile) ? Math.max(0, Math.min(100, Math.round(data.percentile))) : null,
    ec: downsampleEquityCurve(data.equityCurve),
  };
  return encodeBase64Url(JSON.stringify(payload));
}

function isFiniteNum(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

/** 공유 토큰 검증·복원. 형식이 잘못되면 null을 반환한다. */
export function decodeSharePayload(token: string): SharePayloadV1 | null {
  try {
    const rawText = decodeBase64Url(token);
    if (!rawText) return null;
    const raw = JSON.parse(rawText) as Record<string, unknown>;
    if (!raw || typeof raw !== "object" || raw.v !== 1) return null;
    if (typeof raw.n !== "string" || typeof raw.y !== "number" || !VALID_YEARS.has(raw.y)) return null;
    if (typeof raw.m !== "string" || !VALID_MODES.has(raw.m)) return null;
    if (typeof raw.t !== "string" || !VALID_TIERS.has(raw.t)) return null;
    if (raw.w !== 0 && raw.w !== 1) return null;
    if (
      !isFiniteNum(raw.r) ||
      !isFiniteNum(raw.b) ||
      !isFiniteNum(raw.a) ||
      !isFiniteNum(raw.c) ||
      !isFiniteNum(raw.d) ||
      !isFiniteNum(raw.tc) ||
      !isFiniteNum(raw.wr) ||
      !isFiniteNum(raw.mdd) ||
      !isFiniteNum(raw.wh) ||
      !isFiniteNum(raw.lh)
    ) {
      return null;
    }
    const ec: [number, number][] = Array.isArray(raw.ec)
      ? raw.ec
          .filter(
            (pt): pt is [number, number] =>
              Array.isArray(pt) && pt.length >= 2 && isFiniteNum(pt[0]) && isFiniteNum(pt[1]),
          )
          .slice(0, MAX_EQUITY_POINTS)
          .map(([day, ret]) => [Math.max(0, Math.round(day)), roundTo(ret, 2)])
      : [];

    return {
      v: 1,
      n: (raw.n.trim() || "아무개").slice(0, 12),
      y: raw.y as ChallengeYears,
      m: raw.m as TimingMode,
      t: raw.t as Tier,
      w: raw.w,
      r: roundTo(raw.r, 2),
      b: roundTo(raw.b, 2),
      a: roundTo(raw.a, 2),
      c: Math.max(0, Math.round(raw.c)),
      d: Math.max(0, Math.round(raw.d)),
      rp: isFiniteNum(raw.rp) ? Math.max(0, Math.round(raw.rp)) : null,
      tc: Math.max(0, Math.round(raw.tc)),
      wr: Math.max(0, Math.min(100, Math.round(raw.wr))),
      mdd: Math.max(0, roundTo(raw.mdd, 1)),
      wh: Math.max(0, Math.round(raw.wh)),
      lh: Math.max(0, Math.round(raw.lh)),
      rk: isFiniteNum(raw.rk) ? Math.max(1, Math.round(raw.rk)) : null,
      tot: isFiniteNum(raw.tot) ? Math.max(1, Math.round(raw.tot)) : null,
      pct: isFiniteNum(raw.pct) ? Math.max(0, Math.min(100, Math.round(raw.pct))) : null,
      ec,
    };
  } catch {
    return null;
  }
}

/** 성향 페이지에 내 플레이 기록을 담은 공유 URL을 만든다. */
export function buildShareUrl(data: ShareCardData): string {
  const baseUrl = archetypePageUrl(data.disposition.tag);
  const token = encodeSharePayload(data);
  return `${baseUrl}?s=${token}`;
}
