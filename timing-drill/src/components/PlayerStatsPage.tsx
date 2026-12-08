import { useEffect, useRef, useState } from "react";
import { fetchPlayerStats } from "../api";
import {
  displayNickname,
  dispositionTagLabel,
  formatDate,
  formatInteger,
  formatPct,
  formatSignedPct,
  formatYears,
  localizeError,
  noteText,
  playerGroupLabel,
  t,
  tierLabel,
  timingModeLabel,
  useLocale,
} from "../i18n";
import { EASE, gsap, prefersReducedMotion, useGSAP } from "../motion/gsapSetup";
import { tierClass } from "../tier";
import type { ChallengeYears, PlayerStatsResponse } from "../types";
import { LanguageToggle } from "./LanguageToggle";
import { RankProfileCard } from "./RankProfileCard";
import { ThemeToggle } from "./ThemeToggle";
import { BarCompareChart, ScatterChart, TierDistribution, TrendChart } from "./PlayerCharts";

interface PlayerStatsPageProps {
  nickname: string;
  myNickname: string;
  onBack: () => void;
  onNavigate: (nickname: string) => void;
}

const YEAR_VALUES: (ChallengeYears | null)[] = [null, 1, 3, 5, 10];

function signedPoints(value: number, digits = 1): string {
  return `${value > 0 ? "+" : ""}${value.toFixed(digits)}`;
}

function growthMessage(data: PlayerStatsResponse): string {
  const trend = data.trend;
  if (trend.length < 3) return t("ps.growthNeedMore");
  const first = trend[Math.min(2, trend.length - 1)].rolling_avg_pct;
  const last = trend[trend.length - 1].rolling_avg_pct;
  const diff = Math.round((last - first) * 10) / 10;
  if (diff > 0.5) return t("ps.growthUp", { diff: signedPoints(diff) });
  if (diff < -0.5) return t("ps.growthDown", { diff: signedPoints(diff) });
  return t("ps.growthFlat");
}

function frequencyMessage(data: PlayerStatsResponse): string {
  const points = data.scatter;
  if (points.length < 3) return t("ps.freqNeedMore");
  const low = points.filter((point) => point.participation_pct <= 20);
  const high = points.filter((point) => point.participation_pct >= 40);
  if (!low.length || !high.length) return t("ps.freqNoSpread");
  const lowWins = low.filter((point) => point.is_win).length / low.length;
  const highWins = high.filter((point) => point.is_win).length / high.length;
  if (lowWins > highWins + 0.15) {
    return t("ps.freqLowBetter", {
      low: formatInteger(Math.round(lowWins * 100)),
      high: formatInteger(Math.round(highWins * 100)),
    });
  }
  if (highWins > lowWins + 0.15) {
    return t("ps.freqHighBetter", {
      high: formatInteger(Math.round(highWins * 100)),
      low: formatInteger(Math.round(lowWins * 100)),
    });
  }
  return t("ps.freqSame");
}

