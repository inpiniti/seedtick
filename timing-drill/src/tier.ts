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
