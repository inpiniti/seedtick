import type { WeeklyReviewResponse } from './types.ts';

interface WeeklyReviewModalProps {
  open: boolean;
  loading: boolean;
  error: string | null;
  data: WeeklyReviewResponse | null;
  onClose: () => void;
  onRetry: () => void;
}

function asNumber(value: unknown, fallback = 0): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

export function WeeklyReviewModal({
  open,
  loading,
  error,
  data,
  onClose,
  onRetry,
}: WeeklyReviewModalProps) {
  if (!open) return null;

  const perf = data?.performance ?? {};
  const journal = data?.journal ?? {};
  const closedTrades = Array.isArray(journal.closed_trades) ? journal.closed_trades : [];

  return (
    <div className="sw-modal-backdrop" role="dialog" aria-modal="true" aria-label="19번 비버 주간 복기">
      <div className="sw-modal">
        <div className="sw-modal-head">
          <div>
            <span className="sw-modal-eyebrow">E. 심의·복기 데스크 (#19 비버)</span>
            <h3>주간 매매 일지 · 오답노트</h3>
          </div>
          <button type="button" className="ai-button" onClick={onClose}>
            닫기
          </button>
        </div>

        {loading ? (
          <div className="sw-modal-state">
            <div className="sw-skeleton" />
            <div className="sw-skeleton is-short" />
            <p>비버가 최근 체결 기록과 동물별 정확도를 집계하고 있어요…</p>
          </div>
        ) : error ? (
          <div className="sw-modal-state is-error">
            <p>{error}</p>
            <button type="button" className="ai-button ai-button-primary" onClick={onRetry}>
              다시 불러오기
            </button>
          </div>
        ) : data ? (
          <div className="sw-modal-body">
            <div className="sw-beaver-quote">
              <strong>비버 총평 · {data.step.verdict}</strong>
              <p>{data.step.line}</p>
              {data.step.evidence.length > 0 ? (
                <div className="sw-evidence-row">
                  {data.step.evidence.map((ev, idx) => (
                    <span key={`bev-${idx}`} className="sw-evidence-chip">
                      {ev}
                    </span>
                  ))}
                </div>
              ) : null}
            </div>

            <div className="sw-stat-row">
              <div className="sw-stat-box">
                <span>최근 {data.days}일 수익률</span>
                <strong>{asNumber(perf.return_pct).toFixed(1)}%</strong>
              </div>
              <div className="sw-stat-box">
                <span>승률</span>
                <strong>{asNumber(perf.win_rate_pct).toFixed(1)}%</strong>
              </div>
              <div className="sw-stat-box">
                <span>평균 손익비</span>
                <strong>{asNumber(perf.avg_r).toFixed(2)}R</strong>
              </div>
              <div className="sw-stat-box">
                <span>최대 낙폭(MDD)</span>
                <strong>{asNumber(perf.mdd_pct).toFixed(1)}%</strong>
              </div>
            </div>

            <div className="sw-journal-list">
              <strong>최근 청산 내역 ({closedTrades.length}건)</strong>
              {closedTrades.length === 0 ? (
                <p className="sw-muted-text">
                  아직 청산 완료된 스윙 트레이드 기록이 없어요. SHADOW 모드에서 첫 체결이 쌓이면 오답노트를 정리해 드려요.
                </p>
              ) : (
                <ul>
                  {closedTrades.slice(0, 6).map((trade, idx) => {
                    const rec = trade as Record<string, unknown>;
                    return (
                      <li key={`tr-${idx}`}>
                        <strong>{String(rec.symbol ?? '-')}</strong>
                        <span>{String(rec.action ?? '')}</span>
                        <span>{String(rec.reason ?? '')}</span>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}
