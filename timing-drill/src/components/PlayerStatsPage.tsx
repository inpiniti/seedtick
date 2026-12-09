import { useEffect, useRef, useState } from "react";
import { Check, ChevronDown } from "lucide-react";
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
import { getStatsVersion, readPlayerStatsCache, writePlayerStatsCache } from "../playerStatsCache";
import { tierClass } from "../tier";
import type { ChallengeYears, PlayerGroupStat, PlayerStatsResponse } from "../types";
import { BackButton } from "./BackButton";
import { RankProfileCard } from "./RankProfileCard";
import { SettingsMenu } from "./SettingsMenu";
import { BarCompareChart, ScatterChart, TierDistribution, TrendChart } from "./PlayerCharts";

interface PlayerStatsPageProps {
  nickname: string;
  onBack: () => void;
  onNavigate: (nickname: string) => void;
}

const YEAR_VALUES: (ChallengeYears | null)[] = [null, 1, 3, 5, 10];

/** 라운드 DNA 막대를 그리는 기준. 수익률과 승률은 성질이 달라 한 막대에 섞지 않고 전환해서 본다. */
type LevelBMetric = "return" | "winRate";

function levelBMetricValue(group: PlayerGroupStat, metric: LevelBMetric): number {
  return metric === "return" ? group.avg_pnl_pct : group.win_rate_pct;
}

