import { useState } from 'react';
import {
  SWING_DESKS,
  SWING_KOREAN_ANIMAL,
  SWING_SPECIALISTS,
  VERDICT_LABEL,
} from './data/specialists.ts';
import type {
  DeskFilter,
  SwingDoneEvent,
  SwingMetaEvent,
  SwingStepEvent,
  Verdict,
} from './types.ts';

interface RelayChainPanelProps {
  steps: SwingStepEvent[];
  meta: SwingMetaEvent | null;
  done: SwingDoneEvent | null;
  running: boolean;
}

function verdictOf(value: string): Verdict {
  return value === '우호' || value === '중립' || value === '경계' ? value : '중립';
}

export function RelayChainPanel({ steps, meta, done, running }: RelayChainPanelProps) {
  const [deskFilter, setDeskFilter] = useState<DeskFilter>('all');

  const byOrder = new Map(steps.map((step) => [step.order, step]));
  const currentOrder = steps.length > 0 ? steps[steps.length - 1]!.order : 0;
  const total = meta?.total || 18;
  const visibleSpecialists =
    deskFilter === 'all'
      ? SWING_SPECIALISTS
      : SWING_SPECIALISTS.filter((item) => item.desk === deskFilter);

  return (
    <div className="ai-panel-inner">
      <div className="ai-panel-head">
        <div>
          <div className="ai-panel-title">5개 데스크 심의 바통</div>
          <div className="ai-panel-sub">
            {meta?.targetSymbol || '심의 대기 중'} · {steps.length}/{total} 완료
          </div>
        </div>
        <span className={`ai-badge ${running ? 'is-live' : ''}`}>
          {running ? '심의 중' : done ? '완료' : steps.length > 0 ? '불러옴' : '대기'}
        </span>
      </div>

      <div className="sw-desk-tabs" role="tablist" aria-label="데스크 필터">
        <button
          type="button"
          role="tab"
          aria-selected={deskFilter === 'all'}
          className={`sw-desk-tab ${deskFilter === 'all' ? 'is-active' : ''}`}
          onClick={() => setDeskFilter('all')}
        >
          전체 19
        </button>
        {SWING_DESKS.map((desk) => (
          <button
            key={desk.id}
            type="button"
            role="tab"
            aria-selected={deskFilter === desk.id}
            className={`sw-desk-tab ${deskFilter === desk.id ? 'is-active' : ''}`}
            onClick={() => setDeskFilter(desk.id)}
          >
            {desk.shortLabel}
          </button>
        ))}
      </div>

      <ol className="ai-chain">
        {visibleSpecialists.map((specialist) => {
          const step = byOrder.get(specialist.order);
          const verdict = step ? verdictOf(step.verdict) : null;
          const state = step
            ? running && specialist.order === currentOrder
              ? 'is-active'
              : 'is-done'
            : 'is-pending';
          const label =
            step?.animal || SWING_KOREAN_ANIMAL[step?.species ?? specialist.id] || specialist.label;

          return (
            <li
              key={specialist.id}
              className={`ai-chain-item ${state}`}
              data-verdict={verdict ?? '중립'}
            >
              <div className="ai-chain-main">
                <span className="ai-chain-order">{String(specialist.order).padStart(2, '0')}</span>
                <div className="ai-chain-who">
                  <strong>{label}</strong>
                  <span>
                    {specialist.deskLabel} · {step?.role || specialist.role}
                  </span>
                </div>
                <span className={`ai-badge ${verdict ? 'ai-badge-verdict' : 'ai-badge-wait'}`}>
                  {verdict
                    ? `${VERDICT_LABEL[verdict]} ${Math.round((step?.confidence ?? 0.7) * 100)}%`
                    : '대기'}
                </span>
              </div>

              <div className="ai-chain-meta">
                <span>{step?.book || specialist.book}</span>
                <span>{step?.tool || specialist.tools[0]}</span>
              </div>

              {step ? (
                <>
                  <p className="ai-chain-line">{step.line}</p>
                  {step.evidence.length > 0 ? (
                    <div className="sw-evidence-row">
                      {step.evidence.map((ev, idx) => (
                        <span key={`${specialist.id}-ev-${idx}`} className="sw-evidence-chip">
                          {ev}
                        </span>
                      ))}
                    </div>
                  ) : null}
                  <div className="ai-chain-foot">
                    <span className="ai-badge ai-badge-model">{step.model}</span>
                    <span>{step.elapsedMs}ms</span>
                    {step.addressee ? <span>→ {step.addressee}</span> : null}
                  </div>
                  {step.handoffNote ? (
                    <p className="ai-chain-note">바통 · {step.handoffNote}</p>
                  ) : null}
                </>
              ) : null}
            </li>
          );
        })}
      </ol>

      {done ? (
        <div className="ai-summary">
          <strong>위원장 심의 요약</strong>
          <p>{done.summary}</p>
        </div>
      ) : null}
    </div>
  );
}
