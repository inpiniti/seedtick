import { t } from "./i18n";
import type {
  BenchmarkInfo,
  BenchmarksResponse,
  ChallengeYears,
  FeedbackRequest,
  FeedbackResponse,
  GameSession,
  Interval,
  LeaderboardPeriod,
  LivePaperStatus,
  LeaderboardResponse,
  MyProfileResponse,
  NicknameCheckResponse,
  NicknameRecoveryResponse,
  PlayerStatsResponse,
  RecordResponse,
  RoundCreated,
  TierLeaderboardResponse,
  TimingMode,
  UserAction,
  ViewResponse,
} from "./types";

const ANALYZER_URL = "https://younginpiniti-coin-bridge.hf.space";

const configured = import.meta.env.VITE_ANALYZER_URL;
const baseUrl = String(configured || ANALYZER_URL).replace(/\/+$/, "");

type RequestOptions = {
  /** 네트워크 오류·타임아웃·5xx·429처럼 일시적인 실패에 재시도할 횟수. */
  retries?: number;
  /** 시도별 타임아웃(ms). 응답이 오지 않아 화면이 멈추지 않게 한다. */
  timeoutMs?: number;
};

const DEFAULT_TIMEOUT_MS = 15_000;
const BACKOFF_MS = [400, 900, 1_800];
// 오류 문구는 표시 시점의 언어로 만들되, API 계층 밖에서도 재번역할 수 있게 i18n을 거친다.
const networkError = (): string => t("error.network");
const serverError = (): string => t("error.server");

const sleep = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    window.setTimeout(resolve, ms);
  });

/** 서버가 내려주는 구조화 오류 코드. 라운드 소실/세션 만료를 구분해 복구 UX를 정한다. */
export type ApiErrorCode =
  | "ROUND_NOT_FOUND"
  | "ROUND_ALREADY_ENDED"
  | "SESSION_EXPIRED"
  | "UNKNOWN";

export class ApiError extends Error {
  readonly status: number;
  readonly code: ApiErrorCode;

  constructor(message: string, status: number, code: ApiErrorCode) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
  }
}

export function isRoundLost(error: unknown): boolean {
  return error instanceof ApiError && (error.code === "ROUND_NOT_FOUND" || error.status === 404);
}

export function isRoundAlreadyEnded(error: unknown): boolean {
  return error instanceof ApiError && error.code === "ROUND_ALREADY_ENDED";
}

export function isSessionExpired(error: unknown): boolean {
  return error instanceof ApiError && error.code === "SESSION_EXPIRED";
}

function isRetryableStatus(status: number): boolean {
  return status === 408 || status === 429 || status >= 500;
}

function codeOf(raw: string | undefined, status: number): ApiErrorCode {
  if (raw === "ROUND_NOT_FOUND" || status === 404) return "ROUND_NOT_FOUND";
  if (raw === "ROUND_ALREADY_ENDED") return "ROUND_ALREADY_ENDED";
  if (raw === "SESSION_EXPIRED") return "SESSION_EXPIRED";
  return "UNKNOWN";
}

async function readError(response: Response): Promise<{ message: string; code: ApiErrorCode }> {
  try {
    const body = (await response.json()) as { detail?: string | { message?: string }; code?: string };
    const detail = typeof body.detail === "string" ? body.detail : body.detail?.message ?? "";
    return { message: detail || serverError(), code: codeOf(body.code, response.status) };
  } catch {
    // 오류 응답에 본문이 없을 수도 있어요.
    return { message: serverError(), code: codeOf(undefined, response.status) };
  }
}

async function request<T>(
  path: string,
  init?: RequestInit,
  { retries = 0, timeoutMs = DEFAULT_TIMEOUT_MS }: RequestOptions = {},
): Promise<T> {
  let lastError = new Error(serverError());

  for (let attempt = 0; attempt <= retries; attempt += 1) {
    const controller = new AbortController();
    const timeoutId = window.setTimeout(() => controller.abort(), timeoutMs);
    let failure: Error | null = null;
    let retryable = true;

    try {
      const response = await fetch(`${baseUrl}${path}`, {
        ...init,
        signal: controller.signal,
        headers: { "Content-Type": "application/json", ...init?.headers },
      });

      if (response.ok) {
        try {
          return (await response.json()) as T;
        } catch {
          failure = new Error(t("error.badResponse"));
        }
      } else {
        const { message, code } = await readError(response);
        failure = new ApiError(message || serverError(), response.status, code);
        retryable = isRetryableStatus(response.status);
      }
    } catch {
      // 타임아웃(abort)과 네트워크 끊김 모두 잠시 뒤 다시 시도할 수 있는 실패다.
      failure = new Error(networkError());
    } finally {
      window.clearTimeout(timeoutId);
    }

    lastError = failure ?? new Error(serverError());
    if (!retryable || attempt === retries) break;
    await sleep(BACKOFF_MS[Math.min(attempt, BACKOFF_MS.length - 1)]);
  }

  throw lastError;
}