/** 선택한 지표 내림차순으로 정렬한다. 동률이면 표본이 많은 쪽을 먼저 둔다. */
function sortLevelBGroups(groups: PlayerGroupStat[], metric: LevelBMetric): PlayerGroupStat[] {
  return [...groups].sort(
    (a, b) =>
      levelBMetricValue(b, metric) - levelBMetricValue(a, metric) ||
      b.rounds - a.rounds ||
      a.label.localeCompare(b.label),
  );
}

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
export function PlayerStatsPage({ nickname, onBack, onNavigate }: PlayerStatsPageProps) {
  const [years, setYears] = useState<ChallengeYears | null>(null);
  const [search, setSearch] = useState("");
  // 이전 조회를 로컬에 캐시해 뒀으면 스켈레톤 없이 바로 보여준다.
  const [data, setData] = useState<PlayerStatsResponse | null>(
    () => readPlayerStatsCache(nickname, null)?.data ?? null,
  );
  const [loading, setLoading] = useState(() => readPlayerStatsCache(nickname, null) === null);
  const [error, setError] = useState<string | null>(null);
  const [retryKey, setRetryKey] = useState(0);
  const handledRetryRef = useRef(retryKey);
  const [yearsOpen, setYearsOpen] = useState(false);
  const [levelBMetric, setLevelBMetric] = useState<LevelBMetric>("return");
  const pageRef = useRef<HTMLElement | null>(null);
  const periodTriggerRef = useRef<HTMLButtonElement | null>(null);
  const periodSheetRef = useRef<HTMLElement | null>(null);
  useLocale();

  const yearTabs = YEAR_VALUES.map((value) => ({
    value,
    label: value === null ? t("ps.yearsAll") : formatYears(value),
  }));
  const currentYearLabel =
    yearTabs.find((tab) => tab.value === years)?.label ?? formatYears(1);

  const closePeriodPicker = () => {
    setYearsOpen(false);
    periodTriggerRef.current?.focus();
  };

  // 기간 하단 시트: 열리면 현재 선택에 포커스를 옮기고, Escape로 닫는다.
  useEffect(() => {
    if (!yearsOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") closePeriodPicker();
    };
    window.addEventListener("keydown", onKeyDown);
    const timer = window.setTimeout(() => {
      const sheet = periodSheetRef.current;
      sheet
        ?.querySelector<HTMLElement>('[aria-checked="true"]')
        ?.focus();
    }, 0);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [yearsOpen]);

  // 첫 조회만 서버에서 가져와 로컬에 캐시한다. 이후 진입은 캐시를 바로 보여주고,
  // 내 게임 완료로 버전이 올라간 경우에만 백그라운드로 다시 조회해 조용히 최신화한다.
  useEffect(() => {
    let cancelled = false;
    const forced = handledRetryRef.current !== retryKey;
    handledRetryRef.current = retryKey;
    const cached = forced ? null : readPlayerStatsCache(nickname, years);
    if (cached) {
      setData(cached.data);
      setError(null);
      setLoading(false);
      if (cached.version >= getStatsVersion()) return;
      void fetchPlayerStats(nickname, years)
        .then((res) => {
          if (cancelled) return;
          writePlayerStatsCache(nickname, years, res);
          setData(res);
        })
        .catch(() => {
          // 백그라운드 갱신에 실패하면 캐시 데이터를 그대로 보여준다.
        });
      return () => {
        cancelled = true;
      };
    }
    setLoading(true);
    setError(null);
    void fetchPlayerStats(nickname, years)
      .then((res) => {
        if (cancelled) return;
        writePlayerStatsCache(nickname, years, res);
        setData(res);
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

  // 국가별과 시장 상황별은 후보축이 달라 따로 묶되, 막대 눈금은 두 그룹이 같은 스케일을 쓴다.
  const levelBMarkets = data ? sortLevelBGroups(data.level_b.markets, levelBMetric) : [];
  const levelBContexts = data ? sortLevelBGroups(data.level_b.contexts, levelBMetric) : [];
  const levelBScaleMax = Math.max(
    1,
    ...[...levelBMarkets, ...levelBContexts].map((group) =>
      Math.abs(levelBMetricValue(group, levelBMetric)),
    ),
  );
  const levelBItems = (groups: PlayerGroupStat[]) =>
    groups.map((group) => ({
      label: playerGroupLabel(group.label),
      value: levelBMetricValue(group, levelBMetric),
      caption:
        levelBMetric === "return"
          ? t("ps.captionRounds", {
              rounds: formatInteger(group.rounds),
              pct: group.win_rate_pct.toFixed(0),
            })
          : t("ps.levelbCaptionWinRate", {
              rounds: formatInteger(group.rounds),
              ret: formatSignedPct(group.avg_pnl_pct, 1),
            }),
      negative: levelBMetric === "return" && group.avg_pnl_pct < 0,
      unsigned: levelBMetric === "winRate",
    }));

  const displayName = displayNickname(nickname);

  return (
    <section className="ps-page" ref={pageRef} aria-label={t("ps.aria", { name: displayName })}>
      <header className="lb-page-head">
        <BackButton label={t("lb.backAria")} onClick={onBack} />
        <div className="lb-page-title">
          <h1>{t("ps.title", { name: displayName })}</h1>
        </div>
        <div className="lb-page-actions">
          <SettingsMenu />
        </div>
      </header>

      <div className="ps-search-row">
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
        </form>

        {/* 기간은 선택 박스 하나로 두고, 누르면 하단 시트에서 고른다. */}
        <button
          type="button"
          className="ps-period-select"
          ref={periodTriggerRef}
          aria-haspopup="dialog"
          aria-expanded={yearsOpen}
          aria-label={t("ps.yearsAria")}
          onClick={() => setYearsOpen(true)}
        >
          <span className="ps-period-label">{t("ps.yearsLabel")}</span>
          <span className="ps-period-value">{currentYearLabel}</span>
          <ChevronDown size={16} aria-hidden="true" />
        </button>
      </div>

      {yearsOpen && (
        <div className="ps-period-overlay" onMouseDown={closePeriodPicker}>
          <section
            className="ps-period-sheet"
            ref={periodSheetRef}
            role="dialog"
            aria-modal="true"
            aria-label={t("ps.yearsSheetTitle")}
            onMouseDown={(event) => event.stopPropagation()}
          >
            <span className="ps-period-grab" aria-hidden="true" />
            <div className="ps-period-head">
              <h2>{t("ps.yearsSheetTitle")}</h2>
              <button
                type="button"
                className="ps-period-close"
                onClick={closePeriodPicker}
                aria-label={t("ps.yearsClose")}
              >
                ✕
              </button>
            </div>
            <div className="ps-period-options" role="radiogroup" aria-label={t("ps.yearsAria")}>
              {yearTabs.map((tab) => (
                <button
                  key={tab.value ?? "all"}
                  type="button"
                  role="radio"
                  aria-checked={years === tab.value}
                  className={years === tab.value ? "active" : ""}
                  onClick={() => {
                    setYears(tab.value);
                    closePeriodPicker();
                  }}
                >
                  <span>{tab.label}</span>
                  {years === tab.value && <Check size={18} aria-hidden="true" />}
                </button>
              ))}
            </div>
          </section>
        </div>
      )}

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
                  <div
                    className="ps-levelb-metric-toggle"
                    role="group"
                    aria-label={t("ps.levelbMetricAria")}
                  >
                    <button
                      type="button"
                      aria-pressed={levelBMetric === "return"}
                      className={levelBMetric === "return" ? "active" : ""}
                      onClick={() => setLevelBMetric("return")}
                    >
                      {t("ps.levelbMetricReturn")}
                    </button>
                    <button
                      type="button"
                      aria-pressed={levelBMetric === "winRate"}
                      className={levelBMetric === "winRate" ? "active" : ""}
                      onClick={() => setLevelBMetric("winRate")}
                    >
                      {t("ps.levelbMetricWinRate")}
                    </button>
                  </div>
                  {levelBMarkets.length > 0 && (
                    <section className="ps-levelb-group" aria-label={t("ps.levelbMarketsTitle")}>
                      <div className="ps-levelb-group-head">
                        <h3>{t("ps.levelbMarketsTitle")}</h3>
                        <span>
                          {t("ps.levelbMarketsCount", {
                            count: formatInteger(levelBMarkets.length),
                          })}
                        </span>
                      </div>
                      <BarCompareChart items={levelBItems(levelBMarkets)} scaleMax={levelBScaleMax} />
                    </section>
                  )}
                  {levelBContexts.length > 0 && (
                    <section className="ps-levelb-group" aria-label={t("ps.levelbContextsTitle")}>
                      <div className="ps-levelb-group-head">
                        <h3>{t("ps.levelbContextsTitle")}</h3>
                        <span>{t("ps.levelbContextHint")}</span>
                      </div>
                      <BarCompareChart items={levelBItems(levelBContexts)} scaleMax={levelBScaleMax} />
                    </section>
                  )}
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
