import { useEffect, useMemo } from "react";
import type { DispositionInsight } from "../analytics";
import { MODE_LABELS } from "../shareCard";
import { decodeSharedResult } from "../sharePayload";
import { FinishResultCard } from "./FinishResultCard";
import { ThemeToggle } from "./ThemeToggle";

function signed(value: number, suffix = "%"): string {
  return `${value > 0 ? "+" : ""}${value.toFixed(2)}${suffix}`;
}

function krw(value: number): string {
  return `${Math.round(value).toLocaleString("ko-KR")}원`;
}

function readShareToken(): string | null {
  const params = new URLSearchParams(window.location.search);
  return params.get("d") ?? params.get("s");
}

function SharedHeader() {
  return (
    <header className="page-header">
      <div className="title-mask">
        <h1>타이밍 드릴</h1>
      </div>
      <div className="header-actions">
        <ThemeToggle />
        <a className="action-button secondary" href="/">
          나도 도전하기
        </a>
      </div>
    </header>
  );
}

function SharedError() {
  useEffect(() => {
    document.title = "결과를 찾을 수 없어요 · 타이밍 드릴";
  }, []);

  return (
    <main className="app shared-result-page shared-error">
      <SharedHeader />
      <section className="recovery-card" role="alert">
        <h2>공유된 결과를 찾을 수 없어요</h2>
        <p>링크가 끊겼거나 일부만 복사된 것 같아요. 타이밍 드릴에서 새 챌린지를 시작해 보세요.</p>
        <div className="recovery-actions">
          <a className="action-button primary" href="/">
            타이밍 드릴 시작하기
          </a>
        </div>
      </section>
    </main>
  );
}

/** `/r?d=...` 공유 링크를 앱과 동일한 다크 아레나 화면으로 렌더링한다. */
export function SharedResultPage() {
  const result = useMemo(() => decodeSharedResult(readShareToken()), []);

  useEffect(() => {
    if (result) {
      document.title = `${result.nickname}님의 ${result.years}년 완주 결과 · 타이밍 드릴`;
    }
  }, [result]);

  if (!result) return <SharedError />;

  const winTrades = Math.round((result.tradesCount * result.winRatePct) / 100);
  const disposition: DispositionInsight = {
    winTrades,
    lossTrades: Math.max(0, result.tradesCount - winTrades),
    avgWinHold: result.avgWinHold,
    avgLossHold: result.avgLossHold,
    ratio: result.avgWinHold > 0 ? result.avgLossHold / result.avgWinHold : null,
    message: result.dispositionMessage,
    tag: result.dispositionTag,
  };
  const returnTone = result.totalReturnPct > 0 ? "up" : result.totalReturnPct < 0 ? "down" : "";
  const targetDays = result.years * 250;

  return (
    <main className="app is-finish-result shared-result-page">
      <SharedHeader />
      <section className="account-bar" aria-label="공유된 최종 계좌">
        <span className="account-label">{result.nickname}님의 최종 자산</span>
        <span className="account-value-wrap">
          <strong className="account-value">{krw(result.finalCapitalKrw)}</strong>
        </span>
        <span className={`account-return ${returnTone}`}>누적 {signed(result.totalReturnPct)}</span>
        <span className="account-days">
          누적 <strong>{result.cumulativeDays.toLocaleString("ko-KR")}일</strong>
        </span>
      </section>
      <div
        className="game-progress"
        role="progressbar"
        aria-label={`${result.years}년 챌린지 완주`}
        aria-valuenow={targetDays}
        aria-valuemin={0}
        aria-valuemax={targetDays}
      >
        <div className="game-progress-fill is-active" style={{ width: "100%" }} />
      </div>

      <div className="action-slot is-finish-result" aria-live="polite">
        <section
          className={`finish-card ${result.isWin ? "win" : "lose"}`}
          aria-label={`${result.nickname}님의 완주 결과`}
        >
          <FinishResultCard
            years={result.years}
            tier={result.tier}
            isWin={result.isWin}
            totalReturnPct={result.totalReturnPct}
            benchmarkReturnPct={result.benchmarkReturnPct}
            benchmarkName="S&P 500"
            alphaPct={result.alphaPct}
            cumulativeDays={result.cumulativeDays}
            roundsPlayed={result.roundsPlayed}
            tradesCount={result.tradesCount}
            winRatePct={result.winRatePct}
            disposition={disposition}
            rank={result.rank}
            totalPlayers={result.totalPlayers}
            percentile={result.percentile}
            heading={`${result.nickname}님의 ${result.years}년 완주 결과 · ${MODE_LABELS[result.mode]}`}
          />
        </section>
        <div className="shared-cta">
          <a className="action-button primary" href="/">
            나도 도전해 보기
          </a>
        </div>
      </div>
    </main>
  );
}
