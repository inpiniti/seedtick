import type { UserAction } from "../types";

interface DecisionBarProps {
  status: "playing" | "long";
  busy: boolean;
  slippagePct: number;
  onDecide: (action: UserAction) => void;
}

export function DecisionBar({ status, busy, slippagePct, onDecide }: DecisionBarProps) {
  const holding = status === "long";
  const hint = holding
    ? `지금 가격에서 ${slippagePct}% 슬리피지를 반영해 전량 매도해요.`
    : `지금 가격에서 ${slippagePct}% 슬리피지를 반영해 전량 매수하거나, 그냥 넘어갈 수 있어요.`;

  return (
    <section className="decision" aria-label="매매 결정">
      <p className="decision-hint">{hint}</p>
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
