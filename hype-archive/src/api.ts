import { DEMO_SNAPSHOT } from './demoData';
import type { SnapshotView } from './types';

// 조회는 api-gateway 공개 API(/hype/*)를 통한다. Supabase 키는 클라이언트에 두지 않는다.
// 게이트웨이가 닿지 않거나 하이프 DB가 아직 설정되지 않았으면(503) 데모 스냅샷으로 폴백하되,
// UI가 "실제 데이터가 아니라 데모"임을 설명할 수 있도록 게이트웨이 오류 정보를 함께 돌려준다.

const GATEWAY_URL = (
  (import.meta.env.VITE_API_GATEWAY_URL as string | undefined) ??
  'https://younginpiniti-api-gateway.hf.space'
).replace(/\/$/, '');

export const API_GATEWAY_URL = GATEWAY_URL;

/** 게이트웨이 호출 실패 요약. HTTP 응답이 없으면 status/code는 비어 있다. */
export interface GatewayErrorInfo {
  status?: number;
  code?: string;
  message: string;
}

export interface SnapshotDatesResult {
  dates: string[];
  demo: boolean;
  error?: GatewayErrorInfo;
}

export interface SnapshotBundle {
  snapshot: SnapshotView | null;
  previousRanks: Map<string, number>;
  demo: boolean;
  error?: GatewayErrorInfo;
}

interface GatewaySnapshotResponse extends Omit<SnapshotView, 'boards'> {
  boards: SnapshotView['boards'];
  previousRanks?: Record<string, number>;
}

async function fetchGateway(path: string): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    return await fetch(`${GATEWAY_URL}${path}`, { signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

function describeHttpError(status: number, code?: string, detail?: string): string {
  const head = code ? `HTTP ${status} · ${code}` : `HTTP ${status}`;
  if (!detail) return head;
  const trimmed = detail.length > 160 ? `${detail.slice(0, 157)}...` : detail;
  return `${head} · ${trimmed}`;
}

async function parseGatewayError(response: Response): Promise<GatewayErrorInfo> {
  let code: string | undefined;
  let detail: string | undefined;
  try {
    const body = (await response.json()) as {
      error?: { code?: unknown; message?: unknown } | string;
      message?: unknown;
    };
    if (typeof body.error === 'string') {
      detail = body.error;
    } else if (body.error && typeof body.error === 'object') {
      if (typeof body.error.code === 'string') code = body.error.code;
      if (typeof body.error.message === 'string') detail = body.error.message;
    } else if (typeof body.message === 'string') {
      detail = body.message;
    }
  } catch {
    // JSON 응답이 아니면 상태 코드만 남긴다.
  }
  return { status: response.status, code, message: describeHttpError(response.status, code, detail) };
}

function describeFetchError(cause: unknown): GatewayErrorInfo {
  if (cause instanceof DOMException && cause.name === 'AbortError') {
    return { message: '게이트웨이 응답 시간이 초과됐어요 (8초)' };
  }
  const detail = cause instanceof Error ? cause.message : String(cause);
  return { message: `게이트웨이에 연결하지 못했어요 (${detail})` };
}

function demoBundle(date: string, error?: GatewayErrorInfo): SnapshotBundle {
  const isDemoDate = date === DEMO_SNAPSHOT.date;
  return {
    snapshot: isDemoDate ? DEMO_SNAPSHOT : null,
    previousRanks: new Map(),
    demo: isDemoDate,
    error,
  };
}

/** 수집된 날짜 목록(최신순). 게이트웨이가 닿지 않으면 데모 날짜만 반환해요. */
export async function fetchSnapshotDates(): Promise<SnapshotDatesResult> {
  try {
    const response = await fetchGateway('/hype/dates');
    if (!response.ok) {
      const error = await parseGatewayError(response);
      return { dates: [DEMO_SNAPSHOT.date], demo: true, error };
    }
    const body = (await response.json()) as { data?: string[] };
    const dates = Array.isArray(body.data) ? body.data : [];
    return { dates, demo: false };
  } catch (cause) {
    return { dates: [DEMO_SNAPSHOT.date], demo: true, error: describeFetchError(cause) };
  }
}

export async function fetchSnapshotBundle(date: string): Promise<SnapshotBundle> {
  try {
    const response = await fetchGateway(`/hype/snapshot?date=${encodeURIComponent(date)}`);
    // 404(해당 날짜 없음)도 데모 날짜면 폴백하고, 아니면 빈 스냅샷으로 둔다.
    if (response.status === 404) return demoBundle(date, await parseGatewayError(response));
    if (!response.ok) return demoBundle(date, await parseGatewayError(response));
    const body = (await response.json()) as GatewaySnapshotResponse;
    return {
      snapshot: {
        date: body.date,
        capturedAt: body.capturedAt,
        country: body.country,
        boards: body.boards ?? [],
      },
      previousRanks: new Map(Object.entries(body.previousRanks ?? {})),
      demo: false,
    };
  } catch (cause) {
    return demoBundle(date, describeFetchError(cause));
  }
}

export function boardKey(board: SnapshotView['boards'][number]): string {
  return `${board.board}|${board.topic ?? ''}`;
}

export function rankKey(board: SnapshotView['boards'][number], videoId: string): string {
  return `${board.board}|${board.topic ?? ''}|${videoId}`;
}
