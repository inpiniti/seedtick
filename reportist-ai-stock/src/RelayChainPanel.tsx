import { KOREAN_ANIMAL, SPECIALISTS, VERDICT_LABEL } from './data/specialists.ts';
import type { RelayDoneEvent, RelayMetaEvent, RelayStepEvent, Verdict } from './types.ts';

interface RelayChainPanelProps {
  steps: RelayStepEvent[];
  meta: RelayMetaEvent | null;
  done: RelayDoneEvent | null;
  running: boolean;
}

function verdictOf(value: string): Verdict {
  return value === '우호' || value === '중립' || value === '경계' ? value : '중립';
}

export function RelayChainPanel({ steps, meta, done, running }: RelayChainPanelProps) {
  const byOrder = new Map(steps.map((step) => [step.order, step]));
  const currentOrder = steps.length > 0 ? steps[steps.length - 1]!.order : 0;
  const total = meta?.total || SPECIALISTS.length;

  return (
    <div className="ai-panel-inner">
      <div className="ai-panel-head">
        <div>
          <div className="ai-panel-title">릴레이 바통</div>
          <div className="ai-panel-sub">
            {meta?.symbol || '종목 대기 중'} · {steps.length}/{total} 완료
            {meta?.autoPicked ? <span className="ai-badge ai-badge-auto">🐰 토끼 발굴</span> : null}
          </div>
        </div>
        <span className="ai-badge">
          {running ? '진행 중' : done ? '완료' : steps.length > 0 ? '일시 중단' : '대기'}
        </span>
      </div>

      <ol className="ai-chain">
        {SPECIALISTS.map((specialist) => {
          const step = byOrder.get(specialist.order);
          const verdict = step ? verdictOf(step.verdict) : null;
          const state = step
            ? running && specialist.order === currentOrder
              ? 'is-active'
              : 'is-done'
            : 'is-pending';
          const label = step?.animal || KOREAN_ANIMAL[step?.species ?? specialist.id] || specialist.label;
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
                  <span>{step?.role || specialist.role}</span>
                </div>
                <span className={`ai-badge ${verdict ? 'ai-badge-verdict' : 'ai-badge-wait'}`}>
                  {verdict ? VERDICT_LABEL[verdict] : '대기'}
                </span>
              </div>

              <div className="ai-chain-meta">
                <span>{step?.book || specialist.book}</span>
                <span>{step?.tool || specialist.tools[0]}</span>
              </div>

              {step ? (
                <>
                  <p className="ai-chain-line">{step.line}</p>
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
          <strong>릴레이 정리</strong>
          <p>{done.summary}</p>
        </div>
      ) : null}
    </div>
  );
}
