import { useEffect, useMemo, useRef, useState } from 'react';
import { DialogueStage } from './DialogueStage.tsx';
import { RelayChainPanel } from './RelayChainPanel.tsx';
import { SwingPlanCard } from './SwingPlanCard.tsx';
import { WeeklyReviewModal } from './WeeklyReviewModal.tsx';
import {
  SEASON_META,
  createDemoCandidates,
  createDemoPlan,
  createDemoSeason,
  createDemoSwingSteps,
} from './data/specialists.ts';
import {
  fetchSwingDashboard,
  fetchWeeklyReview,
  streamSwingDeliberation,
} from './services/relay.ts';
import { swingStepsToSceneplay } from './stageToSceneplay.ts';
import type {
  ExecutionMode,
  ModelPolicy,
  SwingCandidateSummary,
  SwingDashboardOverview,
  SwingDoneEvent,
  SwingMarket,
  SwingMetaEvent,
  SwingPlan,
  SwingPortfolioSummary,
  SwingSeasonSummary,
  SwingStepEvent,
  TraderProfile,
  WeeklyReviewResponse,
} from './types.ts';

const POLICY_HINT: Record<ModelPolicy, string> = {
  auto: '멀티 모델 자동 전환으로 안정적이고 풍부한 심의를 진행해요.',
  fast: '경량 고속 모델로 19동물 심의를 빠르게 이어가요.',
  deep: 'DeepSeek 심층 분석 우선 · 장애 시 고속 모델로 자동 전환돼요.',
};

