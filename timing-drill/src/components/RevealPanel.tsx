import type { BenchmarkInfo, DecisionResult, Tone } from "../types";

interface RevealPanelProps {
  result: DecisionResult;
  entryLabel: string | null;
  exitLabel: string | null;
  capitalKrw: number;
  cumulativeDays: number;
  totalDays: number;
  totalReturnPct: number;
  benchmark: BenchmarkInfo;
  gameOver: boolean;
  isWinner: boolean;
  slippagePct: number;
  onNext: () => void;
  onRestart: () => void;
}

const TONE_LABEL: Record<Tone, string> = {
  good: "잘했어요",
  ok: "괜찮았어요",
  miss: "아쉬웠어요",
};

function signed(value: number, suffix = ""): string {
  return `${value > 0 ? "+" : ""}${value.toLocaleString("ko-KR")}${suffix}`;
}

export function RevealPanel({
  result,
  entryLabel,
  exitLabel,
  capitalKrw,
  cumulativeDays,
  totalDays,
  totalReturnPct,
  benchmark,
  gameOver,
  isWinner,
  slippagePct,
  onNext,
  onRestart,
}: RevealPanelProps) {
  const isSell = result.action !== "PASS" && result.action !== "AUTO_PASS";
  const pnlText = result.instant
    ? "기록에 반영하지 않아요"
    : isSell
      ? `${signed(result.pnl_pct, "%")} · ${signed(result.pnl_krw)}원`
      : "진입하지 않았어요";
  const entryFill = result.entry_fill_price ?? result.entry_price;
  const exitFill = result.exit_fill_price ?? result.exit_price;
  const returnTone = totalReturnPct > 0 ? "up" : totalReturnPct < 0 ? "down" : "";

  return (
    <section className={`reveal tone-${result.tone}`} aria-label="해답">
      {result.identity && (
        <p className="reveal-identity">
          {result.identity.symbol} · {result.identity.name} ·{" "}
          {result.identity.market === "KR" ? "한국" : "미국"} · {result.identity.decision_time}
        </p>
      )}

      {gameOver && (
        <div className={`game-over ${isWinner ? "win" : "lose"}`} role="status">
          <p className="game-over-label">10년 완주 결과</p>
          <strong className="game-over-verdict">{isWinner ? "승리" : "패배"}</strong>
          <p className="game-over-compare">
            내 누적 수익률 <strong>{signed(totalReturnPct, "%")}</strong> vs S&P 500 10년{" "}
            <strong>{signed(benchmark.return_pct, "%")}</strong>
          </p>
          <p className="game-over-note">
            {benchmark.name} 기준 · 누적 {cumulativeDays.toLocaleString("ko-KR")}일
            {benchmark.start_date ? ` (${benchmark.start_date} ~ ${benchmark.end_date})` : " (추정치)"}
          </p>
          <button type="button" className="action-button primary next-button" onClick={onRestart}>
            새 게임 시작하기
          </button>
        </div>
      )}

      <div className="trade-path">
        <div className={`trade-point${isSell ? " entry" : ""}`}>
          <span className="trade-label">매수</span>
          <strong className="trade-price">
            {isSell && entryFill !== null ? entryFill.toLocaleString("ko-KR") : "—"}
          </strong>
          <span className="trade-time">{isSell ? entryLabel ?? "" : "진입 없음"}</span>
        </div>
        <span className="trade-arrow" aria-hidden="true">
          →
        </span>
        <div className="trade-point exit">
          <span className="trade-label">{isSell ? "매도" : "패스"}</span>
          <strong className="trade-price">
            {(isSell ? exitFill : result.exit_price).toLocaleString("ko-KR")}
          </strong>
          <span className="trade-time">{exitLabel ?? ""}</span>
        </div>
      </div>

      {isSell && (
        <p className="slippage-note">
          매수 +{slippagePct}% · 매도 −{slippagePct}% 슬리피지 반영 체결가예요.
        </p>
      )}

      <div className="reveal-head">
        <span className="tone-badge">{TONE_LABEL[result.tone]}</span>
        <p className="reveal-verdict">{result.verdict}</p>
      </div>
      {result.instant && (
        <p className="reveal-detail">
          최근 시점이라 매수할 틈 없이 해답만 공개했어요. 자산과 누적 일수는 그대로예요.
        </p>
      )}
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
        <div className="reveal-item">
          <span className="reveal-label">누적 자산</span>
          <strong className="reveal-value">{capitalKrw.toLocaleString("ko-KR")}원</strong>
        </div>
        <div className="reveal-item">
          <span className="reveal-label">누적 기간</span>
          <strong className="reveal-value">{cumulativeDays.toLocaleString("ko-KR")}일</strong>
          <span className="reveal-sub">
            약 {(cumulativeDays / (totalDays / 10)).toFixed(1)}년 · 목표{" "}
            {totalDays.toLocaleString("ko-KR")}일
          </span>
        </div>
        <div className="reveal-item">
          <span className="reveal-label">누적 수익률</span>
          <strong className={`reveal-value ${returnTone}`}>{signed(totalReturnPct, "%")}</strong>
        </div>
      </div>

      <p className="reveal-detail">
        {isSell
          ? `${entryFill?.toLocaleString("ko-KR")}에 사서 ${exitFill.toLocaleString("ko-KR")}에 팔았어요. 슬리피지 ${slippagePct}%를 반영했고, ${result.holding_bars}봉 들고 있었어요.`
          : `${result.exit_price.toLocaleString("ko-KR")}에서 넘겼어요. 이후 가격이 어떻게 움직였는지 위 차트에서 확인해 보세요.`}
      </p>

      {!gameOver && (
        <button type="button" className="action-button primary next-button" onClick={onNext}>
          다음 라운드 시작하기
        </button>
      )}
    </section>
  );
}
