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

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${baseUrl}${path}`, {
      ...init,
      headers: { "Content-Type": "application/json", ...init?.headers },
    });
  } catch {
    throw new Error("서버에 연결하지 못했어요. 잠시 뒤에 다시 시도해 주세요.");
  }

  if (!response.ok) {
    let detail = "";
    try {
      const body = (await response.json()) as { detail?: string };
      detail = body.detail ?? "";
    } catch {
      // 오류 응답에 본문이 없을 수도 있어요.
    }
    throw new Error(detail || "잠시 연결이 어려워요. 조금 뒤에 다시 시도해 주세요.");
  }

  return (await response.json()) as T;
}

/** 최종 승패 비교 기준: S&P 500 10년 가격 상승률. */
export function fetchBenchmark(): Promise<BenchmarkInfo> {
  return request<BenchmarkInfo>("/api/timing/benchmark");
}

export function createRound(
  interval: Interval,
  capitalKrw?: number,
  mode?: TimingMode
): Promise<RoundCreated> {
  return request<RoundCreated>("/api/timing/rounds", {
    method: "POST",
    body: JSON.stringify({
      interval,
      ...(mode !== undefined ? { mode } : {}),
      ...(capitalKrw !== undefined ? { capital_krw: capitalKrw } : {}),
    }),
  });
}

export function viewRound(roundId: string): Promise<ViewResponse> {
  return request<ViewResponse>(`/api/timing/rounds/${encodeURIComponent(roundId)}/view`);
}

/** 수동 모드에서 다음 봉을 한 개 직접 진행한다. */
export function advanceRound(roundId: string): Promise<ViewResponse> {
  return request<ViewResponse>(`/api/timing/rounds/${encodeURIComponent(roundId)}/advance`, {
    method: "POST",
  });
}

export function decide(roundId: string, action: UserAction): Promise<ViewResponse> {
  return request<ViewResponse>(`/api/timing/rounds/${encodeURIComponent(roundId)}/decision`, {
    method: "POST",
    body: JSON.stringify({ action }),
  });
}

