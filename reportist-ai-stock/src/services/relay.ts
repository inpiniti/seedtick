import type {
  SwingDashboardOverview,
  SwingDeliberationRequest,
  SwingEvent,
  SwingMarket,
  SwingPlan,
  SwingStepEvent,
  WeeklyReviewResponse,
} from '../types.ts';

function describeError(error: unknown): string {
  return error instanceof Error ? error.message : '알 수 없는 오류가 발생했어요.';
}

export async function fetchSwingDashboard(
  market: SwingMarket = 'US'
): Promise<SwingDashboardOverview> {
  const response = await fetch(`/v1/swing/dashboard?market=${encodeURIComponent(market)}`);
  if (!response.ok) {
    throw new Error(`스윙 대시보드를 불러오지 못했어요. (${response.status})`);
  }
  return (await response.json()) as SwingDashboardOverview;
}

export async function fetchLatestSwingPlan(): Promise<{
  plan: SwingPlan | null;
  logs: SwingStepEvent[];
}> {
  const response = await fetch('/v1/swing/plans/latest');
  if (!response.ok) {
    throw new Error(`최신 심의 플랜을 조회하지 못했어요. (${response.status})`);
  }
  return (await response.json()) as { plan: SwingPlan | null; logs: SwingStepEvent[] };
}

export async function fetchWeeklyReview(
  days = 14,
  policy: 'fast' | 'deep' | 'auto' = 'auto'
): Promise<WeeklyReviewResponse> {
  const response = await fetch('/v1/swing/weekly-review', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ days, policy }),
  });
  if (!response.ok) {
    throw new Error(`비버 주간 복기를 불러오지 못했어요. (${response.status})`);
  }
  return (await response.json()) as WeeklyReviewResponse;
}

export async function streamSwingDeliberation(
  req: SwingDeliberationRequest,
  onEvent: (event: SwingEvent) => void
): Promise<void> {
  try {
    const response = await fetch('/v1/swing/deliberate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(req),
    });
    if (!response.ok) {
      throw new Error(`위원회 심의 요청이 실패했어요. (${response.status})`);
    }
    const contentType = response.headers.get('content-type')?.toLowerCase() ?? '';
    if (!contentType.includes('text/event-stream')) {
      throw new Error('위원회 응답이 스트림 형식이 아니에요.');
    }
    if (!response.body) {
      throw new Error('심의 스트림을 열 수 없어요.');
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
        const event = JSON.parse(payload) as SwingEvent;
        if (event && typeof event === 'object' && 'type' in event) onEvent(event);
      } catch {
        // 잘린 JSON 조각은 다음 청크에서 이어진다.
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
        if (handleLine(line)) {
          finished = true;
          break;
        }
        newlineIndex = buffer.indexOf('\n');
      }
    }

    if (!finished && buffer.trim()) handleLine(buffer);
  } catch (error) {
    onEvent({ type: 'error', message: describeError(error) });
  }
}
