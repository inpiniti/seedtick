import type { AtomDetail, AtomSummary } from '@shared/types';
import { useEffect, useRef, useState } from 'react';
import { api, errorMessage } from '../api';
import { ErrorBanner, Skeleton } from '../components/Common';
import { ArrowLeftIcon, ArrowRightIcon, ExternalIcon } from '../components/Icons';
import { Markdown } from '../components/Markdown';
import { difficultyLabel, domainLabel, navigate } from '../utils';

interface Neighbors {
  prev: AtomSummary | null;
  next: AtomSummary | null;
}

export function ArticlePage({ atomId }: { atomId: string }) {
  const [detail, setDetail] = useState<AtomDetail | null>(null);
  const [neighbors, setNeighbors] = useState<Neighbors>({ prev: null, next: null });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [progress, setProgress] = useState(0);
  const articleRef = useRef<HTMLElement>(null);

  const load = () => {
    setLoading(true);
    setError(null);
    api
      .atom(atomId)
      .then((response) => {
        setDetail(response);
        setError(null);
      })
      .catch((caught) => {
        setDetail(null);
        setError(errorMessage(caught));
      })
      .finally(() => setLoading(false));
  };

  // biome-ignore lint/correctness/useExhaustiveDependencies: atomId가 바뀔 때만 다시 불러온다.
  useEffect(load, [atomId]);

  useEffect(() => {
    const baseTitle = 'Knowledge Drill — 블로그처럼 읽는 개발 지식';
    document.title = detail ? `${detail.title} — Knowledge Drill` : baseTitle;
    return () => {
      document.title = baseTitle;
    };
  }, [detail]);

  useEffect(() => {
    if (!detail) return;
    let cancelled = false;
    api
      .atoms({ domain: detail.domain, limit: 200, orderBy: 'frequency' })
      .then((response) => {
        if (cancelled) return;
        const index = response.atoms.findIndex((atom) => atom.id === detail.id);
        setNeighbors(
          index >= 0
            ? {
                prev: index > 0 ? response.atoms[index - 1] : null,
                next: index < response.atoms.length - 1 ? response.atoms[index + 1] : null,
              }
            : { prev: null, next: null }
        );
      })
      .catch(() => {
        if (!cancelled) setNeighbors({ prev: null, next: null });
      });
    return () => {
      cancelled = true;
    };
  }, [detail]);

  useEffect(() => {
    if (!detail) return;
    const onScroll = () => {
      const element = articleRef.current;
      if (!element) return;
      const totalHeight = element.offsetHeight - window.innerHeight;
      const current = window.scrollY - element.offsetTop;
      setProgress(totalHeight > 0 ? Math.min(1, Math.max(0, current / totalHeight)) : 0);
    };
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll);
    return () => {
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onScroll);
    };
  }, [detail]);

  if (loading && !detail) {
    return (
      <div className="page article-page">
        <div className="article card">
          <Skeleton rows={6} />
        </div>
      </div>
    );
  }

  if (!detail) {
    return (
      <div className="page article-page">
        <div className="article card">
          {error ? (
            <ErrorBanner message={error} onRetry={load} />
          ) : (
            <p className="muted">글을 찾지 못했어요.</p>
          )}
          <div className="article-missing">
            <button type="button" className="btn btn-ghost" onClick={() => navigate('/')}>
              <ArrowLeftIcon width={16} height={16} /> 모든 글로 돌아가기
            </button>
          </div>
        </div>
      </div>
    );
  }

  const hasNeighbors = neighbors.prev || neighbors.next;

  return (
    <div className="page article-page">
      <div className="read-progress" aria-hidden="true">
        <span style={{ width: `${progress * 100}%` }} />
      </div>

      <nav className="article-topbar" aria-label="글 이동">
        <button type="button" className="article-back" onClick={() => navigate('/')}>
          <ArrowLeftIcon width={16} height={16} /> 모든 글
        </button>
        <span className="article-topbar-domain">{domainLabel(detail.domain)}</span>
        <button
          type="button"
          className="article-back"
          onClick={() => navigate(`/kb/${encodeURIComponent(detail.id)}`)}
        >
          백과에서 보기
        </button>
      </nav>

      <article className="article card" ref={articleRef}>
        <header className="article-head">
          <div className="read-tags">
            <span className="tag read-domain-tag">{domainLabel(detail.domain)}</span>
            {detail.quality === 'curated' && <span className="tag">큐레이션</span>}
          </div>
          <h1>{detail.title}</h1>
          {detail.englishTerm && <p className="article-en">{detail.englishTerm}</p>}
          <p className="article-dek">{detail.elevatorPitch}</p>
          <div className="article-meta">
            <span>{detail.readingMinutes}분 읽기</span>
            <span>난이도 {difficultyLabel(detail.difficulty)}</span>
            {detail.sources.length > 0 && <span>원문 근거 {detail.sources.length}개</span>}
            {detail.tags.length > 0 && <span>태그 {detail.tags.length}개</span>}
          </div>
          {detail.tags.length > 0 && (
            <div className="read-tags article-tags">
              {detail.tags.slice(0, 10).map((tag) => (
                <span key={tag} className="tag">
                  {tag}
                </span>
              ))}
            </div>
          )}
        </header>

        <div className="article-body">
          {detail.whyNeeded && (
            <section className="article-section">
              <h2>왜 필요한가요</h2>
              <p>{detail.whyNeeded}</p>
            </section>
          )}

          {detail.mechanismMd && (
            <section className="article-section">
              <h2>어떻게 동작하나요</h2>
              <Markdown>{detail.mechanismMd}</Markdown>
            </section>
          )}

          {detail.comparisonMd && (
            <section className="article-section">
              <h2>비교와 트레이드오프</h2>
              <Markdown>{detail.comparisonMd}</Markdown>
            </section>
          )}

          {detail.codeExampleMd && (
            <section className="article-section">
              <h2>코드로 보기</h2>
              <Markdown>{detail.codeExampleMd}</Markdown>
            </section>
          )}

          {detail.misconceptions.length > 0 && (
            <section className="article-section">
              <h2>자주 하는 오해</h2>
              <ul className="article-misconceptions">
                {detail.misconceptions.map((item) => (
                  <li key={item.wrong}>
                    <strong>오해 · {item.wrong}</strong>
                    <p>실제 · {item.actual}</p>
                    {item.whyConfusing && <span>헷갈리는 이유 · {item.whyConfusing}</span>}
                  </li>
                ))}
              </ul>
            </section>
          )}

          {detail.edgeCasesMd && (
            <section className="article-section">
              <h2>놓치기 쉬운 엣지 케이스</h2>
              <Markdown>{detail.edgeCasesMd}</Markdown>
            </section>
          )}

          {detail.rubric.length > 0 && (
            <section className="article-section">
              <h2>읽고 나서 스스로 점검해 보세요</h2>
              <p className="article-section-note">
                아래 문장을 말로 설명할 수 있으면 이 글을 충분히 이해한 거예요.
              </p>
              <ul className="article-checkpoints">
                {detail.rubric.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            </section>
          )}

          {(detail.prerequisites.length > 0 || detail.related.length > 0) && (
            <section className="article-section">
              <h2>이어서 읽을 글</h2>
              <div className="article-related">
                {detail.prerequisites.length > 0 && (
                  <div>
                    <span className="label">먼저 읽으면 좋아요</span>
                    <div className="article-related-list">
                      {detail.prerequisites.map((item) => (
                        <a
                          key={item.id}
                          className="article-related-item"
                          href={`#/read/${encodeURIComponent(item.id)}`}
                        >
                          {item.title}
                          <ArrowRightIcon width={14} height={14} />
                        </a>
                      ))}
                    </div>
                  </div>
                )}
                {detail.related.length > 0 && (
                  <div>
                    <span className="label">함께 보면 좋아요</span>
                    <div className="article-related-list">
                      {detail.related.map((item) => (
                        <a
                          key={item.id}
                          className="article-related-item"
                          href={`#/read/${encodeURIComponent(item.id)}`}
                        >
                          {item.title}
                          <ArrowRightIcon width={14} height={14} />
                        </a>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </section>
          )}

          {detail.sources.length > 0 && (
            <section className="article-section">
              <h2>원문 출처</h2>
              <div className="article-sources">
                {detail.sources.map((source) => (
                  <a
                    key={`${source.repo}-${source.path}-${source.anchor ?? ''}`}
                    href={`https://github.com/${source.repo}/blob/${source.commit ?? 'HEAD'}/${source.path}${
                      source.anchor ? source.anchor : ''
                    }`}
                    target="_blank"
                    rel="noreferrer noopener"
                  >
                    <ExternalIcon width={14} height={14} />
                    <span>
                      {source.repo} · {source.path}
                      {source.anchor ?? ''}
                    </span>
                  </a>
                ))}
              </div>
              <p className="article-source-note">
                원문의 섹션 경로와 앵커를 그대로 남겨 두었어요. GitHub에서 직접 대조해 볼 수 있어요.
              </p>
            </section>
          )}
        </div>

        <footer className="article-footer">
          <p>여기까지 읽었어요. 기억나는 것만 남겨도 충분해요.</p>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => navigate(`/drill?atomId=${encodeURIComponent(detail.id)}`)}
          >
            연습 문제로 확인하고 싶다면
          </button>
        </footer>
      </article>

      {hasNeighbors && (
        <nav className="article-pager" aria-label="이전 글과 다음 글">
          {neighbors.prev ? (
            <a
              className="article-pager-item"
              href={`#/read/${encodeURIComponent(neighbors.prev.id)}`}
            >
              <span>← 이전 글</span>
              <strong>{neighbors.prev.title}</strong>
            </a>
          ) : (
            <span />
          )}
          {neighbors.next ? (
            <a
              className="article-pager-item is-next"
              href={`#/read/${encodeURIComponent(neighbors.next.id)}`}
            >
              <span>다음 글 →</span>
              <strong>{neighbors.next.title}</strong>
            </a>
          ) : (
            <span />
          )}
        </nav>
      )}
    </div>
  );
}
