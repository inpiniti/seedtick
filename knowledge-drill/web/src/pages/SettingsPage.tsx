import type {
  AppSettings,
  AutoSyncState,
  DroppedItem,
  IngestJob,
  LLMProviderId,
  LearningSettings,
  SourceInfo,
} from '@shared/types';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { api, errorMessage } from '../api';
import { ErrorBanner, SectionHeader, Skeleton } from '../components/Common';
import { CheckIcon, RefreshIcon, SparkIcon } from '../components/Icons';
import { useToast } from '../components/Toast';
import { formatDate, navigate, relativeTime } from '../utils';

const PROVIDERS: {
  id: LLMProviderId;
  label: string;
  baseUrl: string;
  fastModel: string;
  smartModel: string;
  hint: string;
}[] = [
  {
    id: 'seedtick-gateway',
    label: 'Seedtick AI Gateway',
    baseUrl: 'http://localhost:3000/v1',
    fastModel: '',
    smartModel: '',
    hint: '기본값이에요. 로컬 reportist-ai-gateway의 OpenAI 호환 엔드포인트로 붙어요. 모델을 비우면 게이트웨이가 자동 선택해요.',
  },
  {
    id: 'openai',
    label: 'OpenAI',
    baseUrl: 'https://api.openai.com/v1',
    fastModel: 'gpt-4.1-mini',
    smartModel: 'gpt-4.1',
    hint: 'OpenAI 공식 API. 채점·튜터에는 smart, 문제 생성에는 fast를 써요.',
  },
  {
    id: 'anthropic',
    label: 'Anthropic Claude',
    baseUrl: 'https://api.anthropic.com',
    fastModel: 'claude-3-5-haiku-latest',
    smartModel: 'claude-sonnet-4-20250514',
    hint: 'Messages API로 직접 연결해요. Base URL은 https://api.anthropic.com 그대로 두세요.',
  },
  {
    id: 'gemini',
    label: 'Google Gemini',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    fastModel: 'gemini-2.5-flash',
    smartModel: 'gemini-2.5-pro',
    hint: 'Gemini의 OpenAI 호환 엔드포인트를 사용해요.',
  },
  {
    id: 'openrouter',
    label: 'OpenRouter',
    baseUrl: 'https://openrouter.ai/api/v1',
    fastModel: 'openai/gpt-4o-mini',
    smartModel: 'anthropic/claude-sonnet-4',
    hint: '여러 제공사를 한 키로 쓰는 라우터예요. 모델은 provider/model 형식으로 적어 주세요.',
  },
  {
    id: 'ollama',
    label: 'Ollama (로컬)',
    baseUrl: 'http://localhost:11434/v1',
    fastModel: 'qwen2.5:7b',
    smartModel: 'qwen2.5:14b',
    hint: '로컬 Ollama는 API 키 없이 동작해요. 모델을 먼저 ollama pull 해 두세요.',
  },
  {
    id: 'custom',
    label: '직접 입력 (OpenAI 호환)',
    baseUrl: '',
    fastModel: '',
    smartModel: '',
    hint: 'vLLM·LM Studio·사내 게이트웨이 등 /chat/completions 를 제공하는 엔드포인트.',
  },
  {
    id: 'none',
    label: '사용 안 함 (규칙 기반만)',
    baseUrl: '',
    fastModel: '',
    smartModel: '',
    hint: 'LLM 없이 템플릿 문제와 규칙 기반 루브릭 채점으로도 전체 드릴이 동작해요.',
  },
];

const SOURCE_STATUS: Record<SourceInfo['status'], { label: string; tone: string }> = {
  idle: { label: '대기', tone: 'pill-muted' },
  syncing: { label: '수집 중', tone: 'pill-accent' },
  done: { label: '완료', tone: 'pill-success' },
  error: { label: '오류', tone: 'pill-danger' },
};

function sourceStatsLine(source: SourceInfo): string {
  const stats = source.stats;
  if (!stats) return '아직 수집 기록이 없어요';
  return `문서 ${stats.documents ?? 0} · 카드 ${stats.atoms ?? 0} · 제외 ${stats.dropped ?? 0} · 커버리지 ${
    stats.coveragePct ?? 0
  }%`;
}

