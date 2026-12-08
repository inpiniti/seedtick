import { useEffect, useRef, useState } from "react";
import { fetchPlayerStats } from "../api";
import { EASE, gsap, prefersReducedMotion, useGSAP } from "../motion/gsapSetup";
import { tierClass } from "../tier";
import type { ChallengeYears, PlayerStatsResponse } from "../types";
import { RankProfileCard } from "./RankProfileCard";
import { ThemeToggle } from "./ThemeToggle";
import { BarCompareChart, ScatterChart, TierDistribution, TrendChart } from "./PlayerCharts";

interface PlayerStatsPageProps {
  nickname: string;
  myNickname: string;
  onBack: () => void;
  onNavigate: (nickname: string) => void;
}

const YEAR_TABS: { value: ChallengeYears | null; label: string }[] = [
  { value: null, label: "전체" },
  { value: 1, label: "1년" },
  { value: 3, label: "3년" },
  { value: 5, label: "5년" },
  { value: 10, label: "10년" },
];

const MODE_LABEL: Record<string, string> = { "1s": "1초", "3s": "3초", "5s": "5초", manual: "수동" };

function signed(value: number, digits = 2): string {
  return `${value > 0 ? "+" : ""}${value.toFixed(digits)}%`;
}

function dateLabel(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? "" : date.toLocaleDateString("ko-KR");
}

function growthMessage(data: PlayerStatsResponse): string {
  const trend = data.trend;
  if (trend.length < 3) return "3판 이상 완주하면 실력 변화 추이가 더 정확해져요.";
  const first = trend[Math.min(2, trend.length - 1)].rolling_avg_pct;
  const last = trend[trend.length - 1].rolling_avg_pct;
  const diff = Math.round((last - first) * 10) / 10;
  if (diff > 0.5) return `처음보다 최근 연환산 초과수익이 ${signed(diff, 1)}p 좋아졌어요.`;
  if (diff < -0.5) return `최근 초과수익이 ${signed(diff, 1)}p 낮아졌어요. 잠깐 쉬어가도 좋아요.`;
  return "초과수익 흐름이 꾸준히 유지되고 있어요.";
}