/** 최종 승패 비교 기준: S&P 500 10년 가격 상승률. */
export function fetchBenchmark(): Promise<BenchmarkInfo> {
  return request<BenchmarkInfo>("/api/timing/benchmark", undefined, {
    retries: 2,
    timeoutMs: 10_000,
  });
}

export function fetchBenchmarks(): Promise<BenchmarksResponse> {
  return request<BenchmarksResponse>("/api/timing/benchmarks", undefined, {
    retries: 2,
    timeoutMs: 10_000,
  });
}

/** 무로그인 챌린지 세션 시작 (서버가 상태를 HMAC 서명해 토큰을 발급한다). */
export function startGame(
  years: ChallengeYears,
  mode: TimingMode,
  clientId?: string,
): Promise<GameSession> {
  return request<GameSession>(
    "/api/timing/games",
    {
      method: "POST",
      body: JSON.stringify({
        challenge_years: years,
        mode,
        ...(clientId ? { client_id: clientId } : {}),
      }),
    },
    { timeoutMs: 12_000 },
  );
}

export function createRound(
  interval: Interval,
  capitalKrw?: number,
  mode?: TimingMode,
  gameToken?: string,
): Promise<RoundCreated> {
  return request<RoundCreated>(
    "/api/timing/rounds",
    {
      method: "POST",
      body: JSON.stringify({
        interval,
        ...(mode !== undefined ? { mode } : {}),
        ...(capitalKrw !== undefined ? { capital_krw: capitalKrw } : {}),
        ...(gameToken !== undefined ? { game_token: gameToken } : {}),
      }),
    },
    { retries: 2, timeoutMs: 15_000 },
  );
}

export function viewRound(roundId: string): Promise<ViewResponse> {
  return request<ViewResponse>(`/api/timing/rounds/${encodeURIComponent(roundId)}/view`, undefined, {
    retries: 1,
    timeoutMs: 8_000,
  });
}

/** 수동 모드에서 다음 봉을 한 개 직접 진행한다. 중복 진행을 막기 위해 자동 재시도하지 않는다. */
export function advanceRound(roundId: string): Promise<ViewResponse> {
  return request<ViewResponse>(`/api/timing/rounds/${encodeURIComponent(roundId)}/advance`, {
    method: "POST",
  }, { timeoutMs: 12_000 });
}

/** 자동 진행 시계 정지/재개. 같은 요청이 두 번 실행되지 않도록 재시도하지 않는다. */
export function setRoundPaused(roundId: string, paused: boolean): Promise<ViewResponse> {
  return request<ViewResponse>(
    `/api/timing/rounds/${encodeURIComponent(roundId)}/pause`,
    {
      method: "POST",
      body: JSON.stringify({ paused }),
    },
    { timeoutMs: 12_000 },
  );
}

/**
 * 매수·매도·패스. 같은 요청이 두 번 실행되지 않도록 자동 재시도는 하지 않는다.
 * elapsedBars는 클릭 시점에 차트에 그려져 있던 봉의 경과 개수다. 서버가 도착 시점
 * 허용 봉보다 최대 2봉까지만 되감아 체결하므로, 비행 시간에 봉이 넘어가도 체감이 밀리지 않는다.
 */
export function decide(
  roundId: string,
  action: UserAction,
  elapsedBars?: number,
): Promise<ViewResponse> {
  return request<ViewResponse>(`/api/timing/rounds/${encodeURIComponent(roundId)}/decision`, {
    method: "POST",
    body: JSON.stringify({
      action,
      ...(elapsedBars !== undefined ? { elapsed_bars: elapsedBars } : {}),
    }),
  }, { timeoutMs: 12_000 });
}

/**
 * AI 플레이어 한 걸음: 서버 모델이 보이는 봉만으로 매수·매도·대기를 판단해 체결까지 처리한다.
 * 결정성 요청이라 자동 재시도하지 않는다 (서버 상태로 중복 매수가 막히긴 하지만 이중 실행 방지).
 * 타임아웃은 LLM 감사 게이트 예산(기본·상한 60초, HF Space 변수로 설정)에 맞춰 60초로 둔다.
 * 실측은 성공 15~17초·게이트웨이 중단 약 19초라 예산을 끝까지 쓰는 경우는 드물고,
 * 후보 봉에서만 감사가 걸리므로 평소 응답은 이보다 훨씬 빠르다.
 */
