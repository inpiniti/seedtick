import { useEffect, useRef, useState } from "react";
import { fetchLeaderboard, fetchTierLeaderboard } from "../api";
import { getClientId } from "../clientId";
import {
  displayNickname,
  formatInteger,
  formatPct,
  formatRank,
  formatSignedPct,
  formatYears,
  localizeError,
  relativeTime,
  t,
  tierLabel,
  timingModeLabel,
  useLocale,
} from "../i18n";
import { EASE, gsap, prefersReducedMotion, useGSAP } from "../motion/gsapSetup";
import { useOdometer } from "../motion/useOdometer";
import { useSlidingIndicator } from "../motion/useSlidingIndicator";
import { tierClass } from "../tier";
import type {
  ChallengeYears,
  LeaderboardPeriod,
  LeaderboardResponse,
  TierLeaderboardResponse,
} from "../types";
import { LanguageToggle } from "./LanguageToggle";
import { ThemeToggle } from "./ThemeToggle";

interface LeaderboardPageProps {
  initialYears: ChallengeYears;
  gameId: string | null;
  myNickname: string;
  onBack: () => void;
  onPlayerStats: (nickname: string) => void;
}

type Board = "records" | "tier";

const YEAR_VALUES: ChallengeYears[] = [1, 3, 5, 10];
const PERIOD_VALUES: LeaderboardPeriod[] = ["today", "week", "month", "all"];
const PERIOD_LABEL_KEYS = {
  today: "lb.periodToday",
  week: "lb.periodWeek",
  month: "lb.periodMonth",
  all: "lb.periodAll",
} as const;

