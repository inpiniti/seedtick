import type { TimingMode, UserAction } from "../types";

interface DecisionBarProps {
  status: "playing" | "long";
  busy: boolean;
  slippagePct: number;
  mode: TimingMode;
  onDecide: (action: UserAction) => void;
  onAdvance: () => void;
}

export function DecisionBar({ status, busy, slippagePct, mode, onDecide, onAdvance }: DecisionBarProps) {
  const holding = status === "long";
  const manual = mode === "manual";
  const hint = holding
    ? `지금 가격에서 ${slippagePct}% 슬리피지를 반영해 전량 매도해요.`
    : `지금 가격에서 ${slippagePct}% 슬리피지를 반영해 전량 매수하거나, 그냥 넘어갈 수 있어요.`;

  return (
    <section className="decision" aria-label="매매 결정">
      <p className="decision-hint">
        {manual ? `수동 모드 · 시간은 흐르지 않아요. ${hint}` : hint}
      </p>
      {manual && (
        <div className="advance-row">
          <button
            type="button"
            className="action-button advance-button"
            disabled={busy}
            onClick={onAdvance}
          >
            {busy ? <span className="button-dot" aria-hidden="true" /> : null}
            다음 봉 넘기기
          </button>
          <span className="advance-note">버튼을 누를 때만 다음 봉이 열려요</span>
        </div>
      )}
      <div className="decision-buttons">
        <button
          type="button"
          className={`action-button ${holding ? "secondary" : "primary"}`}
          disabled={holding || busy}
          onClick={() => onDecide("BUY")}
        >
          {busy && !holding ? <span className="button-dot" aria-hidden="true" /> : null}
          매수
        </button>
        <button
          type="button"
          className={`action-button ${holding ? "primary" : "secondary"}`}
          disabled={!holding || busy}
          onClick={() => onDecide("SELL")}
        >
          {busy && holding ? <span className="button-dot" aria-hidden="true" /> : null}
          매도
        </button>
        <button
          type="button"
          className="action-button ghost"
          disabled={holding || busy}
          onClick={() => onDecide("PASS")}
        >
          패스
        </button>
      </div>
    </section>
  );
}
