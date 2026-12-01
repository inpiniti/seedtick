import { useEffect, useMemo, useRef, useState } from 'react';
import { DialogueStage } from './DialogueStage.tsx';
import { RelayChainPanel } from './RelayChainPanel.tsx';
import { DEMO_STEPS, KOREAN_ANIMAL, SPECIALISTS } from './data/specialists.ts';
import { streamRelay } from './services/relay.ts';
import { stepsToSceneplay } from './stageToSceneplay.ts';
import type {
  Market,
  ModelPolicy,
  RelayDoneEvent,
  RelayMetaEvent,
  RelayStepEvent,
  TraderProfile,
} from './types.ts';

const POLICY_HINT: Record<ModelPolicy, string> = {
  fast: 'hy4 고속 모드로 빠르게 이어갑니다.',
  deep: 'DeepSeek 우선 · 8초 초과 시 hy4로 자동 전환돼요.',
  auto: '멀티풀 자동 전환으로 답변을 골라요.',
};

const DEMO_SUMMARY =
  '재료와 수급은 우호적이지만 공시 직후 변동성이 커요. 비중은 낮게 잡고 실적 발표까지 기다리는 쪽이 안전해요.';

export default function App() {
  const [query, setQuery] = useState('하이닉스');
  const [market, setMarket] = useState<Market>('AUTO');
  const [policy, setPolicy] = useState<ModelPolicy>('fast');
  const [profile, setProfile] = useState<TraderProfile>('beginner');
  const [steps, setSteps] = useState<RelayStepEvent[]>([]);
  const [meta, setMeta] = useState<RelayMetaEvent | null>(null);
  const [done, setDone] = useState<RelayDoneEvent | null>(null);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dark, setDark] = useState(
    () => window.matchMedia?.('(prefers-color-scheme: dark)').matches ?? false
  );
  const runTokenRef = useRef(0);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', dark);
  }, [dark]);

  useEffect(() => () => { runTokenRef.current += 1; }, []);

  const play = useMemo(
    () => stepsToSceneplay(steps, meta?.symbol ?? query, meta?.query ?? query),
    [steps, meta, query]
  );
  const rolesKey = useMemo(() => JSON.stringify(play?.roles ?? {}), [play]);

  const clearState = (): void => {
    runTokenRef.current += 1;
    setSteps([]);
    setMeta(null);
    setDone(null);
    setError(null);
  };

  const startRelay = async (): Promise<void> => {
    const trimmed = query.trim();
    if (!trimmed || running) return;
    const token = ++runTokenRef.current;
    setRunning(true);
    setSteps([]);
    setMeta(null);
    setDone(null);
    setError(null);

    await streamRelay({ query: trimmed, market, policy, profile }, (event) => {
      if (runTokenRef.current !== token) return;
      switch (event.type) {
        case 'meta':
          setMeta(event);
          break;
        case 'step':
          setSteps((previous) =>
            [...previous.filter((step) => step.order !== event.order), event].sort(
              (a, b) => a.order - b.order
            )
          );
          break;
        case 'done':
          setDone(event);
          break;
        case 'error':
          setError(event.message);
          break;
      }
    });
    if (runTokenRef.current === token) setRunning(false);
  };

  const playDemo = async (): Promise<void> => {
    if (running) return;
    const token = ++runTokenRef.current;
    setRunning(true);
    setSteps([]);
    setMeta({
      type: 'meta',
      query: '하이닉스',
      symbol: '000660.KS',
      market: 'KR',
      policy: 'fast',
      total: DEMO_STEPS.length,
    });
    setDone(null);
    setError(null);

    for (const step of DEMO_STEPS) {
      await new Promise((resolve) => setTimeout(resolve, 1100));
      if (runTokenRef.current !== token) return;
      setSteps((previous) => [...previous, step]);
    }
    if (runTokenRef.current !== token) return;
    setDone({ type: 'done', summary: DEMO_SUMMARY, steps: DEMO_STEPS.length });
    setRunning(false);
  };

  const resetAll = (): void => {
    clearState();
    setRunning(false);
  };

  const last = steps[steps.length - 1];
  const lastSpecialist = last
    ? SPECIALISTS.find((specialist) => specialist.species === last.species)
    : undefined;
  const progressText = running
    ? steps.length === 0
      ? '릴레이를 준비하고 있어요...'
      : `${steps.length}/12 ${KOREAN_ANIMAL[last?.species ?? ''] ?? '전문가'}이(가) ${
          last?.role || lastSpecialist?.role || '분석'
        }을(를) 살펴보는 중...`
    : done
      ? '릴레이가 끝났어요. 바통 기록을 확인해 보세요.'
      : '종목을 입력하고 릴레이를 시작해 보세요.';

  return (
    <div className="ai-app">
      <header className="ai-topbar">
        <div className="dt-brand">
          <span className="dt-brand-mark" aria-hidden="true">AI</span>
          <div>
            <div className="dt-brand-title">AI 단타 릴레이</div>
            <div className="dt-brand-sub">12 동물 전문가가 재료 → 수급 → 차트 → 원칙을 바통 터치합니다</div>
          </div>
        </div>
        <button
          type="button"
          className="ai-button ai-button-ghost"
          onClick={() => setDark((value) => !value)}
          aria-label={dark ? '밝은 화면으로 전환' : '어두운 화면으로 전환'}
        >
          {dark ? '밝은 화면' : '어두운 화면'}
        </button>
      </header>

      <section className="ai-controls" aria-label="릴레이 설정">
        <label className="ai-input-wrap">
          <span className="ai-label">종목</span>
          <input
            className="ai-input"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') void startRelay();
            }}
            placeholder="종목명 또는 티커 (예: 하이닉스, 000660, NVDA)"
            aria-label="종목명 또는 티커"
            disabled={running}
          />
        </label>
        <label className="ai-select-wrap">
          <span className="ai-label">시장</span>
          <select
            className="ai-select"
            value={market}
            onChange={(event) => setMarket(event.target.value as Market)}
            disabled={running}
          >
            <option value="AUTO">자동</option>
            <option value="KR">국내</option>
            <option value="US">미국</option>
          </select>
        </label>
        <label className="ai-select-wrap">
          <span className="ai-label">정책</span>
          <select
            className="ai-select"
            value={policy}
            onChange={(event) => setPolicy(event.target.value as ModelPolicy)}
            disabled={running}
          >
            <option value="fast">빠르게</option>
            <option value="deep">깊게</option>
            <option value="auto">자동</option>
          </select>
        </label>
        <label className="ai-select-wrap">
          <span className="ai-label">성향</span>
          <select
            className="ai-select"
            value={profile}
            onChange={(event) => setProfile(event.target.value as TraderProfile)}
            disabled={running}
          >
            <option value="beginner">입문자</option>
            <option value="active">적극적</option>
            <option value="office">직장인</option>
          </select>
        </label>
        <div className="ai-actions">
          <button
            type="button"
            className="ai-button ai-button-primary"
            onClick={() => void startRelay()}
            disabled={running || query.trim().length === 0}
          >
            {running ? '릴레이 진행 중...' : '릴레이 시작'}
          </button>
          <button
            type="button"
            className="ai-button ai-button-ghost"
            onClick={() => void playDemo()}
            disabled={running}
          >
            샘플 데모 보기
          </button>
          <button
            type="button"
            className="ai-button ai-button-ghost"
            onClick={resetAll}
            disabled={running || steps.length === 0}
          >
            초기화
          </button>
        </div>
      </section>

      <div className="ai-hint" aria-live="polite">
        <span className={running ? 'ai-dot is-live' : 'ai-dot'} aria-hidden="true" />
        <span>{progressText}</span>
        <span className="ai-hint-policy">{POLICY_HINT[policy]}</span>
      </div>

      {error ? (
        <div className="ai-error" role="alert">
          <strong>릴레이를 잠시 멈췄어요.</strong>
          <span>{error}</span>
          <button type="button" className="ai-button ai-button-ghost" onClick={() => void startRelay()}>
            다시 시도
          </button>
        </div>
      ) : null}

      <main className="ai-layout">
        <section className="ai-stage-wrap" aria-label="동물 무대">
          {play ? (
            <DialogueStage key={rolesKey} play={play} dark={dark} />
          ) : (
            <div className="ai-empty">
              <div className="ai-empty-mark" aria-hidden="true">12</div>
              <h2>무대가 비어 있어요</h2>
              <p>종목을 입력해 릴레이를 시작하거나, 샘플 데모로 12명의 분석을 먼저 만나보세요.</p>
              <button
                type="button"
                className="ai-button ai-button-primary"
                onClick={() => void playDemo()}
                disabled={running}
              >
                샘플 데모 보기
              </button>
            </div>
          )}
        </section>
        <aside className="ai-panel" aria-label="릴레이 바통 기록">
          <RelayChainPanel steps={steps} meta={meta} done={done} running={running} />
        </aside>
      </main>

      <footer className="ai-footer">
        <span>투자 판단·주문 실행이 아닌 분석·학습용 재연입니다.</span>
        <span>엔진: @seedtick/dialogue-engine · UI → gateway → analyzer</span>
      </footer>
    </div>
  );
}
