import { DEMO_SNAPSHOT } from './demoData';
import type { SnapshotView } from './types';

// 조회는 api-gateway 공개 API(/hype/*)를 통한다. Supabase 키는 클라이언트에 두지 않는다.
// 게이트웨이가 닿지 않거나 하이프 DB가 아직 설정되지 않았으면(503) 데모 스냅샷으로 폴백한다.

const GATEWAY_URL = (
  (import.meta.env.VITE_API_GATEWAY_URL as string | undefined) ??
  'https://younginpiniti-api-gateway.hf.space'
).replace(/\/$/, '');

export const API_GATEWAY_URL = GATEWAY_URL;

export interface SnapshotBundle {
  snapshot: SnapshotView | null;
  previousRanks: Map<string, number>;
  demo: boolean;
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

function demoBundle(date: string): SnapshotBundle {
  const isDemoDate = date === DEMO_SNAPSHOT.date;
  return {
    snapshot: isDemoDate ? DEMO_SNAPSHOT : null,
    previousRanks: new Map(),
    demo: isDemoDate,
  };
}

/** 수집된 날짜 목록(최신순). 게이트웨이가 닿지 않으면 데모 날짜만 반환해요. */
export async function fetchSnapshotDates(): Promise<{ dates: string[]; demo: boolean }> {
  try {
    const response = await fetchGateway('/hype/dates');
    if (!response.ok) throw new Error(`gateway ${response.status}`);
    const body = (await response.json()) as { data?: string[] };
    const dates = Array.isArray(body.data) ? body.data : [];
    return { dates, demo: false };
  } catch {
    return { dates: [DEMO_SNAPSHOT.date], demo: true };
  }
}

export async function fetchSnapshotBundle(date: string): Promise<SnapshotBundle> {
  try {
    const response = await fetchGateway(`/hype/snapshot?date=${encodeURIComponent(date)}`);
    // 404(해당 날짜 없음)도 데모 날짜면 폴백하고, 아니면 빈 스냅샷으로 둔다.
    if (response.status === 404) return demoBundle(date);
    if (!response.ok) throw new Error(`gateway ${response.status}`);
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
  } catch {
    return demoBundle(date);
  }
}

export function boardKey(board: SnapshotView['boards'][number]): string {
  return `${board.board}|${board.topic ?? ''}`;
}

export function rankKey(board: SnapshotView['boards'][number], videoId: string): string {
  return `${board.board}|${board.topic ?? ''}|${videoId}`;
}
