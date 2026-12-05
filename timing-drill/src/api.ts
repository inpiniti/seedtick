import type {
  BenchmarkInfo,
  Interval,
  RoundCreated,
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
const NETWORK_ERROR = "서버에 연결하지 못했어요. 잠시 뒤에 다시 시도해 주세요.";
const SERVER_ERROR = "잠시 연결이 어려워요. 조금 뒤에 다시 시도해 주세요.";

const sleep = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    window.setTimeout(resolve, ms);
  });

function isRetryableStatus(status: number): boolean {
  return status === 408 || status === 429 || status >= 500;
}

async function readDetail(response: Response): Promise<string> {
  try {
    const body = (await response.json()) as { detail?: string };
    return body.detail ?? "";
  } catch {
    // 오류 응답에 본문이 없을 수도 있어요.
    return "";
  }
}

async function request<T>(
  path: string,
  init?: RequestInit,
  { retries = 0, timeoutMs = DEFAULT_TIMEOUT_MS }: RequestOptions = {},
): Promise<T> {
  let lastError = new Error(SERVER_ERROR);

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
          failure = new Error("서버 응답을 읽지 못했어요. 잠시 뒤에 다시 시도해 주세요.");
        }
      } else {
        const detail = await readDetail(response);
        failure = new Error(detail || SERVER_ERROR);
        retryable = isRetryableStatus(response.status);
      }
    } catch {
      // 타임아웃(abort)과 네트워크 끊김 모두 잠시 뒤 다시 시도할 수 있는 실패다.
      failure = new Error(NETWORK_ERROR);
    } finally {
      window.clearTimeout(timeoutId);
    }

    lastError = failure ?? new Error(SERVER_ERROR);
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

export function createRound(
  interval: Interval,
  capitalKrw?: number,
  mode?: TimingMode
): Promise<RoundCreated> {
  return request<RoundCreated>(
    "/api/timing/rounds",
    {
      method: "POST",
      body: JSON.stringify({
        interval,
        ...(mode !== undefined ? { mode } : {}),
        ...(capitalKrw !== undefined ? { capital_krw: capitalKrw } : {}),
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

/** 매수·매도·패스. 같은 요청이 두 번 실행되지 않도록 자동 재시도는 하지 않는다. */
export function decide(roundId: string, action: UserAction): Promise<ViewResponse> {
  return request<ViewResponse>(`/api/timing/rounds/${encodeURIComponent(roundId)}/decision`, {
    method: "POST",
    body: JSON.stringify({ action }),
  }, { timeoutMs: 12_000 });
}