export function aiStep(roundId: string): Promise<ViewResponse> {
  return request<ViewResponse>(`/api/timing/rounds/${encodeURIComponent(roundId)}/ai-step`, {
    method: "POST",
  }, { timeoutMs: 60_000 });
}

/** 실전 데이터 섀도 모의투자 상태(가상자본·포지션·최근 매매). */
export function fetchLivePaperStatus(): Promise<LivePaperStatus> {
  return request<LivePaperStatus>("/api/livepaper/status", undefined, {
    retries: 1,
    timeoutMs: 8_000,
  });
}

/** 완주 기록 자동 등록. 승·패 모두 저장되고 서명된 토큰만 인정된다. */
export function saveRecord(gameToken: string, nickname: string): Promise<RecordResponse> {
  return request<RecordResponse>(
    "/api/timing/records",
    {
      method: "POST",
      body: JSON.stringify({ game_token: gameToken, nickname }),
    },
    { retries: 1, timeoutMs: 12_000 },
  );
}

/** 결과 화면에서 닉네임만 바로 수정한다. */
export function updateNickname(
  gameId: string,
  gameToken: string,
  nickname: string,
): Promise<RecordResponse> {
  return request<RecordResponse>(
    `/api/timing/records/${encodeURIComponent(gameId)}`,
    {
      method: "PATCH",
      body: JSON.stringify({ game_token: gameToken, nickname }),
    },
    { timeoutMs: 12_000 },
  );
}

export function fetchLeaderboard(
  years: ChallengeYears,
  period: LeaderboardPeriod,
  gameId?: string | null,
): Promise<LeaderboardResponse> {
  const params = new URLSearchParams({ years: String(years), period });
  if (gameId) params.set("game_id", gameId);
  return request<LeaderboardResponse>(`/api/timing/leaderboard?${params.toString()}`, undefined, {
    retries: 1,
    timeoutMs: 12_000,
  });
}

/** 닉네임별 공개 통계. 로그인 없이 누구나 조회할 수 있다. */
export function fetchPlayerStats(nickname: string, years?: ChallengeYears | null): Promise<PlayerStatsResponse> {
  const params = new URLSearchParams();
  if (years) params.set("years", String(years));
  const query = params.toString();
  const suffix = query ? `?${query}` : "";
  return request<PlayerStatsResponse>(
    `/api/timing/players/${encodeURIComponent(nickname)}${suffix}`,
    undefined,
    { retries: 1, timeoutMs: 15_000 },
  );
}

// ── 누적 티어 API ─────────────────────────────────────────────────
export function fetchMyRankProfile(clientId: string): Promise<MyProfileResponse> {
  const params = new URLSearchParams({ client_id: clientId });
  return request<MyProfileResponse>(`/api/timing/rank/me?${params.toString()}`, undefined, {
    retries: 1,
    timeoutMs: 8_000,
  });
}

export function fetchTierLeaderboard(
  clientId?: string | null,
  limit = 100,
): Promise<TierLeaderboardResponse> {
  const params = new URLSearchParams({ limit: String(limit) });
  if (clientId) params.set("client_id", clientId);
  return request<TierLeaderboardResponse>(
    `/api/timing/rank/leaderboard?${params.toString()}`,
    undefined,
    { retries: 1, timeoutMs: 12_000 },
  );
}

export function checkNickname(
  nickname: string,
  clientId?: string | null,
): Promise<NicknameCheckResponse> {
  const params = new URLSearchParams({ nickname });
  if (clientId) params.set("client_id", clientId);
  return request<NicknameCheckResponse>(
    `/api/timing/nickname/check?${params.toString()}`,
    undefined,
    { timeoutMs: 8_000 },
  );
}

export function recoverNickname(
  nickname: string,
  recoveryCode: string,
  clientId: string,
): Promise<NicknameRecoveryResponse> {
  return request<NicknameRecoveryResponse>(
    "/api/timing/nickname/recover",
    {
      method: "POST",
      body: JSON.stringify({
        nickname,
        recovery_code: recoveryCode,
        client_id: clientId,
      }),
    },
    { timeoutMs: 10_000 },
  );
}

/** 개발자 피드백 전송. 메일이 중복 발송되지 않도록 자동 재시도하지 않는다. */
export function sendFeedback(payload: FeedbackRequest): Promise<FeedbackResponse> {
  return request<FeedbackResponse>(
    "/api/timing/feedback",
    {
      method: "POST",
      body: JSON.stringify(payload),
    },
    { timeoutMs: 12_000 },
  );
}

