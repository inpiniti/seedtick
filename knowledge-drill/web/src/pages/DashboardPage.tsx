import type { DashboardData } from '@shared/types';
import { useEffect, useState } from 'react';
import { api, errorMessage } from '../api';
import { Bar, EmptyState, ErrorBanner, SectionHeader, Skeleton, Stat } from '../components/Common';
import { ArrowRightIcon, BookIcon, FlameIcon, PulseIcon, SparkIcon } from '../components/Icons';
import { formatDate, navigate, percent, relativeTime } from '../utils';

export function DashboardPage() {
  const [data, setData] = useState<DashboardData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const load = () => {
    setLoading(true);
    setError(null);
    api
      .dashboard()
      .then(setData)
      .catch((caught) => setError(errorMessage(caught)))
      .finally(() => setLoading(false));
  };

  useEffect(load, []);

  if (loading && !data) {
    return (
      <div className="page">
        <Skeleton rows={5} />
      </div>
    );
  }

  if (error && !data) {
    return (
      <div className="page">
        <ErrorBanner message={error} onRetry={load} />
      </div>
    );
  }

  if (!data) return null;

  const weakest = [...data.domains]
    .filter((domain) => domain.learnedCount > 0 && domain.avgRetrievability != null)
    .sort((a, b) => (a.avgRetrievability ?? 0) - (b.avgRetrievability ?? 0))
    .slice(0, 5);
  const domainList = [...data.domains]
    .filter((domain) => domain.atomCount > 0)
    .sort((a, b) => b.atomCount - a.atomCount);

  return (
    <div className="page dashboard-page">
      <header className="page-head">
        <div>
          <p className="eyebrow">{formatDate(new Date().toISOString())} · 오늘의 훈련</p>
          <h1>
            {data.dueCount > 0
              ? `오늘 복습할 개념이 ${data.dueCount}개 있어요`
              : data.newCount > 0
                ? '새 개념을 시작할 준비가 됐어요'
                : '오늘 큐를 모두 비웠어요'}
          </h1>
          <p className="subcopy">
            취약 {data.leechCount}개 · 기한 도래 {data.dueCount}개 · 새 개념 {data.newCount}개 ·
            전체 {data.totalAtoms.toLocaleString()}개
          </p>
        </div>
        <div className="streak-badge">
          <FlameIcon width={18} height={18} />
          <span>연속 {data.streakDays}일째</span>
        </div>
      </header>

      {data.totalAtoms === 0 ? (
        <EmptyState
          icon={<BookIcon width={26} height={26} />}
          title="아직 가져온 지식이 없어요"
          description="설정에서 10개 지식 레포를 동기화하면 큐레이션 카드와 원문 카드가 바로 채워져요."
          action={
            <button type="button" className="btn btn-primary" onClick={() => navigate('/settings')}>
              소스 연결하러 가기 <ArrowRightIcon width={18} height={18} />
            </button>
          }
        />
      ) : (
        <>
          <section className="hero-card">
            <div className="hero-main">
              <span className="hero-kicker">오늘의 집중 훈련</span>
              <strong className="hero-number">{data.dueCount + data.newCount}</strong>
              <span className="hero-caption">개 개념이 기다리고 있어요</span>
              <p>
                기한이 도래한 복습과 새 개념을 자동 숙달 사다리로 이어서 풀어요. 5지선다에서 시작해
                주관식·설계 시나리오까지 올라가요.
              </p>
              <div className="hero-actions">
                <button
                  type="button"
                  className="btn btn-primary btn-lg"
                  onClick={() => navigate('/drill')}
                >
                  오늘의 훈련 시작하기 <ArrowRightIcon width={18} height={18} />
                </button>
                {data.leechCount > 0 && (
                  <button
                    type="button"
                    className="btn btn-ghost btn-lg"
                    onClick={() => navigate('/drill?clinic=1')}
                  >
                    취약 개념부터 교정
                  </button>
                )}
              </div>
            </div>
            <div className="hero-stats">
              <Stat label="기한 도래" value={data.dueCount} hint="지금 복습" tone="accent" />
              <Stat label="새 개념" value={data.newCount} hint="처음 시작" />
              <Stat label="숙달" value={data.masteredCount} hint="장기 기억" tone="success" />
              <Stat label="취약" value={data.leechCount} hint="집중 교정" tone="danger" />
            </div>
          </section>

          <div className="grid two-col">
            <section className="card">
              <SectionHeader
                title="도메인별 내 기억력"
                subtitle={`전체 평균 Retrievability ${percent(data.avgRetrievability)}`}
              />
              {domainList.length === 0 ? (
                <p className="muted">아직 학습을 시작한 도메인이 없어요.</p>
              ) : (
                <div className="domain-list">
                  {domainList.map((domain) => {
                    const tone =
                      domain.avgRetrievability == null
                        ? 'accent'
                        : domain.avgRetrievability >= 0.8
                          ? 'success'
                          : domain.avgRetrievability >= 0.6
                            ? 'warning'
                            : 'danger';
                    return (
                      <button
                        key={domain.id}
                        type="button"
                        className="domain-row"
                        onClick={() => navigate(`/drill?domain=${encodeURIComponent(domain.id)}`)}
                      >
                        <div className="domain-row-head">
                          <span>{domain.name}</span>
                          <strong>{percent(domain.avgRetrievability)}</strong>
                        </div>
                        <Bar value={domain.avgRetrievability ?? 0} tone={tone} />
                        <div className="domain-row-meta">
                          <span>숙달 {domain.masteredCount}</span>
                          <span>학습 {domain.learnedCount}</span>
                          <span>취약 {domain.leechCount}</span>
                          <span>전체 {domain.atomCount}</span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </section>

            <div className="stack">
              <section className="card">
                <SectionHeader
                  title="가장 약한 기억"
                  subtitle="기억률이 낮은 도메인부터 3분씩 보강해요"
                  action={
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={() => navigate('/clinic')}
                    >
                      클리닉 <ArrowRightIcon width={16} height={16} />
                    </button>
                  }
                />
                {weakest.length === 0 ? (
                  <p className="muted">학습 기록이 쌓이면 약한 도메인을 보여드릴게요.</p>
                ) : (
                  <ul className="weak-list">
                    {weakest.map((domain) => (
                      <li key={domain.id}>
                        <button
                          type="button"
                          onClick={() => navigate(`/drill?domain=${encodeURIComponent(domain.id)}`)}
                        >
                          <span>{domain.name}</span>
                          <strong>{percent(domain.avgRetrievability)}</strong>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </section>

              <section className="card">
                <SectionHeader
                  title="최근 자주 헷갈린 포인트"
                  subtitle="오개념을 정면으로 교정해요"
                />
                {data.topMisconceptions.length === 0 ? (
                  <p className="muted">아직 반복된 오개념이 없어요. 좋은 신호예요.</p>
                ) : (
                  <ul className="misconception-list">
                    {data.topMisconceptions.map((item) => (
                      <li key={item.id}>
                        <div>
                          <strong>{item.description}</strong>
                          <span>
                            {item.atomTitle} · {item.occurrences}회 ·{' '}
                            {relativeTime(item.lastSeenAt)}
                          </span>
                        </div>
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          onClick={() =>
                            navigate(`/drill?atomId=${encodeURIComponent(item.atomId)}`)
                          }
                        >
                          교정하기
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            </div>
          </div>

          <section className="card">
            <SectionHeader
              title="최근 훈련 기록"
              subtitle={`오늘 ${data.todayReviewed}문제를 풀었어요`}
              action={
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => navigate('/kb')}
                >
                  지식 백과 <BookIcon width={16} height={16} />
                </button>
              }
            />
            {data.recentLogs.length === 0 ? (
              <p className="muted">첫 문제를 풀면 여기에 기록이 쌓여요.</p>
            ) : (
              <ul className="log-list">
                {data.recentLogs.map((log) => (
                  <li key={`${log.atomId}-${log.reviewedAt}`}>
                    <span className={`dot ${log.isCorrect ? 'dot-success' : 'dot-danger'}`} />
                    <button
                      type="button"
                      onClick={() => navigate(`/kb/${encodeURIComponent(log.atomId)}`)}
                    >
                      {log.atomTitle}
                    </button>
                    <span className="log-meta">
                      {log.isCorrect ? '정답' : '오답'} · {relativeTime(log.reviewedAt)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <div className="tip-banner">
            <SparkIcon width={18} height={18} />
            <span>
              자주 틀리는 카드는 취약 클리닉에 자동으로 모여요. 잘 맞히는 카드는 간격이 늘어나
              자연스럽게 건너뛰어요.
            </span>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => navigate('/clinic')}
            >
              <PulseIcon width={16} height={16} /> 취약 보기
            </button>
          </div>
        </>
      )}
    </div>
  );
}
