import { useEffect, useState } from 'react';

export interface HealthStatus {
  ok: boolean;
  status: number | null;
}

export type StatusMap = Record<string, HealthStatus>;
export type StatusState = 'loading' | 'ready' | 'unavailable';
export type StatusTone = 'ok' | 'warn' | 'fail' | 'unknown';

/**
 * Vercel 서버리스 함수(`/api/status`)가 고정 허용목록을 점검해 돌려주는 상태를 읽어요.
 * 로컬 미리보기처럼 API가 없는 환경에서는 조용히 `unavailable`로 떨어져요.
 */
export function useServiceStatus(): { statuses: StatusMap | null; state: StatusState } {
  const [statuses, setStatuses] = useState<StatusMap | null>(null);
  const [state, setState] = useState<StatusState>('loading');

  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 12000);
    let cancelled = false;

    fetch('/api/status', { signal: controller.signal, cache: 'no-store' })
      .then(async (res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = (await res.json()) as StatusMap;
        if (!cancelled) {
          setStatuses(data);
          setState('ready');
        }
      })
      .catch(() => {
        if (!cancelled) setState('unavailable');
      })
      .finally(() => window.clearTimeout(timer));

    return () => {
      cancelled = true;
      controller.abort();
      window.clearTimeout(timer);
    };
  }, []);

  return { statuses, state };
}

export function describeStatus(
  status: HealthStatus | undefined,
  state: StatusState,
): { tone: StatusTone; label: string } {
  if (state === 'loading') return { tone: 'unknown', label: '확인 중' };
  if (state === 'unavailable') return { tone: 'unknown', label: '미확인' };
  if (!status) return { tone: 'unknown', label: '점검 대상 아님' };
  if (status.ok) return { tone: 'ok', label: '정상' };
  if (status.status !== null && status.status >= 500) {
    return { tone: 'warn', label: `일시 오류 (${status.status})` };
  }
  return {
    tone: 'fail',
    label: status.status === null ? '응답 없음' : `응답 오류 (${status.status})`,
  };
}
