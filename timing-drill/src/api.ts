import type { RoundCreated, UserAction, ViewResponse } from "./types";

const DEV_ANALYZER_URL = "http://localhost:8000";
const DEPLOYED_ANALYZER_URL = "https://younginpiniti-coin-bridge.hf.space";

const configured = import.meta.env.VITE_ANALYZER_URL;
const baseUrl = String(
  configured || (import.meta.env.DEV ? DEV_ANALYZER_URL : DEPLOYED_ANALYZER_URL),
).replace(/\/+$/, "");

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

export function createRound(): Promise<RoundCreated> {
  return request<RoundCreated>("/api/timing/rounds", { method: "POST" });
}

export function viewRound(roundId: string): Promise<ViewResponse> {
  return request<ViewResponse>(`/api/timing/rounds/${encodeURIComponent(roundId)}/view`);
}

export function decide(roundId: string, action: UserAction): Promise<ViewResponse> {
  return request<ViewResponse>(`/api/timing/rounds/${encodeURIComponent(roundId)}/decision`, {
    method: "POST",
    body: JSON.stringify({ action }),
  });
}