export function SettingsPage() {
  const toast = useToast();
  const [app, setApp] = useState<AppSettings | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [provider, setProvider] = useState<LLMProviderId>('seedtick-gateway');
  const [savedProvider, setSavedProvider] = useState<LLMProviderId>('seedtick-gateway');
  const [baseUrl, setBaseUrl] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [fastModel, setFastModel] = useState('');
  const [smartModel, setSmartModel] = useState('');
  const [enabled, setEnabled] = useState(true);
  const [savingLLM, setSavingLLM] = useState(false);
  const [pinging, setPinging] = useState(false);

  const [learning, setLearning] = useState<LearningSettings | null>(null);
  const [savingLearning, setSavingLearning] = useState(false);

  const [sources, setSources] = useState<SourceInfo[]>([]);
  const [jobs, setJobs] = useState<IngestJob[]>([]);
  const [autoSync, setAutoSync] = useState<AutoSyncState | null>(null);
  const [polling, setPolling] = useState(false);
  const [syncingAll, setSyncingAll] = useState(false);
  const [checkingUpdates, setCheckingUpdates] = useState(false);
  const [droppedSource, setDroppedSource] = useState('');
  const [dropped, setDropped] = useState<DroppedItem[] | null>(null);
  const [loadingDropped, setLoadingDropped] = useState(false);

  const refreshSources = useCallback(async () => {
    try {
      const response = await api.sources();
      setSources(response.sources);
      setJobs(response.jobs);
      setAutoSync(response.autoSync ?? null);
    } catch (caught) {
      setError(errorMessage(caught));
    }
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [settings, sourceResponse] = await Promise.all([api.settings(), api.sources()]);
      setApp(settings);
      setLearning(settings.learning);
      setProvider(settings.llm.provider);
      setSavedProvider(settings.llm.provider);
      setBaseUrl(settings.llm.baseUrl);
      setFastModel(settings.llm.fastModel);
      setSmartModel(settings.llm.smartModel);
      setEnabled(settings.llm.enabled);
      setSources(sourceResponse.sources);
      setJobs(sourceResponse.jobs);
      setAutoSync(sourceResponse.autoSync ?? null);
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!polling) return;
    const timer = window.setInterval(() => {
      void refreshSources();
    }, 3000);
    return () => window.clearInterval(timer);
  }, [polling, refreshSources]);

  useEffect(() => {
    if (!polling) return;
    const active =
      sources.some((source) => source.status === 'syncing') || Boolean(autoSync?.running);
    if (!active) setPolling(false);
  }, [sources, polling, autoSync]);

  const chooseProvider = (next: LLMProviderId) => {
    setProvider(next);
    const preset = PROVIDERS.find((item) => item.id === next);
    if (!preset) return;
    setBaseUrl(preset.baseUrl);
    setFastModel(preset.fastModel);
    setSmartModel(preset.smartModel);
    setApiKey('');
  };

  const saveLLM = async () => {
    setSavingLLM(true);
    try {
      const response = await api.saveLLM({
        provider,
        baseUrl,
        apiKey: apiKey.trim() || undefined,
        fastModel,
        smartModel,
        enabled,
        keepApiKey: !apiKey.trim() && provider === savedProvider,
      });
      setApp((current) => (current ? { ...current, llm: response.llm } : current));
      setSavedProvider(response.llm.provider);
      setApiKey('');
      toast.push('LLM 연결 설정을 저장했어요.', 'success');
    } catch (caught) {
      toast.push(errorMessage(caught), 'danger');
    } finally {
      setSavingLLM(false);
    }
  };

  const ping = async () => {
    setPinging(true);
    try {
      const response = await api.pingLLM();
      setApp((current) => (current ? { ...current, llm: response.llm } : current));
      if (response.ping.ok) {
        toast.push(`연결 성공 · ${response.ping.latencyMs}ms · ${response.ping.model}`, 'success');
      } else {
        toast.push(`연결 실패: ${response.ping.error ?? '응답이 없어요'}`, 'danger');
      }
    } catch (caught) {
      toast.push(errorMessage(caught), 'danger');
    } finally {
      setPinging(false);
    }
  };

  const saveLearning = async () => {
    if (!learning) return;
    setSavingLearning(true);
    try {
      const response = await api.saveLearning(learning);
      setLearning(response.learning);
      setApp((current) => (current ? { ...current, learning: response.learning } : current));
      window.localStorage.setItem('kd-theme', response.learning.theme);
      window.dispatchEvent(new CustomEvent('kd:theme', { detail: response.learning.theme }));
      toast.push('학습 스케줄을 저장했어요.', 'success');
    } catch (caught) {
      toast.push(errorMessage(caught), 'danger');
    } finally {
      setSavingLearning(false);
    }
  };

  const syncOne = async (source: SourceInfo) => {
    try {
      await api.syncSource(source.id, false);
      toast.push(`${source.name} 수집을 시작했어요.`, 'success');
      setPolling(true);
      await refreshSources();
    } catch (caught) {
      toast.push(errorMessage(caught), 'danger');
    }
  };

  const syncAll = async () => {
    setSyncingAll(true);
    try {
      const response = await api.syncAll(false);
      toast.push(`${response.sources.length}개 소스를 순서대로 수집하기 시작했어요.`, 'success');
      setPolling(true);
      await refreshSources();
    } catch (caught) {
      toast.push(errorMessage(caught), 'danger');
    } finally {
      setSyncingAll(false);
    }
  };

  const checkUpdates = async () => {
    setCheckingUpdates(true);
    try {
      await api.checkSourceUpdates();
      toast.push('원천 업데이트를 확인하기 시작했어요. 바뀐 소스만 다시 수집해요.', 'success');
      setPolling(true);
      await refreshSources();
    } catch (caught) {
      toast.push(errorMessage(caught), 'danger');
    } finally {
      setCheckingUpdates(false);
    }
  };

  const scrollToSection = (id: string) => {
    document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const loadDropped = async (sourceId = droppedSource) => {
    setDroppedSource(sourceId);
    setLoadingDropped(true);
    try {
      const response = await api.dropped(sourceId || undefined);
      setDropped(response.items);
      window.setTimeout(() => scrollToSection('settings-dropped'), 60);
    } catch (caught) {
      toast.push(errorMessage(caught), 'danger');
    } finally {
      setLoadingDropped(false);
    }
  };

  const preset = useMemo(() => PROVIDERS.find((item) => item.id === provider), [provider]);

  if (loading || !app || !learning) {
    return (
      <div className="settings-shell">
        <div className="settings-content">
          <div className="settings-inner">
            <div className="settings-state">
              <Skeleton rows={6} />
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="settings-shell">
      <aside className="settings-nav" aria-label="설정 섹션">
        <div className="settings-nav-head">
          <p className="eyebrow">설정</p>
          <h2>LLM 연결과 학습 스케줄</h2>
          <p>API 키는 서버 SQLite에만 저장되고 브라우저 번들에는 포함되지 않아요.</p>
        </div>
        <nav className="settings-nav-list" aria-label="설정 바로가기">
          <button
            type="button"
            className="settings-nav-link"
            onClick={() => scrollToSection('settings-llm')}
          >
            LLM 연결
          </button>
          <button
            type="button"
            className="settings-nav-link"
            onClick={() => scrollToSection('settings-learning')}
          >
            학습 스케줄
          </button>
          <button
            type="button"
            className="settings-nav-link"
            onClick={() => scrollToSection('settings-sources')}
          >
            지식 소스 수집
          </button>
          {dropped && (
            <button
              type="button"
              className="settings-nav-link"
              onClick={() => scrollToSection('settings-dropped')}
            >
              제외 항목 감사
            </button>
          )}
        </nav>
      </aside>

      <div className="settings-content">
        <div className="settings-inner">
          <header className="settings-intro">
            <div>
              <p className="eyebrow">설정</p>
              <h1>LLM 연결과 학습 스케줄</h1>
              <p className="subcopy">
                LLM이 없어도 규칙 기반으로 전체 드릴이 동작해요. API 키는 서버에만 저장돼요.
              </p>
            </div>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => navigate('/')}>
              지식 백과로
            </button>
          </header>

          {error && <ErrorBanner message={error} onRetry={() => void load()} />}

          <section id="settings-llm" className="settings-section">
            <SectionHeader
              title="LLM 연결"
              subtitle="문제 생성·주관식 루브릭 채점·소크라테스 튜터에 사용해요"
              action={
                <span className={`pill ${enabled ? 'pill-success' : 'pill-muted'}`}>
                  {enabled ? '켜짐' : '꺼짐'}
                </span>
              }
            />

            <div className="provider-grid">
              {PROVIDERS.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className={`provider-chip ${provider === item.id ? 'is-active' : ''}`}
                  onClick={() => chooseProvider(item.id)}
                >
                  {provider === item.id && <CheckIcon width={14} height={14} />}
                  {item.label}
                </button>
              ))}
            </div>

            {preset && <p className="field-hint">{preset.hint}</p>}

            <div className="form-grid">
              <label className="field">
                <span>Base URL</span>
                <input
                  value={baseUrl}
                  onChange={(event) => setBaseUrl(event.target.value)}
                  placeholder="https://api.example.com/v1"
                  disabled={provider === 'none'}
                />
              </label>
              <label className="field">
                <span>
                  API Key{' '}
                  {app.llm.hasApiKey && (
                    <em className="masked-key">
                      저장됨 {app.llm.apiKeyMasked}
                      {app.llm.fromEnv ? ' (환경변수)' : ''}
                    </em>
                  )}
                </span>
                <input
                  type="password"
                  value={apiKey}
                  onChange={(event) => setApiKey(event.target.value)}
                  placeholder={
                    app.llm.hasApiKey
                      ? '새 키를 입력하면 교체돼요. 비우면 기존 키를 유지해요.'
                      : 'sk-...'
                  }
                  autoComplete="off"
                  disabled={provider === 'none' || provider === 'ollama'}
                />
              </label>
              <label className="field">
                <span>빠른 모델 (문제 생성)</span>
                <input
                  value={fastModel}
                  onChange={(event) => setFastModel(event.target.value)}
                  placeholder={fastModel || '게이트웨이 자동 선택'}
                  disabled={provider === 'none'}
                />
              </label>
              <label className="field">
                <span>심층 모델 (채점·튜터)</span>
                <input
                  value={smartModel}
                  onChange={(event) => setSmartModel(event.target.value)}
                  placeholder={smartModel || '게이트웨이 자동 선택'}
                  disabled={provider === 'none'}
                />
              </label>
            </div>

            <label className="toggle-row">
              <input
                type="checkbox"
                checked={enabled}
                onChange={(event) => setEnabled(event.target.checked)}
              />
              <span>
                <strong>LLM 기능 켜기</strong>
                <em>끄면 템플릿 문제와 규칙 기반 채점만 사용해요.</em>
              </span>
            </label>

            <div className="form-actions">
              <button
                type="button"
                className="btn btn-primary"
                disabled={savingLLM}
                onClick={() => void saveLLM()}
              >
                {savingLLM ? '저장하는 중…' : 'LLM 설정 저장'}
              </button>
              <button
                type="button"
                className="btn btn-ghost"
                disabled={pinging || provider === 'none'}
                onClick={() => void ping()}
              >
                <SparkIcon width={16} height={16} />
                {pinging ? '연결 확인 중…' : '연결 테스트하기'}
              </button>
              {app.llm.lastPing && (
                <span className={`ping-badge ${app.llm.lastPing.ok ? 'ok' : 'fail'}`}>
                  {app.llm.lastPing.ok
                    ? `✓ ${app.llm.lastPing.latencyMs}ms · ${app.llm.lastPing.model}`
                    : `✕ ${app.llm.lastPing.error ?? '실패'}`}
                  <em>{relativeTime(app.llm.lastPing.checkedAt)}</em>
                </span>
              )}
            </div>
          </section>

          <section id="settings-learning" className="settings-section">
            <SectionHeader title="학습 스케줄" subtitle="FSRS 목표 기억률과 하루 한도를 조절해요" />
            <div className="form-grid">
              <label className="field">
                <span>목표 기억률 · {Math.round(learning.targetRetention * 100)}%</span>
                <input
                  type="range"
                  min={0.8}
                  max={0.97}
                  step={0.01}
                  value={learning.targetRetention}
                  onChange={(event) =>
                    setLearning({ ...learning, targetRetention: Number(event.target.value) })
                  }
                />
                <em className="field-hint">
                  85%는 가볍게, 90%는 권장, 95%는 빡세게예요. 높일수록 복습 간격이 짧아져요.
                </em>
              </label>
              <label className="field">
                <span>하루 신규 개념</span>
                <input
                  type="number"
                  min={0}
                  max={100}
                  value={learning.dailyNewLimit}
                  onChange={(event) =>
                    setLearning({ ...learning, dailyNewLimit: Number(event.target.value) })
                  }
                />
                <em className="field-hint">처음 보는 카드를 하루에 몇 개까지 꺼낼지 정해요.</em>
              </label>
              <label className="field">
                <span>하루 최대 복습</span>
                <input
                  type="number"
                  min={0}
                  max={500}
                  value={learning.dailyReviewLimit}
                  onChange={(event) =>
                    setLearning({ ...learning, dailyReviewLimit: Number(event.target.value) })
                  }
                />
              </label>
              <label className="field">
                <span>문제 모드</span>
                <select
                  value={learning.drillMode}
                  onChange={(event) =>
                    setLearning({
                      ...learning,
                      drillMode: event.target.value as LearningSettings['drillMode'],
                    })
                  }
                >
                  <option value="auto-ladder">자동 숙달 사다리</option>
                  <option value="mcq-first">5지선다 위주</option>
                  <option value="interview">서술·시나리오 집중</option>
                </select>
              </label>
              <label className="field">
                <span>확인 문제 재검증 간격 (분)</span>
                <input
                  type="number"
                  min={1}
                  max={120}
                  value={learning.sessionRecheckMinutes}
                  onChange={(event) =>
                    setLearning({ ...learning, sessionRecheckMinutes: Number(event.target.value) })
                  }
                />
              </label>
              <label className="field">
                <span>테마</span>
                <select
                  value={learning.theme}
                  onChange={(event) =>
                    setLearning({
                      ...learning,
                      theme: event.target.value as LearningSettings['theme'],
                    })
                  }
                >
                  <option value="auto">시스템 자동</option>
                  <option value="light">라이트</option>
                  <option value="dark">다크</option>
                </select>
              </label>
            </div>

            <div className="toggle-list">
              <label className="toggle-row">
                <input
                  type="checkbox"
                  checked={learning.autoAdvanceStage}
                  onChange={(event) =>
                    setLearning({ ...learning, autoAdvanceStage: event.target.checked })
                  }
                />
                <span>
                  <strong>자동 숙달 사다리</strong>
                  <em>연속 정답이면 5지선다 → 단답 → 주관식 → 설계 시나리오로 자동 승급해요.</em>
                </span>
              </label>
              <label className="toggle-row">
                <input
                  type="checkbox"
                  checked={learning.useLlmQuestions}
                  onChange={(event) =>
                    setLearning({ ...learning, useLlmQuestions: event.target.checked })
                  }
                />
                <span>
                  <strong>LLM 문제 생성</strong>
                  <em>큐레이션 카드에서 문제를 LLM으로 새로 만들어요. 느릴 수 있어요.</em>
                </span>
              </label>
            </div>

            <div className="form-actions">
              <button
                type="button"
                className="btn btn-primary"
                disabled={savingLearning}
                onClick={() => void saveLearning()}
              >
                {savingLearning ? '저장하는 중…' : '학습 스케줄 저장'}
              </button>
            </div>
          </section>

          <section id="settings-sources" className="settings-section">
            <SectionHeader
              title="지식 소스 수집 & 커버리지"
              subtitle="10개 GitHub 레포를 원문 섹션 단위로 수집하고, 제외 사유를 감사 로그로 남겨요"
              action={
                <div className="row gap">
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() => void refreshSources()}
                  >
                    <RefreshIcon width={15} height={15} /> 새로고침
                  </button>
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    disabled={syncingAll}
                    onClick={() => void syncAll()}
                  >
                    {syncingAll ? '시작하는 중…' : '전체 동기화'}
                  </button>
                </div>
              }
            />

            {autoSync && (
              <div className="autosync-bar">
                <div className="autosync-info">
                  <strong>
                    {autoSync.enabled
                      ? `${autoSync.intervalHours}시간마다 원천 변경 확인`
                      : '주기 자동 확인 꺼짐'}
                  </strong>
                  <span>
                    {autoSync.running
                      ? '원천 업데이트를 확인하고 있어요…'
                      : `마지막 확인 ${relativeTime(autoSync.lastCheckAt)}`}
                    {autoSync.enabled && autoSync.nextCheckAt
                      ? ` · 다음 확인 ${formatDate(autoSync.nextCheckAt, true)}`
                      : ''}
                    {autoSync.lastCheck.length > 0
                      ? ` · 최근 결과 변경 반영 ${autoSync.lastCheck.filter((item) => item.state === 'synced').length}개 · 최신 ${autoSync.lastCheck.filter((item) => item.state === 'up-to-date').length}개${
                          autoSync.lastCheck.some((item) => item.state === 'error')
                            ? ` · 확인 실패 ${autoSync.lastCheck.filter((item) => item.state === 'error').length}개`
                            : ''
                        }`
                      : ''}
                  </span>
                </div>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  disabled={checkingUpdates || Boolean(autoSync.running)}
                  onClick={() => void checkUpdates()}
                >
                  {autoSync.running ? '확인 중…' : '원천 업데이트 확인'}
                </button>
              </div>
            )}

            <div className="source-table">
              {sources.map((source) => {
                const status = SOURCE_STATUS[source.status];
                return (
                  <div key={source.id} className="source-row">
                    <div className="source-main">
                      <div className="source-title">
                        <strong>{source.name}</strong>
                        <span className={`pill ${status.tone}`}>{status.label}</span>
                        <span className="tag">Tier {source.tier}</span>
                      </div>
                      <p>{sourceStatsLine(source)}</p>
                      <div className="source-meta">
                        <span>{source.repoUrl.replace('https://github.com/', '')}</span>
                        <span>마지막 동기화 {relativeTime(source.lastSyncedAt)}</span>
                        {source.error && <span className="warn">{source.error.slice(0, 120)}</span>}
                      </div>
                      {source.stats?.truncated && (
                        <p className="warn">GitHub tree가 잘려 일부만 수집했어요.</p>
                      )}
                    </div>
                    <div className="source-actions">
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        disabled={source.status === 'syncing'}
                        onClick={() => void syncOne(source)}
                      >
                        {source.status === 'syncing' ? '수집 중…' : '지금 동기화'}
                      </button>
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        onClick={() => void loadDropped(source.id)}
                      >
                        제외 항목
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>

            {jobs.length > 0 && (
              <div className="job-list">
                <h3>최근 수집 작업</h3>
                {jobs.slice(0, 6).map((job) => (
                  <div key={job.id} className="job-row">
                    <span
                      className={`dot ${job.status === 'done' ? 'dot-success' : job.status === 'error' ? 'dot-danger' : 'dot-accent'}`}
                    />
                    <span>{job.sourceId}</span>
                    <span className="job-phase">{job.phase}</span>
                    <span>
                      {job.processed}/{job.total || '?'} · 카드 {job.atomsCreated} · 제외{' '}
                      {job.dropped}
                    </span>
                    <span className="muted">{job.message}</span>
                  </div>
                ))}
              </div>
            )}
          </section>

          {dropped && (
            <section id="settings-dropped" className="settings-section">
              <SectionHeader
                title="제외 항목 감사"
                subtitle="목록성·도구 매뉴얼·반감기 짧은 문서를 왜 뺐는지 그대로 보여줘요"
                action={
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() => setDropped(null)}
                  >
                    닫기
                  </button>
                }
              />
              {loadingDropped ? (
                <Skeleton rows={4} />
              ) : dropped.length === 0 ? (
                <p className="muted">이 소스에서 제외된 항목이 아직 없어요.</p>
              ) : (
                <ul className="dropped-list">
                  {dropped.map((item) => (
                    <li key={item.id}>
                      <div>
                        <strong>{item.title || item.urlOrPath}</strong>
                        <span>{item.urlOrPath}</span>
                      </div>
                      <em>
                        Stage {item.stage} · {item.reason}
                      </em>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          )}
        </div>
      </div>
    </div>
  );
}
