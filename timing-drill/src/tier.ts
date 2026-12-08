import type { ChallengeYears, Tier } from "./types";

export const TIERS: readonly Tier[] = [
  "챌린저",
  "마스터",
  "다이아몬드",
  "플래티넘",
  "골드",
  "실버",
  "브론즈",
];

/** 서버 누적 티어 구간. 레이팅 0부터 시작한다. */
export const TIER_FLOORS: Record<Tier, number> = {
  브론즈: 0,
  실버: 100,
  골드: 200,
  플래티넘: 300,
  다이아몬드: 400,
  마스터: 500,
  챌린저: 700,
};

export const TIER_CEILINGS: Record<Tier, number | null> = {
  브론즈: 99,
  실버: 199,
  골드: 299,
  플래티넘: 399,
  다이아몬드: 499,
  마스터: 699,
  챌린저: null,
};

/** 서버와 같은 디폴트 닉네임 목록. 이 이름으로는 누적 티어가 쌓이지 않는다. */
export const DEFAULT_NICKNAMES: readonly string[] = ["아무개", "홍길동", "익명", "게스트"];

export function isDefaultNickname(nickname: string | null | undefined): boolean {
  const name = (nickname ?? "").trim().toLocaleLowerCase("ko-KR");
  return !name || DEFAULT_NICKNAMES.some((item) => item.toLocaleLowerCase("ko-KR") === name);
}

/** 현재 티어 안에서 다음 티어까지의 진행률(0~100). */
export function lpProgressPct(lpInTier: number, lpToNext: number | null): number {
  if (lpToNext === null) return 100;
  const span = Math.max(1, lpInTier + lpToNext);
  return Math.max(0, Math.min(100, (lpInTier / span) * 100));
}

/** 서버 티어 산정과 같은 규칙. 기록 저장 전에도 결과 카드에 티어를 바로 보여준다. */
export function tierOf(
  totalReturnPct: number,
  benchmarkReturnPct: number,
  years: ChallengeYears,
): Tier {
  if (totalReturnPct > benchmarkReturnPct) {
    const cagr = (pct: number) =>
      1 + pct / 100 <= 0 ? -1 : Math.pow(1 + pct / 100, 1 / years) - 1;
    const mine = cagr(totalReturnPct);
    const bench = cagr(benchmarkReturnPct);
    const excess = (mine - bench) * 100;
    if (excess >= 15) return "챌린저";
    if (excess >= 8) return "마스터";
    if (excess >= 3) return "다이아몬드";
    return "플래티넘";
  }
  if (totalReturnPct >= 0) return "골드";
  if (totalReturnPct >= -30) return "실버";
  return "브론즈";
}

export function tierClass(tier: Tier): string {
  return `tier-${TIERS.indexOf(tier)}`;
}

export function targetDays(years: ChallengeYears): number {
  return years * 250;
}