/** 닉네임별 공개 통계. 로그인 없이 누구나 열람할 수 있다. */
export function PlayerStatsPage({ nickname, myNickname, onBack, onNavigate }: PlayerStatsPageProps) {
  const [years, setYears] = useState<ChallengeYears | null>(null);
  const [search, setSearch] = useState("");
  const [data, setData] = useState<PlayerStatsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [retryKey, setRetryKey] = useState(0);
  const pageRef = useRef<HTMLElement | null>(null);
  useLocale();

  const yearTabs = YEAR_VALUES.map((value) => ({
    value,
    label: value === null ? t("lb.periodAll") : formatYears(value),
  }));

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    void fetchPlayerStats(nickname, years)
      .then((res) => {
        if (!cancelled) setData(res);
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          const message =
            localizeError(err instanceof Error ? err.message : null) ?? t("error.player");
          setError(message);
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [nickname, years, retryKey]);

  useGSAP(
    () => {
      const page = pageRef.current;
      if (!page || prefersReducedMotion()) return;
      gsap.fromTo(
        page.querySelectorAll(".ps-card, .ps-kpis > *"),
        { y: 14, opacity: 0 },
        { y: 0, opacity: 1, stagger: 0.045, duration: 0.42, ease: EASE.slide, clearProps: "transform,opacity" },
      );
    },
    { scope: pageRef, dependencies: [data?.nickname, years], revertOnUpdate: true },
  );

  const summary = data?.summary;

  const displayName = displayNickname(nickname);

  return (
    <section className="ps-page" ref={pageRef} aria-label={t("ps.aria", { name: displayName })}>
      <header className="lb-page-head">
        <button type="button" className="lb-back" onClick={onBack} aria-label={t("lb.backAria")}>
          <span aria-hidden="true">←</span> {t("lb.back")}
        </button>
        <div className="lb-page-title">
          <h1>{t("ps.title", { name: displayName })}</h1>
          <p>{t("ps.subtitle")}</p>
        </div>
        <div className="lb-page-actions">
          <LanguageToggle />
          <ThemeToggle />
        </div>
      </header>

      <form
        className="lb-search"
        onSubmit={(event) => {
          event.preventDefault();
          const name = search.trim();
          if (name) onNavigate(name);
        }}
      >
        <input
          type="search"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          placeholder={t("ps.searchPlaceholder")}
          aria-label={t("ps.searchAria")}
          maxLength={12}
        />
        <button type="submit" disabled={!search.trim()}>
          {t("ps.viewStats")}
        </button>
        <button type="button" className="lb-search-mine" onClick={() => onNavigate(myNickname)}>
          {t("ps.mine")}
        </button>
      </form>

      <div className="ps-years" role="group" aria-label={t("ps.yearsAria")}>
        {yearTabs.map((tab) => (
          <button
            key={tab.value ?? "all"}
            type="button"
            className={years === tab.value ? "active" : ""}
            aria-pressed={years === tab.value}
            onClick={() => setYears(tab.value)}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {loading && (
        <div className="ps-loading" aria-label={t("ps.loadingAria")}>
          {[0, 1, 2, 3].map((index) => (
            <div key={index} className="ps-skeleton" />
          ))}
        </div>
      )}

      {!loading && error && (
        <div className="ps-card ps-error">
          <p>{error}</p>
          <button type="button" className="action-button secondary" onClick={() => setRetryKey((key) => key + 1)}>
            {t("app.errorRetry")}
          </button>
        </div>
      )}

      {!loading && !error && data && summary && (
        <div className="ps-list">
          {data.note && <p className="ps-note">{noteText(data.note)}</p>}
          {summary.records === 0 && (
            <div className="ps-card ps-empty">
              <strong>{t("ps.emptyTitle")}</strong>
              <p>{t("ps.emptyBody")}</p>
            </div>
          )}

          {summary.records > 0 && (
            <>
              {data.rank_profile?.registered && (
                <RankProfileCard
                  profile={data.rank_profile}
                  heading={t("tier.headingStats")}
                  className="ps-rank"
                />
              )}

              <div className="ps-kpis">
                <div className="ps-kpi">
                  <span>{t("ps.kpiRuns")}</span>
                  <strong>{t("ps.kpiRunsValue", { count: formatInteger(summary.records) })}</strong>
                </div>
                <div className="ps-kpi">
                  <span>{t("ps.kpiWinRate")}</span>
                  <strong>{formatPct(summary.win_rate_pct, 1)}</strong>
                </div>
                <div className="ps-kpi">
                  <span>{t("ps.kpiBestTier")}</span>
                  <strong className={`tier-badge ${summary.best_tier ? tierClass(summary.best_tier) : ""}`}>
                    {summary.best_tier ? tierLabel(summary.best_tier) : "—"}
                  </strong>
                </div>
                <div className="ps-kpi">
                  <span>{t("ps.kpiAvgExcess")}</span>
                  <strong className={summary.avg_excess_cagr_pct >= 0 ? "up" : "down"}>
                    {formatSignedPct(summary.avg_excess_cagr_pct)}p
                  </strong>
                </div>
                <div className="ps-kpi">
                  <span>{t("ps.kpiPercentile")}</span>
                  <strong>
                    {summary.percentile !== null
                      ? t("ps.kpiTop", { pct: formatInteger(summary.percentile) })
                      : "—"}
                  </strong>
                </div>
                <div className="ps-kpi">
                  <span>{t("ps.kpiMdd")}</span>
                  <strong>{summary.mdd_pct !== null ? `-${formatPct(summary.mdd_pct, 1)}` : "—"}</strong>
                </div>
              </div>

              <div className="ps-card">
                <div className="ps-card-head">
                  <h2>{t("ps.traitsTitle")}</h2>
                  <span>{t("ps.traitsBadge")}</span>
                </div>
                <div className="ps-traits">
                  <div>
                    <span>{t("ps.payoff")}</span>
                    <strong>{summary.payoff_ratio !== null ? `${summary.payoff_ratio.toFixed(2)} : 1` : "—"}</strong>
                  </div>
                  <div>
                    <span>{t("ps.archetype")}</span>
                    <strong>
                      {summary.archetype ? dispositionTagLabel(summary.archetype) : t("ps.collecting")}
                    </strong>
                  </div>
                  <div>
                    <span>{t("ps.dodge")}</span>
                    <strong>
                      {summary.pass_dodge_rate_pct !== null ? formatPct(summary.pass_dodge_rate_pct, 1) : "—"}
                    </strong>
                  </div>
                </div>
                <p className="ps-hint">
                  {t("ps.traitHint", {
                    trades: formatInteger(summary.total_trades),
                    runs: formatInteger(summary.level_a_count),
                  })}
                </p>
              </div>

              <div className="ps-card">
                <div className="ps-card-head">
                  <h2>{t("ps.growthTitle")}</h2>
                  <span>{t("ps.growthBadge")}</span>
                </div>
                <TrendChart points={data.trend} />
                <p className="ps-insight">{growthMessage(data)}</p>
              </div>

              <div className="ps-grid">
                <div className="ps-card">
                  <div className="ps-card-head">
                    <h2>{t("ps.modeTitle")}</h2>
                    <span>{t("ps.modeBadge")}</span>
                  </div>
                  <BarCompareChart
                    items={data.modes.map((mode) => ({
                      label: timingModeLabel(mode.mode),
                      value: mode.avg_excess_cagr_pct,
                      caption: t("ps.captionRuns", {
                        runs: formatInteger(mode.records),
                        pct: mode.win_rate_pct.toFixed(0),
                      }),
                      negative: mode.avg_excess_cagr_pct < 0,
                    }))}
                  />
                </div>
                <div className="ps-card">
                  <div className="ps-card-head">
                    <h2>{t("ps.yearTitle")}</h2>
                    <span>{t("ps.yearBadge")}</span>
                  </div>
                  <BarCompareChart
                    items={data.years.map((item) => ({
                      label: formatYears(item.years),
                      value: item.avg_return_pct,
                      caption: t("ps.captionRuns", {
                        runs: formatInteger(item.records),
                        pct: item.win_rate_pct.toFixed(0),
                      }),
                      negative: item.avg_return_pct < 0,
                    }))}
                  />
                  <div className="ps-tier-groups">
                    {data.years.map((item) => (
                      <div key={item.years}>
                        <span>{formatYears(item.years)}</span>
                        <TierDistribution tiers={item.tiers} />
                      </div>
                    ))}
                  </div>
                </div>
              </div>

              <div className="ps-card">
                <div className="ps-card-head">
                  <h2>{t("ps.scatterTitle")}</h2>
                  <span>{t("ps.scatterBadge")}</span>
                </div>
                <ScatterChart points={data.scatter} />
                <p className="ps-insight">{frequencyMessage(data)}</p>
              </div>

              {data.level_b.rounds > 0 && (
                <div className="ps-card">
                  <div className="ps-card-head">
                    <h2>{t("ps.levelbTitle")}</h2>
                    <span>{t("ps.levelbBadge", { rounds: formatInteger(data.level_b.rounds) })}</span>
                  </div>
                  <div className="ps-traits">
                    <div>
                      <span>{t("ps.mfe")}</span>
                      <strong>
                        {data.level_b.avg_mfe_pct !== null ? formatSignedPct(data.level_b.avg_mfe_pct, 1) : "—"}
                      </strong>
                    </div>
                    <div>
                      <span>{t("ps.mae")}</span>
                      <strong>
                        {data.level_b.avg_mae_pct !== null ? formatSignedPct(data.level_b.avg_mae_pct, 1) : "—"}
                      </strong>
                    </div>
                    <div>
                      <span>{t("ps.capture")}</span>
                      <strong>
                        {data.level_b.capture_ratio_pct !== null ? formatPct(data.level_b.capture_ratio_pct, 0) : "—"}
                      </strong>
                    </div>
                  </div>
                  <BarCompareChart
                    items={data.level_b.markets.slice(0, 6).map((group) => ({
                      label: playerGroupLabel(group.label),
                      value: group.avg_pnl_pct,
                      caption: t("ps.captionRounds", {
                        rounds: formatInteger(group.rounds),
                        pct: group.win_rate_pct.toFixed(0),
                      }),
                      negative: group.avg_pnl_pct < 0,
                    }))}
                  />
                  <BarCompareChart
                    items={data.level_b.contexts.map((group) => ({
                      label: playerGroupLabel(group.label),
                      value: group.avg_pnl_pct,
                      caption: t("ps.captionRounds", {
                        rounds: formatInteger(group.rounds),
                        pct: group.win_rate_pct.toFixed(0),
                      }),
                      negative: group.avg_pnl_pct < 0,
                    }))}
                  />
                </div>
              )}

              {data.recent.length > 0 && (
                <div className="ps-card">
                  <div className="ps-card-head">
                    <h2>{t("ps.recentTitle")}</h2>
                    <span>{t("ps.recentBadge")}</span>
                  </div>
                  <ul className="ps-recents">
                    {data.recent.map((item) => (
                      <li key={item.game_id}>
                        <span className={`tier-badge ${tierClass(item.tier)}`}>
                          {tierLabel(item.tier)}
                        </span>
                        <span className="ps-recent-meta">
                          {t("ps.recentMeta", {
                            years: formatYears(item.years),
                            trades: formatInteger(item.trades_count),
                            date: formatDate(item.created_at),
                          })}
                        </span>
                        <span className={`ps-recent-return ${item.is_win ? "up" : "down"}`}>
                          {formatSignedPct(item.total_return_pct)}
                          <small>{formatSignedPct(item.excess_cagr_pct)}p</small>
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </>
          )}
        </div>
      )}
    </section>
  );
}
