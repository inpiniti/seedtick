import type { ClinicData } from '@shared/types';
import { useEffect, useState } from 'react';
import { api, errorMessage } from '../api';
import { EmptyState, ErrorBanner, SectionHeader, Skeleton } from '../components/Common';
import { ArrowRightIcon, PulseIcon } from '../components/Icons';
import { navigate, percent, relativeTime } from '../utils';

export function ClinicPage() {
  const [data, setData] = useState<ClinicData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = () => {
    setLoading(true);
    setError(null);
    api
      .clinic()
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

  return (
    <div className="page clinic-page">
      <header className="page-head compact">
        <div>
          <p className="eyebrow">취약 개념 클리닉</p>
          <h1>자주 틀리는 개념만 모아 박멸해요</h1>
          <p className="subcopy">
            취약 {data.leeches.length}개 · 반복 오개념 {data.topMisconceptions.length}개 · 선수 병목{' '}
            {data.bottleneckSummary.length}개
          </p>
        </div>
        <button
          type="button"
          className="btn btn-primary"
          disabled={data.leeches.length === 0}
          onClick={() => navigate('/drill?clinic=1')}
        >
          <PulseIcon width={18} height={18} /> 취약 개념 집중 클리닉
        </button>
      </header>

      {data.leeches.length === 0 ? (
        <EmptyState
          icon={<PulseIcon width={26} height={26} />}
          title="아직 취약 개념이 없어요"
          description="3회 이상 틀리거나 최근 4문제 중 2개를 놓친 카드가 자동으로 여기에 모여요. 지금은 일반 드릴로 기초를 쌓아 보세요."
          action={
            <button type="button" className="btn btn-primary" onClick={() => navigate('/drill')}>
              일반 드릴 시작하기 <ArrowRightIcon width={18} height={18} />
            </button>
          }
        />
      ) : (
        <div className="grid two-col wide-left">
          <section className="stack">
            <SectionHeader
              title="집중 교정할 카드"
              subtitle="오답 횟수와 현재 기억력을 함께 봐요"
            />
            {data.leeches.map((item) => (
              <div key={item.atom.id} className="card leech-card">
                <div className="leech-head">
                  <div>
                    <span className="eyebrow">
                      {item.atom.domain.split('-').slice(1).join(' ')}
                    </span>
                    <h3>{item.atom.title}</h3>
                  </div>
                  <span className="pill pill-danger">{item.lapses}회 오답</span>
                </div>
                <p className="leech-pitch">{item.atom.elevatorPitch}</p>
                <div className="leech-meta">
                  <span>기억력 {percent(item.atom.retrievability)}</span>
                  <span>안정성 {item.stability.toFixed(1)}일</span>
                  <span>마지막 오답 {relativeTime(item.lastWrongAt)}</span>
                  <span>현재 Stage {item.atom.masteryStage}</span>
                </div>
                {item.misconceptions.length > 0 && (
                  <div className="leech-misconceptions">
                    {item.misconceptions.map((misconception) => (
                      <span key={misconception.description} className="tag tag-danger">
                        {misconception.description} · {misconception.occurrences}회
                      </span>
                    ))}
                  </div>
                )}
                {item.prerequisiteBottlenecks.length > 0 && (
                  <p className="leech-prereq">
                    선수 병목:{' '}
                    {item.prerequisiteBottlenecks
                      .map((prerequisite) => prerequisite.title)
                      .join(', ')}
                  </p>
                )}
                <div className="row gap">
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    onClick={() => navigate(`/drill?atomId=${encodeURIComponent(item.atom.id)}`)}
                  >
                    이 카드 집중 교정
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() => navigate(`/kb/${encodeURIComponent(item.atom.id)}`)}
                  >
                    지식 카드 보기
                  </button>
                </div>
              </div>
            ))}
          </section>

          <div className="stack">
            <section className="card">
              <SectionHeader
                title="반복되는 오개념"
                subtitle="같은 착각이 반복되면 여기에 쌓여요"
              />
              {data.topMisconceptions.length === 0 ? (
                <p className="muted">아직 누적된 오개념이 없어요.</p>
              ) : (
                <ul className="misconception-list">
                  {data.topMisconceptions.map((item) => (
                    <li key={item.id}>
                      <div>
                        <strong>{item.description}</strong>
                        <span>
                          {item.atomTitle} · {item.occurrences}회 · {relativeTime(item.lastSeenAt)}
                        </span>
                      </div>
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        onClick={() => navigate(`/drill?atomId=${encodeURIComponent(item.atomId)}`)}
                      >
                        교정
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section className="card">
              <SectionHeader
                title="선수 지식 병목"
                subtitle="선수 개념부터 풀면 연쇄적으로 풀려요"
              />
              {data.bottleneckSummary.length === 0 ? (
                <p className="muted">선수 관계가 등록된 카드가 아직 부족해요.</p>
              ) : (
                <ul className="bottleneck-list">
                  {data.bottleneckSummary.map((item) => (
                    <li key={item.id}>
                      <div>
                        <strong>{item.title}</strong>
                        <span>
                          취약 카드 {item.affectedLeeches}개에 영향 · 기억력{' '}
                          {percent(item.retrievability)}
                        </span>
                      </div>
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        onClick={() => navigate(`/drill?atomId=${encodeURIComponent(item.id)}`)}
                      >
                        3분 복습
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <div className="tip-banner">
              <PulseIcon width={18} height={18} />
              <span>
                취약 카드는 하루 복습 한도 안에서 우선 배치돼요. 연속으로 맞히면 간격이 빠르게
                늘어나요.
              </span>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