function frequencyMessage(data: PlayerStatsResponse): string {
  const points = data.scatter;
  if (points.length < 3) return "거래 빈도와 성적의 관계를 보려면 기록이 더 필요해요.";
  const low = points.filter((point) => point.participation_pct <= 20);
  const high = points.filter((point) => point.participation_pct >= 40);
  if (!low.length || !high.length) return "참여율이 다양한 판이 쌓이면 과매매 여정을 알 수 있어요.";
  const lowWins = low.filter((point) => point.is_win).length / low.length;
  const highWins = high.filter((point) => point.is_win).length / high.length;
  if (lowWins > highWins + 0.15) return `거래를 아낀 판의 승률이 더 높아요 (${Math.round(lowWins * 100)}% vs ${Math.round(highWins * 100)}%).`;
  if (highWins > lowWins + 0.15) return `적극적으로 거래한 판의 승률이 더 높아요 (${Math.round(highWins * 100)}% vs ${Math.round(lowWins * 100)}%).`;
  return "거래 빈도와 승률의 뚜렷한 차이는 아직 없어요.";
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
          const message = err instanceof Error ? err.message : "통계를 불러오지 못했어요.";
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

  return (
    <section className="ps-page" ref={pageRef} aria-label={`${nickname}의 통계`}>
      <header className="lb-page-head">
        <button type="button" className="lb-back" onClick={onBack} aria-label="이전 화면으로 돌아가기">
          <span aria-hidden="true">←</span> 뒤로
        </button>
        <div className="lb-page-title">
          <h1>{nickname}의 통계</h1>
          <p>로그인 없는 공개 프로필 · 같은 닉네임의 기록이 함께 집계돼요.</p>
        </div>
        <div className="lb-page-actions">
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
          placeholder="다른 닉네임 통계 보기"
          aria-label="닉네임 검색"
          maxLength={12}
        />
        <button type="submit" disabled={!search.trim()}>
          통계 보기
        </button>
        <button type="button" className="lb-search-mine" onClick={() => onNavigate(myNickname)}>
          내 통계
        </button>
      </form>

      <div className="ps-years" role="group" aria-label="챌린지 기간 필터">
        {YEAR_TABS.map((tab) => (
          <button
            key={tab.label}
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
        <div className="ps-loading" aria-label="불러오는 중">
          {[0, 1, 2, 3].map((index) => (
            <div key={index} className="ps-skeleton" />
          ))}
        </div>
      )}

      {!loading && error && (
        <div className="ps-card ps-error">
          <p>{error}</p>
          <button type="button" className="action-button secondary" onClick={() => setRetryKey((key) => key + 1)}>
            다시 시도하기
          </button>
        </div>
      )}

      {!loading && !error && data && summary && (
        <div className="ps-list">
          {data.note && <p className="ps-note">{data.note}</p>}
          {summary.records === 0 && (
            <div className="ps-card ps-empty">
              <strong>아직 완주 기록이 없어요.</strong>
              <p>챌린지를 완주하면 이 닉네임의 통계가 자동으로 쌓여요.</p>
            </div>
          )}

          {summary.records > 0 && (
            <>
              {data.rank_profile?.registered && (
                <RankProfileCard profile={data.rank_profile} heading="누적 티어" className="ps-rank" />
              )}

              <div className="ps-kpis">
                <div className="ps-kpi">
                  <span>완주</span>
                  <strong>{summary.records}판</strong>
                </div>
                <div className="ps-kpi">
                  <span>S&amp;P500 승률</span>
                  <strong>{summary.win_rate_pct.toFixed(1)}%</strong>
                </div>
                <div className="ps-kpi">
                  <span>최고 티어</span>
                  <strong className={`tier-badge ${summary.best_tier ? tierClass(summary.best_tier) : ""}`}>
                    {summary.best_tier ?? "—"}
                  </strong>
                </div>
                <div className="ps-kpi">
                  <span>평균 초과수익</span>
                  <strong className={summary.avg_excess_cagr_pct >= 0 ? "up" : "down"}>
                    {signed(summary.avg_excess_cagr_pct)}p
                  </strong>
                </div>
                <div className="ps-kpi">
                  <span>전체 위치</span>
                  <strong>{summary.percentile !== null ? `상위 ${summary.percentile}%` : "—"}</strong>
                </div>
                <div className="ps-kpi">
                  <span>최대 낙폭</span>
                  <strong>{summary.mdd_pct !== null ? `-${summary.mdd_pct.toFixed(1)}%` : "—"}</strong>
                </div>
              </div>

              <div className="ps-card">
                <div className="ps-card-head">
                  <h2>매매 성향</h2>
                  <span>Level A · 최근 기록부터 적용</span>
                </div>
                <div className="ps-traits">
                  <div>
                    <span>평균 손익비</span>
                    <strong>{summary.payoff_ratio !== null ? `${summary.payoff_ratio.toFixed(2)} : 1` : "—"}</strong>
                  </div>
                  <div>
                    <span>매매 성향</span>
                    <strong>{summary.archetype ?? "기록 수집 중"}</strong>
                  </div>
                  <div>
                    <span>패스 회피율</span>
                    <strong>
                      {summary.pass_dodge_rate_pct !== null ? `${summary.pass_dodge_rate_pct.toFixed(1)}%` : "—"}
                    </strong>
                  </div>
                </div>
                <p className="ps-hint">총 거래 {summary.total_trades}회 · {(summary.level_a_count)}판의 세부 지표가 있어요.</p>
              </div>

              <div className="ps-card">
                <div className="ps-card-head">
                  <h2>성장 추이</h2>
                  <span>연환산 초과수익률 · 회색 점선은 최근 5판 평균</span>
                </div>
                <TrendChart points={data.trend} />
                <p className="ps-insight">{growthMessage(data)}</p>
              </div>

              <div className="ps-grid">
                <div className="ps-card">
                  <div className="ps-card-head">
                    <h2>속도별 상성</h2>
                    <span>직감형 vs 숙고형</span>
                  </div>
                  <BarCompareChart
                    items={data.modes.map((mode) => ({
                      label: MODE_LABEL[mode.mode] ?? mode.mode,
                      value: mode.avg_excess_cagr_pct,
                      caption: `${mode.records}판 · 승률 ${mode.win_rate_pct.toFixed(0)}%`,
                      negative: mode.avg_excess_cagr_pct < 0,
                    }))}
                  />
                </div>
                <div className="ps-card">
                  <div className="ps-card-head">
                    <h2>기간별 적성</h2>
                    <span>평균 수익률 · 티어 분포</span>
                  </div>
                  <BarCompareChart
                    items={data.years.map((item) => ({
                      label: `${item.years}년`,
                      value: item.avg_return_pct,
                      caption: `${item.records}판 · 승률 ${item.win_rate_pct.toFixed(0)}%`,
                      negative: item.avg_return_pct < 0,
                    }))}
                  />
                  <div className="ps-tier-groups">
                    {data.years.map((item) => (
                      <div key={item.years}>
                        <span>{item.years}년</span>
                        <TierDistribution tiers={item.tiers} />
                      </div>
                    ))}
                  </div>
                </div>
              </div>

              <div className="ps-card">
                <div className="ps-card-head">
                  <h2>거래 빈도 vs 수익률</h2>
                  <span>점 하나가 완주 1판 · 초과수익 기준</span>
                </div>
                <ScatterChart points={data.scatter} />
                <p className="ps-insight">{frequencyMessage(data)}</p>
              </div>

              {data.level_b.rounds > 0 && (
                <div className="ps-card">
                  <div className="ps-card-head">
                    <h2>라운드 DNA</h2>
                    <span>Level B · {data.level_b.rounds}라운드 분석</span>
                  </div>
                  <div className="ps-traits">
                    <div>
                      <span>최대 평가익(MFE)</span>
                      <strong>
                        {data.level_b.avg_mfe_pct !== null ? signed(data.level_b.avg_mfe_pct, 1) : "—"}
                      </strong>
                    </div>
                    <div>
                      <span>최대 평가손(MAE)</span>
                      <strong>
                        {data.level_b.avg_mae_pct !== null ? signed(data.level_b.avg_mae_pct, 1) : "—"}
                      </strong>
                    </div>
                    <div>
                      <span>수익 포착률</span>
                      <strong>
                        {data.level_b.capture_ratio_pct !== null ? `${data.level_b.capture_ratio_pct.toFixed(0)}%` : "—"}
                      </strong>
                    </div>
                  </div>
                  <BarCompareChart
                    items={data.level_b.markets.slice(0, 6).map((group) => ({
                      label: group.label,
                      value: group.avg_pnl_pct,
                      caption: `${group.rounds}라운드 · 승률 ${group.win_rate_pct.toFixed(0)}%`,
                      negative: group.avg_pnl_pct < 0,
                    }))}
                  />
                  <BarCompareChart
                    items={data.level_b.contexts.map((group) => ({
                      label: group.label,
                      value: group.avg_pnl_pct,
                      caption: `${group.rounds}라운드 · 승률 ${group.win_rate_pct.toFixed(0)}%`,
                      negative: group.avg_pnl_pct < 0,
                    }))}
                  />
                </div>
              )}

              {data.recent.length > 0 && (
                <div className="ps-card">
                  <div className="ps-card-head">
                    <h2>최근 완주</h2>
                    <span>최대 8판</span>
                  </div>
                  <ul className="ps-recents">
                    {data.recent.map((item) => (
                      <li key={item.game_id}>
                        <span className={`tier-badge ${tierClass(item.tier)}`}>{item.tier}</span>
                        <span className="ps-recent-meta">
                          {item.years}년 · 거래 {item.trades_count}회 · {dateLabel(item.created_at)}
                        </span>
                        <span className={`ps-recent-return ${item.is_win ? "up" : "down"}`}>
                          {signed(item.total_return_pct)}
                          <small>{signed(item.excess_cagr_pct)}p</small>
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
