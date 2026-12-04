import { SEASON_META } from './data/specialists.ts';
import type { SwingOrderAction, SwingPlan } from './types.ts';

interface SwingPlanCardProps {
  plan: SwingPlan | null;
  running: boolean;
}

const ACTION_LABEL: Record<SwingOrderAction, string> = {
  NEW_BUY: '신규 매수',
  PYRAMID_ADD: '불타기',
  TRIM_HALF: '비중 축소',
  SELL_ALL: '전량 매도',
};

function formatPrice(value: number, market: 'US' | 'KR'): string {
  if (!Number.isFinite(value) || value <= 0) return '-';
  return market === 'US'
    ? `$${value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
    : `${Math.round(value).toLocaleString('ko-KR')}원`;
}

export function SwingPlanCard({ plan, running }: SwingPlanCardProps) {
  if (!plan) {
    return (
      <section className="sw-plan-card" aria-label="최종 스윙 실행 계획">
        <div className="sw-plan-empty">
          <strong>{running ? '19마리 위원회가 실행 계획을 조율하고 있어요.' : '아직 확정된 SwingPlan이 없어요.'}</strong>
          <p>
            {running
              ? 'Desk E 위원장 펭귄까지 심의가 끝나면 주문안·손절선·관찰 목록이 여기에 정리돼요.'
              : '위에서 ‘위원회 심의 시작’을 누르면 R1~R10 헌법 기준에 맞춘 실행 계획서를 만들어 드려요.'}
          </p>
        </div>
      </section>
    );
  }

  const season = SEASON_META[plan.market_season];
  const validText = new Date(plan.valid_until).toLocaleString('ko-KR', {
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
  const holdingStopEntries = Object.entries(plan.holding_stops);

  return (
    <section className="sw-plan-card" aria-label="최종 스윙 실행 계획">
      <div className="sw-plan-head">
        <div className="sw-plan-title-group">
          <span className="sw-season-pill" data-season={plan.market_season}>
            {season.emoji} {season.koLabel}
          </span>
          <h3>최종 SwingPlan · {plan.us_date}</h3>
          <span className={`sw-mode-pill ${plan.mode === 'LIVE' ? 'is-live' : ''}`}>
            {plan.mode}
          </span>
        </div>
        <div className="sw-plan-meta">
          <span>신뢰도 {Math.round(plan.season_confidence * 100)}%</span>
          <span>목표 노출 {plan.target_equity_exposure_pct}%</span>
          <span>유효기한 ~{validText}</span>
        </div>
      </div>

      <div className="sw-plan-summary">
        {plan.summary_3lines.map((line, idx) => (
          <p key={`sum-${idx}`}>• {line}</p>
        ))}
      </div>

      <div className="sw-plan-section">
        <div className="sw-plan-section-head">
          <strong>제안 주문 ({plan.orders.length}건)</strong>
          <span>R5 손절 상한 -8% · R7 추격 제한 +5% 자동 준수</span>
        </div>
        {plan.orders.length === 0 ? (
          <div className="sw-order-empty">
            오늘은 신규 진입 조건(계절 밴드·손익비 2R·어닝 블랙아웃)을 충족한 주문이 없어 현금·관찰 위주로 대기해요.
          </div>
        ) : (
          <div className="sw-order-grid">
            {plan.orders.map((order, idx) => (
              <div key={`${order.symbol}-${idx}`} className="sw-order-row">
                <div className="sw-order-top">
                  <div className="sw-order-sym">
                    <span className="sw-action-tag" data-action={order.action}>
                      {ACTION_LABEL[order.action]}
                    </span>
                    <strong>{order.symbol}</strong>
                    <span className="sw-order-sector">{order.sector}</span>
                  </div>
                  <strong className="sw-order-weight">비중 {order.target_weight_pct}%</strong>
                </div>

                <div className="sw-order-metrics">
                  <div>
                    <span>진입 트리거</span>
                    <strong>{formatPrice(order.entry_trigger_price, plan.market)}</strong>
                  </div>
                  <div>
                    <span>추격 금지선</span>
                    <strong>{formatPrice(order.chase_limit_price, plan.market)}</strong>
                  </div>
                  <div>
                    <span>하드 손절가</span>
                    <strong className="is-stop">{formatPrice(order.stop_loss_price, plan.market)}</strong>
                  </div>
                  <div>
                    <span>1차 목표가</span>
                    <strong className="is-target">{formatPrice(order.target_price_1, plan.market)}</strong>
                  </div>
                </div>

                <p className="sw-order-reason">{order.reason}</p>
                {order.evidence_refs.length > 0 ? (
                  <div className="sw-evidence-row">
                    {order.evidence_refs.map((ref, refIdx) => (
                      <span key={`ref-${idx}-${refIdx}`} className="sw-evidence-chip">
                        {ref}
                      </span>
                    ))}
                  </div>
                ) : null}
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="sw-plan-bottom">
        <div>
          <strong>관찰 목록 (Watchlist)</strong>
          <div className="sw-chip-list">
            {plan.watchlist.length > 0 ? (
              plan.watchlist.map((sym) => (
                <span key={`wl-${sym}`} className="sw-watch-chip">
                  {sym}
                </span>
              ))
            ) : (
              <span className="sw-muted-text">없음</span>
            )}
          </div>
        </div>

        {holdingStopEntries.length > 0 ? (
          <div>
            <strong>보유 종목 트레일링 스톱 ({holdingStopEntries.length})</strong>
            <div className="sw-chip-list">
              {holdingStopEntries.map(([sym, spec]) => (
                <span key={`hs-${sym}`} className="sw-stop-chip" title={spec.reason}>
                  {sym} 손절 {formatPrice(spec.stop_price, plan.market)}
                </span>
              ))}
            </div>
          </div>
        ) : null}
      </div>
    </section>
  );
}
