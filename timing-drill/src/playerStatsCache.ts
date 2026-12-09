import type { ChallengeYears, PlayerStatsResponse } from "./types";

/**
 * 공개 통계 조회를 이 기기에 캐시한다.
 * 첫 조회만 서버에서 가져오고, 이후 진입은 캐시를 바로 보여준다.
 * 내 게임이 끝나 기록이 저장되면 버전이 올라가고, 통계 화면은 그때만
 * 백그라운드로 다시 조회해 조용히 최신화한다.
 */
export interface PlayerStatsCacheEntry {
  /** 이 항목을 저장했을 때의 통계 버전. */
  version: number;
  fetchedAt: number;
  data: PlayerStatsResponse;
}

const VERSION_KEY = "timing-drill:v1:stats-version";
const ENTRY_PREFIX = "timing-drill:v1:player-stats:";

function entryKey(nickname: string, years: ChallengeYears | null): string {
  return `${ENTRY_PREFIX}${encodeURIComponent(nickname)}:${years ?? "all"}`;
}

export function getStatsVersion(): number {
  try {
    const value = Number(window.localStorage.getItem(VERSION_KEY));
    return Number.isFinite(value) && value > 0 ? value : 0;
  } catch {
    return 0;
  }
}

/** 기록 저장·닉네임 연결처럼 내 통계를 바꾸는 일이 끝났을 때 호출한다. */
export function bumpStatsVersion(): void {
  try {
    window.localStorage.setItem(VERSION_KEY, String(getStatsVersion() + 1));
  } catch {
    // 저장할 수 없는 환경에서는 버전 없이 조회만 한다.
  }
}

export function readPlayerStatsCache(
  nickname: string,
  years: ChallengeYears | null,
): PlayerStatsCacheEntry | null {
  try {
    const raw = window.localStorage.getItem(entryKey(nickname, years));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PlayerStatsCacheEntry>;
    if (!parsed.data || typeof parsed.version !== "number") return null;
    return {
      version: parsed.version,
      fetchedAt: typeof parsed.fetchedAt === "number" ? parsed.fetchedAt : 0,
      data: parsed.data,
    };
  } catch {
    return null;
  }
}

export function writePlayerStatsCache(
  nickname: string,
  years: ChallengeYears | null,
  data: PlayerStatsResponse,
): void {
  try {
    const entry: PlayerStatsCacheEntry = {
      version: getStatsVersion(),
      fetchedAt: Date.now(),
      data,
    };
    window.localStorage.setItem(entryKey(nickname, years), JSON.stringify(entry));
  } catch {
    // 저장 공간이 부족하거나 개인 정보 보호 모드에서는 캐시 없이 조회만 한다.
  }
}
