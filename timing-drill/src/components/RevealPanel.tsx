import type { DecisionResult, Tone } from "../types";

interface RevealPanelProps {
  result: DecisionResult;
  onNext: () => void;
}

const TONE_LABEL: Record<Tone, string> = {
  good: "잘했어요",
  ok: "괜찮았어요",
  miss: "아쉬웠어요",
};

function signed(value: number, suffix = ""): string {
  return `${value > 0 ? "+" : ""}${value.toLocaleString("ko-KR")}${suffix}`;
}

export function RevealPanel({ result, onNext }: RevealPanelProps) {
  const isSell = result.action !== "PASS" && result.action !== "AUTO_PASS";
  const pnlText = isSell
    ? `${signed(result.pnl_pct, "%")} · ${signed(result.pnl_krw)}원`
    : "진입하지 않았어요";

  return (
    <section className={`reveal tone-${result.tone}`} aria-label="해답">
      {result.identity && (
        <p className="reveal-identity">
          {result.identity.symbol} · {result.identity.name} ·{" "}
          {result.identity.market === "KR" ? "한국" : "미국"} · {result.identity.decision_time}
        </p>
      )}
      <div className="reveal-head">
        <span className="tone-badge">{TONE_LABEL[result.tone]}</span>
        <p className="reveal-verdict">{result.verdict}</p>
      </div>

      <div className="reveal-grid">
        <div className="reveal-item">
          <span className="reveal-label">내 결과</span>
          <strong className="reveal-value">{pnlText}</strong>
        </div>
        <div className="reveal-item">
          <span className="reveal-label">이후 최고</span>
          <strong className="reveal-value up">{signed(result.best_return_pct, "%")}</strong>
          <span className="reveal-sub">{result.best_price.toLocaleString("ko-KR")}</span>
        </div>
        <div className="reveal-item">
          <span className="reveal-label">이후 최저</span>
          <strong className="reveal-value down">{signed(result.worst_return_pct, "%")}</strong>
          <span className="reveal-sub">{result.worst_price.toLocaleString("ko-KR")}</span>
        </div>
        <div className="reveal-item">
          <span className="reveal-label">지켜본 기간</span>
          <strong className="reveal-value">
            {result.future_days}거래일 · {result.future_bars.length.toLocaleString("ko-KR")}봉
          </strong>
        </div>
      </div>

      <p className="reveal-detail">
        {isSell
          ? `${result.entry_price?.toLocaleString("ko-KR")}에서 사서 ${result.exit_price.toLocaleString("ko-KR")}에 팔았어요. ${result.holding_bars}봉 들고 있었어요.`
          : `${result.exit_price.toLocaleString("ko-KR")}에서 넘겼어요. 이후 가격이 어떻게 움직였는지 위 차트에서 확인해 보세요.`}
      </p>

      <button type="button" className="action-button primary next-button" onClick={onNext}>
        다음 라운드 시작하기
      </button>
    </section>
  );
}