/** 순위표는 팝업이 아니라 100dvh를 채우는 독립 화면이다. 목록 수와 무관하게 상단 컨트롤 위치가 고정된다. */
export function LeaderboardPage({
  initialYears,
  gameId,
  myNickname,
  onBack,
  onPlayerStats,
}: LeaderboardPageProps) {
  const [board, setBoard] = useState<Board>("records");
  const [years, setYears] = useState<ChallengeYears>(initialYears);
  const [period, setPeriod] = useState<LeaderboardPeriod>("all");
  const [search, setSearch] = useState("");
  const [data, setData] = useState<LeaderboardResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [retryKey, setRetryKey] = useState(0);
  const [tierData, setTierData] = useState<TierLeaderboardResponse | null>(null);
  const [tierLoading, setTierLoading] = useState(false);
  const [tierError, setTierError] = useState<string | null>(null);
  const [tierRetryKey, setTierRetryKey] = useState(0);
  const pageRef = useRef<HTMLElement | null>(null);
  const boardTabsRef = useRef<HTMLDivElement | null>(null);
  const tabsRef = useRef<HTMLDivElement | null>(null);
  const filtersRef = useRef<HTMLDivElement | null>(null);
  const boardPillRef = useSlidingIndicator(boardTabsRef, "button.active", [board]);
  const yearsPillRef = useSlidingIndicator(tabsRef, "button.active", [years]);
  const periodPillRef = useSlidingIndicator(filtersRef, "button.active", [period]);
  useLocale();

  const yearOptions = YEAR_VALUES.map((value) => ({ value, label: formatYears(value) }));
  const periodOptions = PERIOD_VALUES.map((value) => ({
    value,
    label: t(PERIOD_LABEL_KEYS[value]),
  }));

  // 요약 수치는 로딩 → 데이터 도착 시 0에서 목표값으로 카운트업한다.
  const summaryCountRef = useOdometer(
    data?.stats.count ?? 0,
    (value) => formatInteger(value),
    0,
  );
  const summaryAvgRef = useOdometer(
    data?.stats.avg_return_pct ?? 0,
    (value) => formatSignedPct(value),
    0,
  );
  const summaryWinRef = useOdometer(
    data?.stats.win_rate_pct ?? 0,
    (value) => formatPct(value, 1),
    0,
  );

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    void fetchLeaderboard(years, period, gameId)
      .then((res) => {
        if (!cancelled) setData(res);
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setError(
            localizeError(err instanceof Error ? err.message : null) ?? t("error.leaderboard"),
          );
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [years, period, gameId, retryKey]);

  useEffect(() => {
    if (board !== "tier") return;
    let cancelled = false;
    setTierLoading(true);
    setTierError(null);
    void getClientId()
      .then((clientId) => fetchTierLeaderboard(clientId))
      .then((res) => {
        if (!cancelled) setTierData(res);
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setTierError(
            localizeError(err instanceof Error ? err.message : null) ?? t("lb.tierError"),
          );
        }
      })
      .finally(() => {
        if (!cancelled) setTierLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [board, tierRetryKey]);

  // 페이지 진입: 헤더·탭·필터·요약 바를 리듬감 있게 스태거 슬라이드인한다.
  useGSAP(
    () => {
      const page = pageRef.current;
      if (!page || prefersReducedMotion()) return;
      gsap.fromTo(
        page.querySelectorAll(".lb-page-head > *, .lb-board-tabs, .lb-tabs, .lb-filter-row, .lb-summary"),
        { y: 16, opacity: 0 },
        { y: 0, opacity: 1, stagger: 0.06, duration: 0.46, ease: EASE.slide, clearProps: "transform,opacity" },
      );
    },
    { scope: pageRef },
  );

  useGSAP(
    () => {
      const page = pageRef.current;
      if (!page || prefersReducedMotion()) return;
      gsap.fromTo(
        page.querySelectorAll(".lb-row"),
        { x: 22, opacity: 0 },
        { x: 0, opacity: 1, stagger: 0.035, duration: 0.36, ease: "power3.out", clearProps: "transform,opacity" },
      );
      // 내 기록은 목록 정착 후 한 번 네온 펄스로 하이라이트한다.
      const mine = page.querySelector<HTMLElement>(".lb-row.mine");
      if (mine) {
        gsap.fromTo(
          mine,
          { boxShadow: "0 0 0 0 rgba(77, 141, 255, 0)" },
          {
            boxShadow: "0 0 22px 2px rgba(77, 141, 255, 0.42)",
            duration: 0.34,
            delay: 0.5,
            yoyo: true,
            repeat: 1,
            ease: "power2.out",
            clearProps: "boxShadow",
          },
        );
      }
    },
    { scope: pageRef, dependencies: [data?.entries, tierData?.entries], revertOnUpdate: true },
  );

  const tierMine = tierData?.entries.find((entry) => entry.is_mine) ?? null;

  return (
    <section className="lb-page" ref={pageRef} aria-label={t("lb.aria")}>
      <header className="lb-page-head">
        <button
          type="button"
          className="lb-back"
          onClick={onBack}
          aria-label={t("lb.backAria")}
        >
          <span aria-hidden="true">←</span> {t("lb.back")}
        </button>
        <div className="lb-page-title">
          <h1>{t("lb.title")}</h1>
          <p>{board === "records" ? t("lb.subtitleRecords") : t("lb.subtitleTier")}</p>
        </div>
        <div className="lb-page-actions">
          <LanguageToggle />
          <ThemeToggle />
        </div>
      </header>

      {/* 닉네임 검색·내 통계 진입. 로그인 없이 닉네임만으로 공개 프로필을 연다. */}
      <form
        className="lb-search"
        onSubmit={(event) => {
          event.preventDefault();
          const name = search.trim();
          if (name) onPlayerStats(name);
        }}
      >
        <input
          type="search"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          placeholder={t("lb.searchPlaceholder")}
          aria-label={t("lb.searchAria")}
          maxLength={12}
        />
        <button type="submit" disabled={!search.trim()}>
          {t("lb.viewStats")}
        </button>
        <button
          type="button"
          className="lb-search-mine"
          onClick={() => onPlayerStats(myNickname)}
          title={t("lb.mineTitle")}
        >
          {t("lb.mine")}
        </button>
      </form>

      {/* 보드 전환: 완주 1판 기록 vs 닉네임 누적 티어 */}
      <div className="lb-board-tabs" ref={boardTabsRef} role="tablist" aria-label={t("lb.boardAria")}>
        <span className="sliding-pill" ref={boardPillRef} aria-hidden="true" />
        <button
          type="button"
          role="tab"
          aria-selected={board === "records"}
          className={board === "records" ? "active" : ""}
          onClick={() => setBoard("records")}
        >
          {t("lb.boardRecords")}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={board === "tier"}
          className={board === "tier" ? "active" : ""}
          onClick={() => setBoard("tier")}
        >
          {t("lb.boardTier")}
        </button>
      </div>

      {board === "records" ? (
        <>
          {/* 1차 필터: 보드를 전환하는 언더라인 탭 */}
          <div className="lb-tabs" ref={tabsRef} role="group" aria-label={t("lb.yearsAria")}>
            <span className="sliding-pill" ref={yearsPillRef} aria-hidden="true" />
            {yearOptions.map((option) => (
              <button
                key={option.value}
                type="button"
                className={years === option.value ? "active" : ""}
                aria-pressed={years === option.value}
                onClick={() => setYears(option.value)}
              >
                {option.label}
              </button>
            ))}
          </div>

          {/* 2차 필터: 같은 보드 안에서 집계 범위를 좁히는 캡슐 칩 */}
          <div className="lb-filter-row">
            <span className="lb-filter-label">{t("lb.filterLabel")}</span>
            <div className="lb-filters" ref={filtersRef} role="group" aria-label={t("lb.periodAria")}>
              <span className="sliding-pill" ref={periodPillRef} aria-hidden="true" />
              {periodOptions.map((option) => (
                <button
                  key={option.value}
                  type="button"
                  className={period === option.value ? "active" : ""}
                  aria-pressed={period === option.value}
                  onClick={() => setPeriod(option.value)}
                >
                  {option.label}
                </button>
              ))}
            </div>
          </div>

          {/* 로딩 중에도 같은 높이를 유지해 탭 전환 시 리스트가 튀지 않는다. */}
          <div className="lb-summary" aria-live="polite">
            {data && !loading && !error ? (
              <>
                <span>
                  {t("lb.countPrefix")}
                  <strong ref={summaryCountRef}>{formatInteger(data.stats.count)}</strong>
                  {t("lb.countSuffix")}
                </span>
                <span>
                  {t("lb.avgPrefix")}
                  <strong ref={summaryAvgRef}>{formatSignedPct(data.stats.avg_return_pct)}</strong>
                </span>
                <span>
                  {t("lb.winRateLabel")}{" "}
                  <strong ref={summaryWinRef}>{formatPct(data.stats.win_rate_pct, 1)}</strong>
                </span>
              </>
            ) : (
              <>
                <span className="lb-summary-skeleton" />
                <span className="lb-summary-skeleton" />
                <span className="lb-summary-skeleton" />
              </>
            )}
          </div>

          <div className="lb-list">
            {loading && (
              <div className="lb-placeholder" aria-label={t("lb.loadingAria")}>
                {[0, 1, 2, 3, 4, 5].map((index) => (
                  <div key={index} className="lb-skeleton" />
                ))}
              </div>
            )}

            {!loading && error && (
              <div className="lb-placeholder">
                <p>{error}</p>
                <button
                  type="button"
                  className="action-button secondary"
                  onClick={() => setRetryKey((key) => key + 1)}
                >
                  {t("app.errorRetry")}
                </button>
              </div>
            )}

            {!loading && !error && data && data.entries.length === 0 && (
              <div className="lb-placeholder">
                <p>{t("lb.empty")}</p>
                <p className="lb-hint">{t("lb.emptyHint")}</p>
              </div>
            )}

            {!loading && !error && data && data.entries.length > 0 && (
              <ol className="lb-rows">
                {data.entries.map((entry) => {
                  const name = displayNickname(entry.nickname);
                  return (
                    <li key={entry.game_id} className={`lb-row ${entry.is_mine ? "mine" : ""}`}>
                      <span className="lb-rank">{formatInteger(entry.rank)}</span>
                      <span className={`tier-badge ${tierClass(entry.tier)}`}>
                        {tierLabel(entry.tier)}
                      </span>
                      <span className="lb-name">
                        <button
                          type="button"
                          className="lb-nickname-link"
                          onClick={() => onPlayerStats(entry.nickname)}
                          title={t("lb.nicknameTitle", { name })}
                        >
                          <strong>{name}</strong>
                        </button>
                        <small>
                          {t("lb.rowMeta", {
                            mode: timingModeLabel(entry.speed_mode),
                            trades: formatInteger(entry.trades_count),
                            time: relativeTime(entry.created_at),
                          })}
                        </small>
                      </span>
                      <span className={`lb-return ${entry.is_win ? "up" : "down"}`}>
                        <strong>{formatSignedPct(entry.total_return_pct)}</strong>
                        <small>{entry.is_win ? t("lb.win") : t("lb.loss")}</small>
                      </span>
                    </li>
                  );
                })}
              </ol>
            )}
          </div>

          {!loading && !error && data?.me && (
            <footer className="lb-me">
              {t("lb.meFooter", {
                rank: formatRank(data.me.rank),
                total: formatInteger(data.me.total),
              })}
              <span>{t("lb.top", { pct: formatInteger(data.me.percentile) })}</span>
            </footer>
          )}
        </>
      ) : (
        <>
          <div className="lb-summary lb-summary-tier" aria-live="polite">
            <span>
              {t("lb.tierCountPrefix")}
              <strong>{formatInteger(tierData?.total ?? 0)}</strong>
              {t("lb.tierCountSuffix")}
            </span>
            <span>{t("lb.tierNote")}</span>
            <span>{t("lb.tierRankNote")}</span>
          </div>

          <div className="lb-list">
            {tierLoading && (
              <div className="lb-placeholder" aria-label={t("lb.loadingAria")}>
                {[0, 1, 2, 3, 4, 5].map((index) => (
                  <div key={index} className="lb-skeleton" />
                ))}
              </div>
            )}

            {!tierLoading && tierError && (
              <div className="lb-placeholder">
                <p>{tierError}</p>
                <button
                  type="button"
                  className="action-button secondary"
                  onClick={() => setTierRetryKey((key) => key + 1)}
                >
                  {t("app.errorRetry")}
                </button>
              </div>
            )}

            {!tierLoading && !tierError && tierData && tierData.entries.length === 0 && (
              <div className="lb-placeholder">
                <p>{t("lb.tierEmpty")}</p>
                <p className="lb-hint">{t("lb.tierEmptyHint")}</p>
              </div>
            )}

            {!tierLoading && !tierError && tierData && tierData.entries.length > 0 && (
              <ol className="lb-rows">
                {tierData.entries.map((entry) => {
                  const name = displayNickname(entry.nickname);
                  return (
                    <li
                      key={`${entry.rank}-${entry.nickname}`}
                      className={`lb-row lb-tier-row ${entry.is_mine ? "mine" : ""}`}
                    >
                      <span className="lb-rank">{formatInteger(entry.rank)}</span>
                      <span className={`tier-badge ${tierClass(entry.tier)}`}>
                        {tierLabel(entry.tier)}
                      </span>
                      <span className="lb-name">
                        <button
                          type="button"
                          className="lb-nickname-link"
                          onClick={() => onPlayerStats(entry.nickname)}
                          title={t("lb.nicknameTitle", { name })}
                        >
                          <strong>{name}</strong>
                        </button>
                        <small>
                          {t("lb.tierRowMeta", {
                            games: formatInteger(entry.games_played),
                            wins: formatInteger(entry.wins),
                            peak: tierLabel(entry.peak_tier),
                          })}
                        </small>
                      </span>
                      <span className="lb-tier-lp">
                        <strong>{t("lb.lp", { value: formatInteger(entry.rating) })}</strong>
                        <small>
                          {t("lb.lp", { value: formatInteger(entry.lp_in_tier) })}
                          {entry.win_streak > 0
                            ? ` · ${t("lb.tierWinStreak", { count: entry.win_streak })}`
                            : ""}
                        </small>
                      </span>
                    </li>
                  );
                })}
              </ol>
            )}
          </div>

          {!tierLoading && !tierError && tierMine && (
            <footer className="lb-me">
              {t("lb.tierMeFooter", {
                rank: formatRank(tierMine.rank),
                total: formatInteger(tierData?.total ?? 0),
              })}
              <span>
                {tierLabel(tierMine.tier)} · {t("lb.lp", { value: formatInteger(tierMine.rating) })}
              </span>
            </footer>
          )}
        </>
      )}
    </section>
  );
}
