import type {
  MoversResponse,
  RelayEvent,
  RelayRequest,
  SpecialistsResponse,
} from '../types.ts';

const RELAY_PATH = '/v1/stock-stage/relay';
const SPECIALISTS_PATH = '/v1/stock-stage/specialists';
const MOVERS_PATH = '/v1/stock-stage/movers';

function describe(error: unknown): string {
  return error instanceof Error ? error.message : '알 수 없는 오류가 발생했어요.';
}

/**
 * 게이트웨이의 SSE 릴레이를 줄 단위로 읽어 이벤트 콜백에 넘긴다.
 * `[DONE]`을 만나면 스트림을 닫고, 중간에 실패하면 error 이벤트로 알린다.
 */
export async function streamRelay(
  req: RelayRequest,
  onEvent: (event: RelayEvent) => void
): Promise<void> {
  try {
    const response = await fetch(RELAY_PATH, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(req),
    });
    if (!response.ok) {
      throw new Error(`릴레이 요청이 실패했어요. (${response.status})`);
    }
    const contentType = response.headers.get('content-type')?.toLowerCase() ?? '';
    if (!contentType.includes('text/event-stream')) {
      throw new Error('릴레이 응답이 스트림 형식이 아니에요.');
    }
    if (!response.body) {
      throw new Error('릴레이 스트림을 열 수 없어요.');
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder('utf-8');
    let buffer = '';
    let finished = false;

    const handleLine = (raw: string): boolean => {
      const line = raw.trim();
      if (!line.startsWith('data:')) return false;
      const payload = line.slice(5).trim();
      if (!payload) return false;
      if (payload === '[DONE]') return true;
      try {
        const event = JSON.parse(payload) as RelayEvent;
        if (event && typeof event === 'object' && 'type' in event) onEvent(event);
      } catch {
        // 잘린 JSON 조각은 버리고 다음 이벤트를 기다린다.
      }
      return false;
    };

    while (!finished) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let newlineIndex = buffer.indexOf('\n');
      while (newlineIndex >= 0) {
        const line = buffer.slice(0, newlineIndex);
        buffer = buffer.slice(newlineIndex + 1);
        newlineIndex = buffer.indexOf('\n');
        if (handleLine(line)) {
          finished = true;
          break;
        }
      }
    }
    if (!finished && buffer.length > 0) handleLine(buffer);
    if (!finished) await reader.cancel().catch(() => undefined);
  } catch (error) {
    onEvent({ type: 'error', message: describe(error) });
  }
}

/** 전문가 명단. 실패하면 앱이 로컬 명단으로 계속 동작한다. */
export async function fetchSpecialists(): Promise<SpecialistsResponse> {
  const response = await fetch(SPECIALISTS_PATH, {
    headers: { Accept: 'application/json' },
  });
  if (!response.ok) {
    throw new Error(`전문가 명단을 불러오지 못했어요. (${response.status})`);
  }
  return (await response.json()) as SpecialistsResponse;
}

/** 오늘의 주도주 후보. 자동 발굴 결과를 미리 보여줄 때 쓴다. */
export async function fetchMovers(
  market: 'KR' | 'US' | 'AUTO'
): Promise<MoversResponse> {
  const response = await fetch(`${MOVERS_PATH}?market=${encodeURIComponent(market)}`, {
    headers: { Accept: 'application/json' },
  });
  if (!response.ok) {
    throw new Error(`주도주 목록을 불러오지 못했어요. (${response.status})`);
  }
  return (await response.json()) as MoversResponse;
}
