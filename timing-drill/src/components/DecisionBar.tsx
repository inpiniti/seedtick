import type { TimingMode, UserAction } from "../types";

interface DecisionBarProps {
  status: "playing" | "long";
  busy: boolean;
  /** 라운드 연결이 끊긴 등 요청을 받지 못하는 상태에서는 모든 결정을 잠근다. */
  disabled?: boolean;
  /** 일시정지 중에는 멈춘 차트를 보고 매매하지 않도록 버튼을 잠근다. */
  paused?: boolean;
  slippagePct: number;
  mode: TimingMode;
  onDecide: (action: UserAction) => void;
  onAdvance: () => void;
}

export function DecisionBar({
  status,
  busy,
  disabled = false,
  paused = false,
  slippagePct,
  mode,
  onDecide,
  onAdvance,
}: DecisionBarProps) {
  const holding = status === "long";
  const blocked = busy || disabled || paused;
  const manual = mode === "manual";
  const baseHint = paused
    ? "일시정지 중에는 매매할 수 없어요. 차트를 확인한 뒤 이어서 보기를 눌러 주세요."
    : holding
      ? `지금 가격에서 ${slippagePct}% 슬리피지를 반영해 전량 매도해요.`
      : `지금 가격에서 ${slippagePct}% 슬리피지를 반영해 전량 매수하거나, 그냥 넘어갈 수 있어요.`;
  const hint = manual && !paused ? `수동 모드 · 시간은 흐르지 않아요. ${baseHint}` : baseHint;

  return (
    <section className="decision" aria-label="매매 결정">
      <p className={`decision-hint ${paused ? "paused" : ""}`}>{hint}</p>
      {manual && (
        <div className="advance-row">
          <button
            type="button"
            className="action-button advance-button"
            disabled={blocked}
            onClick={onAdvance}
          >
            {blocked ? <span className="button-dot" aria-hidden="true" /> : null}
            다음 봉 넘기기 <kbd>→</kbd>
          </button>
          <span className="advance-note">버튼을 누를 때만 다음 봉이 열려요</span>
        </div>
      )}
      <div className="decision-buttons">
        <button
          type="button"
          className={`action-button ${holding ? "secondary" : "primary"}`}
          disabled={holding || blocked}
          onClick={() => onDecide("BUY")}
        >
          {blocked && !holding ? <span className="button-dot" aria-hidden="true" /> : null}
          매수 <kbd>B</kbd>
        </button>
        <button
          type="button"
          className={`action-button ${holding ? "primary" : "secondary"}`}
          disabled={!holding || blocked}
          onClick={() => onDecide("SELL")}
        >
          {blocked && holding ? <span className="button-dot" aria-hidden="true" /> : null}
          매도 <kbd>B</kbd>
        </button>
        <button
          type="button"
          className="action-button ghost"
          disabled={holding || blocked}
          onClick={() => onDecide("PASS")}
        >
          패스 <kbd>P</kbd>
        </button>
      </div>
    </section>
  );
}