export default function App() {
  const [query, setQuery] = useState('');
  const [market, setMarket] = useState<SwingMarket>('US');
  const [mode, setMode] = useState<ExecutionMode>('SHADOW');
  const [policy, setPolicy] = useState<ModelPolicy>('auto');
  const [profile, setProfile] = useState<TraderProfile>('beginner');

  const [dashboard, setDashboard] = useState<SwingDashboardOverview | null>(null);
  const [season, setSeason] = useState<SwingSeasonSummary>(() => createDemoSeason());
  const [candidates, setCandidates] = useState<SwingCandidateSummary[]>(() => createDemoCandidates());
  const [focusSectors, setFocusSectors] = useState<string[]>(['XLK', 'XLF', 'XLI']);
  const [portfolio, setPortfolio] = useState<SwingPortfolioSummary | null>(null);
  const [plan, setPlan] = useState<SwingPlan | null>(null);

  const [steps, setSteps] = useState<SwingStepEvent[]>([]);
  const [meta, setMeta] = useState<SwingMetaEvent | null>(null);
  const [done, setDone] = useState<SwingDoneEvent | null>(null);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [reviewOpen, setReviewOpen] = useState(false);
  const [reviewLoading, setReviewLoading] = useState(false);
  const [reviewError, setReviewError] = useState<string | null>(null);
  const [reviewData, setReviewData] = useState<WeeklyReviewResponse | null>(null);

  const [dark, setDark] = useState(
    () => window.matchMedia?.('(prefers-color-scheme: dark)').matches ?? false
  );
  const runTokenRef = useRef(0);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', dark);
  }, [dark]);

  useEffect(() => () => {
    runTokenRef.current += 1;
  }, []);

  useEffect(() => {
    let cancelled = false;
    fetchSwingDashboard(market)
      .then((data) => {
        if (cancelled) return;
        setDashboard(data);
        setSeason(data.season);
        if (data.candidates.length > 0) setCandidates(data.candidates);
        if (data.focus_sectors.length > 0) setFocusSectors(data.focus_sectors);
        setPortfolio(data.portfolio);
        if (data.latest_plan && steps.length === 0) {
          setPlan(data.latest_plan);
        }
      })
      .catch(() => {
        if (!cancelled) setDashboard(null);
      });
    return () => {
      cancelled = true;
    };
  }, [market]);

  const seasonMeta = SEASON_META[season.market_season];
  const play = useMemo(
    () =>
      swingStepsToSceneplay(
        steps,
        meta?.targetSymbol || query || candidates[0]?.symbol || 'NVDA',
        `${seasonMeta.emoji} ${seasonMeta.koLabel}`
      ),
    [steps, meta, query, candidates, seasonMeta]
  );

  const clearState = (): void => {
    runTokenRef.current += 1;
    setRunning(false);
    setSteps([]);
    setMeta(null);
    setDone(null);
    setError(null);
  };

  const startDeliberation = async (overrideQuery?: string): Promise<void> => {
    if (running) return;
    const trimmed = (overrideQuery ?? query).trim();
    const effectiveQuery = trimmed || 'AUTO';
    const token = ++runTokenRef.current;

    setRunning(true);
    setSteps([]);
    setMeta(null);
    setDone(null);
    setError(null);

    await streamSwingDeliberation(
      {
        query: effectiveQuery,
        market,
        mode,
        policy,
        profile,
      },
      (event) => {
        if (runTokenRef.current !== token) return;
        switch (event.type) {
          case 'meta':
            setMeta(event);
            break;
          case 'season':
            setSeason(event.data);
            break;
          case 'candidates':
            setFocusSectors(event.focus_sectors);
            if (event.candidates.length > 0) setCandidates(event.candidates);
            break;
          case 'step':
            setSteps((previous) =>
              [...previous.filter((item) => item.order !== event.order), event].sort(
                (a, b) => a.order - b.order
              )
            );
            break;
          case 'plan':
            setPlan(event.plan);
            break;
          case 'done':
            setDone(event);
            break;
          case 'error':
            setError(event.message);
            break;
        }
      }
    );

    if (runTokenRef.current === token) setRunning(false);
  };

  const runDemo = (): void => {
    runTokenRef.current += 1;
    setRunning(false);
    setError(null);
    const demoSeason = createDemoSeason();
    const demoPlan = createDemoPlan();
    const demoSteps = createDemoSwingSteps();
    setQuery('NVDA');
    setSeason(demoSeason);
    setCandidates(createDemoCandidates());
    setFocusSectors(['XLK', 'XLF', 'XLI']);
    setMeta({
      type: 'meta',
      plan_id: demoPlan.plan_id,
      market: 'US',
      query: 'NVDA',
      targetSymbol: 'NVDA',
      mode: 'SHADOW',
      policy: 'auto',
      total: demoSteps.length,
      us_date: demoPlan.us_date,
    });
    setSteps(demoSteps);
    setPlan(demoPlan);
    setDone({
      type: 'done',
      plan_id: demoPlan.plan_id,
      market_season: demoPlan.market_season,
      summary: demoPlan.summary_3lines[0] ?? '예시 심의를 완료했어요.',
      steps: demoSteps.length,
    });
  };

  const openWeeklyReview = async (): Promise<void> => {
    setReviewOpen(true);
    setReviewLoading(true);
    setReviewError(null);
    try {
      const res = await fetchWeeklyReview(14, policy);
      setReviewData(res);
    } catch (err) {
      setReviewError(err instanceof Error ? err.message : '주간 복기를 불러오지 못했어요.');
    } finally {
      setReviewLoading(false);
    }
  };

  const currentExposure = portfolio?.current_exposure_pct ?? 0;
  const targetExposure = plan?.target_equity_exposure_pct ?? Math.round((season.exposure_min_pct + season.exposure_max_pct) / 2);
  const portfolioAvailable = portfolio?.available === true;
  const shadowMode = (portfolio?.mode ?? mode) === 'SHADOW';
  const lastSyncedAt = portfolio?.synced_at
    ? new Date(portfolio.synced_at).toLocaleString('ko-KR', {
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
      })
    : null;
  const latestStep = steps.at(-1);

  return (
    <div className="ai-app">
      <header className="ai-topbar">
        <div className="dt-brand">
          <div className="dt-brand-mark" aria-hidden="true">SWING</div>
          <div>
            <h1>AI 스윙 위원회</h1>
            <p>24권 투자 원서 · 19마리 5개 데스크가 시장 계절과 손익비를 심사해요</p>
          </div>
        </div>
        <div className="sw-top-actions">
          <button type="button" className="ai-button" onClick={() => void openWeeklyReview()}>
            🦫 비버 주간 복기
          </button>
          <button
            type="button"
            className="dt-theme"
            onClick={() => setDark((value) => !value)}
            aria-label={dark ? '라이트 모드로 전환' : '다크 모드로 전환'}
          >
            {dark ? '라이트 모드' : '다크 모드'}
          </button>
        </div>
      </header>

      <section className="sw-strip" aria-label="시장 4계절 및 계좌 현황">
        <article className="sw-strip-card">
          <div className="sw-strip-head">
            <span className="sw-season-pill" data-season={season.market_season}>
              {season.emoji} {season.ko_label}
            </span>
            <span className="sw-conf-text">신뢰도 {Math.round(season.confidence * 100)}%</span>
            <span className="sw-band-text">
              허용 비중 {season.exposure_min_pct}~{season.exposure_max_pct}%
            </span>
          </div>

          <div className="sw-gauge-wrap" aria-label="계절 노출 비중 게이지">
            <div className="sw-gauge-track">
              <div
                className="sw-gauge-band"
                data-season={season.market_season}
                style={{
                  left: `${season.exposure_min_pct}%`,
                  width: `${Math.max(4, season.exposure_max_pct - season.exposure_min_pct)}%`,
                }}
                title={`계절 허용 밴드 ${season.exposure_min_pct}~${season.exposure_max_pct}%`}
              />
              <div
                className="sw-gauge-marker is-target"
                style={{ left: `${targetExposure}%` }}
                title={`목표 비중 ${targetExposure}%`}
              />
              <div
                className="sw-gauge-marker is-current"
                style={{ left: `${Math.min(100, currentExposure)}%` }}
                title={`현재 보유 ${currentExposure.toFixed(1)}%`}
              />
            </div>
            <div className="sw-gauge-legend">
              <span>목표 {targetExposure}%</span>
              <span>현재 보유 {currentExposure.toFixed(1)}%</span>
              {season.distribution_days_25d !== null ? (
                <span>분배일 {season.distribution_days_25d}회</span>
              ) : null}
              {season.vix !== null ? <span>VIX {season.vix.toFixed(1)}</span> : null}
            </div>
          </div>

          <div className="sw-chip-list">
            {season.reasons.slice(0, 3).map((reason, idx) => (
              <span key={`sr-${idx}`} className="sw-fact-chip">
                {reason}
              </span>
            ))}
          </div>
        </article>

        <article className="sw-strip-card">
          <div className="sw-strip-head">
            <strong>로컬 집행 계좌 · toss-broker</strong>
            <span className={`sw-mode-pill ${shadowMode ? '' : 'is-live'}`}>
              {shadowMode ? 'SHADOW · 가상 원장' : 'LIVE · 실계좌'}
            </span>
            <span
              className={`sw-sync-badge ${portfolioAvailable && !portfolio?.is_stale ? 'is-ok' : ''}`}
            >
              {!portfolioAvailable
                ? '집행기 미연결'
                : portfolio?.is_stale
                  ? '동기화 대기 중'
                  : '동기화 완료'}
            </span>
          </div>

          <div className="sw-account-nums">
            <div>
              <span>총 평가자산</span>
              <strong>
                {portfolioAvailable
                  ? `$${portfolio!.total_equity_usd.toLocaleString('en-US', { maximumFractionDigits: 0 })}`
                  : '—'}
              </strong>
            </div>
            <div>
              <span>가용 현금</span>
              <strong>
                {portfolioAvailable
                  ? `$${portfolio!.cash_usd.toLocaleString('en-US', { maximumFractionDigits: 0 })}`
                  : '—'}
              </strong>
            </div>
            <div>
              <span>보유 종목</span>
              <strong>{portfolioAvailable ? `${portfolio!.holdings.length}종목` : '—'}</strong>
            </div>
          </div>

          <div className="sw-chip-list">
            <span className="sw-fact-chip">
              {lastSyncedAt ? `마지막 동기화 ${lastSyncedAt}` : '동기화 이력 없음'}
            </span>
            <span className="sw-fact-chip">
              최신 플랜 {plan ? (plan.status ?? 'PENDING') : '없음'}
            </span>
            {shadowMode ? (
              <span className="sw-fact-chip">SHADOW · 실주문 없이 가상 원장으로 검증 중</span>
            ) : null}
            {portfolioAvailable && portfolio.holdings.length > 0 ? (
              portfolio.holdings.map((holding) => (
                <button
                  key={`hold-${holding.symbol}`}
                  type="button"
                  className="sw-holding-pill"
                  disabled={running}
                  onClick={() => {
                    setQuery(holding.symbol);
                    void startDeliberation(holding.symbol);
                  }}
                >
                  <span>{holding.symbol}</span>
                  <span className={holding.pnl_pct >= 0 ? 'is-up' : 'is-down'}>
                    {holding.pnl_pct >= 0 ? '+' : ''}
                    {holding.pnl_pct.toFixed(1)}%
                  </span>
                </button>
              ))
            ) : (
              <span className="sw-fact-chip">
                {portfolioAvailable
                  ? '보유 종목 없음 · 100% 현금으로 대기 중이에요'
                  : '집행기 연결 후 잔고가 표시돼요'}
              </span>
            )}
          </div>
        </article>
      </section>

      <form
        className="ai-controls"
        onSubmit={(event) => {
          event.preventDefault();
          void startDeliberation();
        }}
      >
        <label className="ai-input-wrap">
          <span className="ai-label">심의 종목 (비우면 강아지가 오늘의 주도주 자동 발굴)</span>
          <input
            className="ai-input"
            type="text"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="NVDA, AVGO, 삼성전자 또는 비우고 실행"
            disabled={running}
          />
        </label>

        <label className="ai-select-wrap">
          <span className="ai-label">시장</span>
          <select
            className="ai-select"
            value={market}
            onChange={(event) => setMarket(event.target.value as SwingMarket)}
            disabled={running}
          >
            <option value="US">미국 주식 (US)</option>
            <option value="KR">국내 주식 (KR)</option>
          </select>
        </label>

        <label className="ai-select-wrap">
          <span className="ai-label">집행 모드</span>
          <select
            className="ai-select"
            value={mode}
            onChange={(event) => setMode(event.target.value as ExecutionMode)}
            disabled={running}
          >
            <option value="SHADOW">SHADOW (모의)</option>
            <option value="LIVE">LIVE (실전)</option>
          </select>
        </label>

        <label className="ai-select-wrap">
          <span className="ai-label">추론 엔진</span>
          <select
            className="ai-select"
            value={policy}
            onChange={(event) => setPolicy(event.target.value as ModelPolicy)}
            disabled={running}
          >
            <option value="auto">auto (자동)</option>
            <option value="fast">fast (고속)</option>
            <option value="deep">deep (심층)</option>
          </select>
        </label>

        <label className="ai-select-wrap">
          <span className="ai-label">해설 성향</span>
          <select
            className="ai-select"
            value={profile}
            onChange={(event) => setProfile(event.target.value as TraderProfile)}
            disabled={running}
          >
            <option value="beginner">입문 · 쉽게</option>
            <option value="active">실전 · 타점 중심</option>
            <option value="office">직장인 · 마감 복기</option>
          </select>
        </label>

        <div className="ai-actions">
          <button
            type="submit"
            className="ai-button ai-button-primary"
            disabled={running}
          >
            {running ? '위원회 심의 중…' : '위원회 심의 시작'}
          </button>
          <button
            type="button"
            className="ai-button"
            onClick={runDemo}
            disabled={running}
          >
            심의 예시 보기
          </button>
          {steps.length > 0 || running ? (
            <button type="button" className="ai-button" onClick={clearState}>
              초기화
            </button>
          ) : null}
        </div>
      </form>

      <div className="sw-candidates-strip">
        <div className="sw-focus-sectors">
          <span>주도 섹터</span>
          {focusSectors.map((sec) => (
            <span key={`sec-${sec}`} className="sw-sector-pill">
              {sec}
            </span>
          ))}
        </div>

        <div className="sw-candidate-pills">
          <span className="sw-cand-label">스윙 후보</span>
          {candidates.slice(0, 6).map((cand) => (
            <button
              key={`cand-${cand.symbol}`}
              type="button"
              className={`sw-cand-pill ${meta?.targetSymbol === cand.symbol ? 'is-selected' : ''}`}
              disabled={running}
              onClick={() => {
                setQuery(cand.symbol);
                void startDeliberation(cand.symbol);
              }}
            >
              <strong>{cand.symbol}</strong>
              {cand.rs_rank_120d !== null ? <span>RS {Math.round(cand.rs_rank_120d)}</span> : null}
              <span className="sw-cand-setup">{cand.setup_hint}</span>
            </button>
          ))}
        </div>
      </div>

      <div className="ai-hint">
        <span className="ai-hint-dot" data-state={running ? 'live' : error ? 'error' : 'idle'} />
        <span>
          {error
            ? error
            : running
              ? `${meta?.targetSymbol || '시장'} 대상 19마리 5개 데스크가 순차 심의 중이에요.`
              : POLICY_HINT[policy]}
        </span>
      </div>

      <main className="ai-layout">
        <section className="ai-stage-wrap" aria-label="19동물 AI 스윙 위원회 무대">
          {!play && running ? (
            <div className="ai-empty sw-running">
              <div className="sw-running-spinner" aria-hidden="true" />
              <h2>위원회 심의를 시작했어요</h2>
              <p>
                {steps.length} / {meta?.total ?? 18}단계 도착
                {latestStep ? ` · ${latestStep.deskLabel} 심의 중` : ' · 데이터 수집 중'}
              </p>
              <div
                className="sw-running-track"
                role="progressbar"
                aria-valuenow={steps.length}
                aria-valuemin={0}
                aria-valuemax={meta?.total ?? 18}
              >
                <div
                  className="sw-running-fill"
                  style={{
                    width: `${Math.min(100, (steps.length / (meta?.total ?? 18)) * 100)}%`,
                  }}
                />
              </div>
              <p className="sw-running-note">
                동물이 도착하는 대로 무대에 올라갈게요. 잠시만 기다려 주세요.
              </p>
            </div>
          ) : play ? (
            <DialogueStage
              play={play}
              dark={dark}
              expectedSteps={done ? steps.length * 2 : (meta?.total ?? 18) * 2}
            />
          ) : (
            <div className="ai-empty">
              <div className="ai-empty-mark" aria-hidden="true">
                {season.emoji}
              </div>
              <h2>오늘 시장 심의를 시작해볼까요?</h2>
              <p>
                종목을 비우고 ‘위원회 심의 시작’을 누르면 1~5번 동물이 시장 계절({season.ko_label})을 먼저 판정하고, 토끼·강아지가 주도주를 골라 18단계 심의를 이어가요.
              </p>
              <div className="sw-empty-actions">
                <button
                  type="button"
                  className="ai-button ai-button-primary"
                  onClick={() => void startDeliberation()}
                >
                  오늘 주도주 자동 심의
                </button>
                <button type="button" className="ai-button" onClick={runDemo}>
                  심의 예시 미리보기
                </button>
              </div>
            </div>
          )}
        </section>

        <aside className="ai-panel" aria-label="데스크별 심의 기록">
          <RelayChainPanel steps={steps} meta={meta} done={done} running={running} />
        </aside>
      </main>

      <SwingPlanCard plan={plan} running={running} />

      <footer className="ai-footer">
        <span>웹 앱(Vercel)은 분석·심의와 SwingPlan 확정만 담당하며 직접 주문하지 않아요.</span>
        <span>실제 SHADOW/LIVE 집행은 로컬 PC toss-broker가 R1~R10 헌법 검증 후 수행해요.</span>
      </footer>

      <WeeklyReviewModal
        open={reviewOpen}
        loading={reviewLoading}
        error={reviewError}
        data={reviewData}
        onClose={() => setReviewOpen(false)}
        onRetry={() => void openWeeklyReview()}
      />
    </div>
  );
}
