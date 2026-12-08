import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { DispositionInsight } from "../analytics";
import {
  displayNickname,
  formatInteger,
  formatKrw,
  formatSignedPct,
  formatYears,
  t,
  timingModeLabel,
  useLocale,
} from "../i18n";
import { useFinishChoreography } from "../motion/useFinishChoreography";
import { decodeSharedResult } from "../sharePayload";
import type { Tier } from "../types";
import { FinishResultCard } from "./FinishResultCard";
import { LanguageToggle } from "./LanguageToggle";
import { ThemeToggle } from "./ThemeToggle";
import { TierConfetti } from "./TierConfetti";

function signed(value: number): string {
  return formatSignedPct(value);
}

function readShareToken(): string | null {
  const params = new URLSearchParams(window.location.search);
  return params.get("d") ?? params.get("s");
}

function SharedHeader() {
  return (
    <header className="page-header">
      <div className="title-mask">
        <h1>{t("app.brand")}</h1>
      </div>
      <div className="header-actions">
        <LanguageToggle />
        <ThemeToggle />
        <a className="action-button secondary" href="/">
          {t("shared.headerCta")}
        </a>
      </div>
    </header>
  );
}

function SharedError() {
  useLocale();
  useEffect(() => {
    document.title = t("shared.errorDocTitle");
  }, []);

  return (
    <main className="app shared-result-page shared-error">
      <SharedHeader />
      <section className="recovery-card" role="alert">
        <h2>{t("shared.errorTitle")}</h2>
        <p>{t("shared.errorBody")}</p>
        <div className="recovery-actions">
          <a className="action-button primary" href="/">
            {t("shared.errorCta")}
          </a>
        </div>
      </section>
    </main>
  );
}

/** `/r?d=...` 공유 링크를 앱과 동일한 다크 아레나 화면으로 렌더링한다. */
export function SharedResultPage() {
  const locale = useLocale();
  const result = useMemo(() => decodeSharedResult(readShareToken()), []);
  const finaleRef = useRef<HTMLElement | null>(null);
  const percentileRef = useRef<HTMLSpanElement | null>(null);
  const [confettiTrigger, setConfettiTrigger] = useState(0);
  const onTierSlam = useCallback(() => setConfettiTrigger((value) => value + 1), []);

  const winTrades = result ? Math.round((result.tradesCount * result.winRatePct) / 100) : 0;
  const disposition: DispositionInsight = {
    winTrades,
    lossTrades: result ? Math.max(0, result.tradesCount - winTrades) : 0,
    avgWinHold: result?.avgWinHold ?? 0,
    avgLossHold: result?.avgLossHold ?? 0,
    ratio:
      result && result.avgWinHold > 0 ? result.avgLossHold / result.avgWinHold : null,
    message: result?.dispositionMessage ?? "",
    tag: result?.dispositionTag ?? "",
  };

  const tier: Tier = result?.tier ?? "브론즈";
  const isWin = result?.isWin ?? false;
  const percentile = result?.percentile ?? null;
  const totalReturnPct = result?.totalReturnPct ?? 0;
  const benchmarkReturnPct = result?.benchmarkReturnPct ?? 0;
  const maxHold = Math.max(disposition.avgWinHold, disposition.avgLossHold, 1);
  const winWidth = (disposition.avgWinHold / maxHold) * 100;
  const lossWidth = (disposition.avgLossHold / maxHold) * 100;
  const mineRace = Math.max(0, Math.min(100, totalReturnPct));
  const benchRace = Math.max(0, Math.min(100, benchmarkReturnPct));

  useFinishChoreography({
    scopeRef: finaleRef,
    percentileRef,
    isWin,
    percentile,
    mineRace,
    benchRace,
    winWidth,
    lossWidth,
    onTierSlam,
  });

  useEffect(() => {
    if (result) {
      document.title = t("shared.title", {
        name: displayNickname(result.nickname),
        years: formatYears(result.years),
      });
    }
  }, [result, locale]);

  if (!result) return <SharedError />;

  const returnTone = result.totalReturnPct > 0 ? "up" : result.totalReturnPct < 0 ? "down" : "";
  const targetDays = result.years * 250;

  return (
    <main className="app is-finish-result shared-result-page">
      <SharedHeader />
      <section className="account-bar" aria-label={t("shared.finalAccountAria")}>
        <span className="account-label">
          {t("shared.finalCapital", { name: displayNickname(result.nickname) })}
        </span>
        <span className="account-value-wrap">
          <strong className="account-value">{formatKrw(result.finalCapitalKrw)}</strong>
        </span>
        <span className={`account-return ${returnTone}`}>
          {t("shared.cumulativeReturn", { pct: signed(result.totalReturnPct) })}
        </span>
        <span className="account-days">
          {t("shared.cumulativeDays", { days: formatInteger(result.cumulativeDays) })}
        </span>
      </section>
      <div
        className="game-progress"
        role="progressbar"
        aria-label={t("shared.progressAria", { years: formatYears(result.years) })}
        aria-valuenow={targetDays}
        aria-valuemin={0}
        aria-valuemax={targetDays}
      >
        <div className="game-progress-fill is-active" style={{ width: "100%" }} />
      </div>

      <div className="action-slot is-finish-result" aria-live="polite">
        <section
          className={`finish-card ${result.isWin ? "win" : "lose"}`}
          aria-label={t("shared.resultAria", { name: displayNickname(result.nickname) })}
          ref={finaleRef}
        >
          <TierConfetti tier={result.tier} isWin={result.isWin} trigger={confettiTrigger} />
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
            percentileRef={percentileRef}
            heading={t("shared.heading", {
              name: displayNickname(result.nickname),
              years: formatYears(result.years),
              mode: timingModeLabel(result.mode),
            })}
          />
        </section>
        <div className="shared-cta">
          <a className="action-button primary" href="/">
            {t("shared.cta")}
          </a>
        </div>
      </div>
    </main>
  );
}
