import type { AtomDetail, AtomSummary, DomainNode, SearchResult, SourceRef } from '@shared/types';
import { useEffect, useMemo, useState } from 'react';
import { api, errorMessage } from '../api';
import { EmptyState, ErrorBanner, Skeleton } from '../components/Common';
import { ArrowLeftIcon, BookIcon, ExternalIcon, LayersIcon, SearchIcon } from '../components/Icons';
import { Markdown } from '../components/Markdown';
import { DOMAIN_LABELS, difficultyLabel, navigate } from '../utils';

function sourceHref(source: SourceRef): string {
  return `https://github.com/${source.repo}/blob/${source.commit ?? 'HEAD'}/${source.path}${
    source.anchor ? source.anchor : ''
  }`;
}

export function KnowledgePage({ atomId }: { atomId?: string }) {
  const [domains, setDomains] = useState<DomainNode[]>([]);
  const [atoms, setAtoms] = useState<AtomSummary[]>([]);
  const [total, setTotal] = useState(0);
  const [offset, setOffset] = useState(0);
  const [selectedDomain, setSelectedDomain] = useState<string | undefined>();
  const [search, setSearch] = useState('');
  const [searchResults, setSearchResults] = useState<SearchResult[] | null>(null);
  const [detail, setDetail] = useState<AtomDetail | null>(null);
  const [loadingList, setLoadingList] = useState(true);
  const [loadingDetail, setLoadingDetail] = useState(Boolean(atomId));
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api
      .domains()
      .then(setDomains)
      .catch((caught) => setError(errorMessage(caught)));
  }, []);

  useEffect(() => {
    let cancelled = false;
    setLoadingList(true);
    api
      .atoms({ domain: selectedDomain, limit: 60, offset: 0 })
      .then((response) => {
        if (cancelled) return;
        setAtoms(response.atoms);
        setTotal(response.total);
        setOffset(response.atoms.length);
        setError(null);
      })
      .catch((caught) => {
        if (!cancelled) setError(errorMessage(caught));
      })
      .finally(() => {
        if (!cancelled) setLoadingList(false);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedDomain]);

  useEffect(() => {
    if (!atomId) {
      setDetail(null);
      return;
    }
    let cancelled = false;
    setLoadingDetail(true);
    api
      .atom(atomId)
      .then((response) => {
        if (!cancelled) {
          setDetail(response);
          setError(null);
        }
      })
      .catch((caught) => {
        if (!cancelled) setError(errorMessage(caught));
      })
      .finally(() => {
        if (!cancelled) setLoadingDetail(false);
      });
    return () => {
      cancelled = true;
    };
  }, [atomId]);

  useEffect(() => {
    const trimmed = search.trim();
    if (trimmed.length < 2) {
      setSearchResults(null);
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      api
        .search(trimmed)
        .then((response) => {
          if (!cancelled) setSearchResults(response.results);
        })
        .catch((caught) => {
          if (!cancelled) setError(errorMessage(caught));
        });
    }, 220);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [search]);

  const loadMore = () => {
    setLoadingList(true);
    api
      .atoms({ domain: selectedDomain, limit: 60, offset })
      .then((response) => {
        setAtoms((current) => [...current, ...response.atoms]);
        setOffset((current) => current + response.atoms.length);
        setTotal(response.total);
      })
      .catch((caught) => setError(errorMessage(caught)))
      .finally(() => setLoadingList(false));
  };

  const domainOptions = useMemo(() => domains.filter((domain) => domain.atomCount > 0), [domains]);

  const totalAtoms = useMemo(
    () => domains.reduce((sum, domain) => sum + domain.atomCount, 0),
    [domains]
  );

  const results = searchResults ?? atoms;
  const firstSource = detail?.sources[0];

  return (
    <div className={`kb-shell${atomId ? ' has-detail' : ''}`}>
      <aside className="kb-panel" aria-label="지식 카드 목록">
        <div className="kb-panel-head">
          <div className="panel-header">
            <h2 className="panel-title">
              <BookIcon width={18} height={18} className="panel-title-icon" />
              지식 백과
            </h2>
            <span className="count-badge">{totalAtoms.toLocaleString()}개</span>
          </div>

          <div className="kb-search">
            <SearchIcon width={16} height={16} />
            <input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="이 도메인 안에서 검색"
              aria-label="지식 카드 검색"
            />
          </div>

          <fieldset className="domain-chips" aria-label="도메인 선택">
            <button
              type="button"
              className={`chip ${!selectedDomain ? 'chip-active' : ''}`}
              aria-pressed={!selectedDomain}
              onClick={() => setSelectedDomain(undefined)}
            >
              전체 <em>{totalAtoms}</em>
            </button>
            {domainOptions.map((domain) => (
              <button
                key={domain.id}
                type="button"
                className={`chip ${selectedDomain === domain.id ? 'chip-active' : ''}`}
                aria-pressed={selectedDomain === domain.id}
                onClick={() => setSelectedDomain(domain.id)}
              >
                {DOMAIN_LABELS[domain.id] ?? domain.name} <em>{domain.atomCount}</em>
              </button>
            ))}
          </fieldset>

          <div className="kb-list-head">
            <output>
              {searchResults ? `검색 결과 ${searchResults.length}개` : `${total}개 카드`}
            </output>
            {selectedDomain && (
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => setSelectedDomain(undefined)}
              >
                필터 해제
              </button>
            )}
          </div>
        </div>

        <div className="kb-panel-scroll">
          {error && <ErrorBanner message={error} />}

          {loadingList && atoms.length === 0 ? (
            <div className="kb-panel-state">
              <Skeleton rows={6} />
            </div>
          ) : results.length === 0 ? (
            <EmptyState
              icon={<BookIcon width={22} height={22} />}
              title="조건에 맞는 카드가 없어요"
              description="다른 도메인을 고르거나 검색어를 줄여 보세요."
            />
          ) : (
            <ul className="atom-list">
              {searchResults
                ? searchResults.map((result) => (
                    <li key={result.atomId}>
                      <button
                        type="button"
                        className={atomId === result.atomId ? 'is-active' : ''}
                        aria-current={atomId === result.atomId ? 'page' : undefined}
                        onClick={() => navigate(`/kb/${encodeURIComponent(result.atomId)}`)}
                      >
                        <strong>{result.title}</strong>
                        <span>{result.elevatorPitch}</span>
                        <em>{DOMAIN_LABELS[result.domain] ?? result.domain}</em>
                      </button>
                    </li>
                  ))
                : atoms.map((atom) => (
                    <li key={atom.id}>
                      <button
                        type="button"
                        className={atomId === atom.id ? 'is-active' : ''}
                        aria-current={atomId === atom.id ? 'page' : undefined}
                        onClick={() => navigate(`/kb/${encodeURIComponent(atom.id)}`)}
                      >
                        <div className="atom-list-title">
                          <strong>{atom.title}</strong>
                          {atom.quality === 'curated' && <span className="tag">큐레이션</span>}
                        </div>
                        <span>{atom.elevatorPitch}</span>
                        <em>{DOMAIN_LABELS[atom.domain] ?? atom.domain}</em>
                      </button>
                    </li>
                  ))}
            </ul>
          )}

          {!searchResults && atoms.length < total && (
            <button
              type="button"
              className="btn btn-ghost btn-block kb-more"
              onClick={loadMore}
              disabled={loadingList}
            >
              {loadingList ? '불러오는 중…' : `${total - atoms.length}개 더 보기`}
            </button>
          )}
        </div>
      </aside>

      <section className="kb-detail-panel" aria-label="지식 카드 상세">
        {loadingDetail ? (
          <div className="detail-state">
            <Skeleton rows={8} />
          </div>
        ) : !detail ? (
          atomId && error ? (
            <div className="detail-state">
              <ErrorBanner message={error} />
            </div>
          ) : (
            <div className="detail-state">
              <EmptyState
                icon={<LayersIcon width={26} height={26} />}
                title="카드를 골라 주세요"
                description="왼쪽 목록에서 개념을 선택하면 정의·메커니즘·비교표·오개념·출처를 한 번에 볼 수 있어요."
              />
            </div>
          )
        ) : (
          <>
            <header className="detail-head">
              <div className="detail-head-row">
                <button
                  type="button"
                  className="icon-btn kb-back"
                  onClick={() => navigate('/kb')}
                  aria-label="목록으로 돌아가기"
                >
                  <ArrowLeftIcon width={18} height={18} />
                </button>
                <div className="detail-head-main">
                  <span className="eyebrow">{DOMAIN_LABELS[detail.domain] ?? detail.domain}</span>
                  <h1>{detail.title}</h1>
                  {detail.englishTerm && <p className="english-term">{detail.englishTerm}</p>}
                </div>
                {firstSource && (
                  <div className="detail-actions">
                    <a
                      className="btn btn-ghost btn-sm detail-source-btn"
                      href={sourceHref(firstSource)}
                      target="_blank"
                      rel="noreferrer noopener"
                      aria-label="원문 보기"
                    >
                      <ExternalIcon width={14} height={14} /> <span>원문 보기</span>
                    </a>
                  </div>
                )}
              </div>

              <div className="detail-meta">
                <span className="pill pill-muted">{difficultyLabel(detail.difficulty)}</span>
                <span className="pill pill-muted">빈출 {detail.frequency}/5</span>
                <span
                  className={`pill ${detail.quality === 'curated' ? 'pill-accent' : 'pill-muted'}`}
                >
                  {detail.quality === 'curated' ? '큐레이션' : '원문 수집'}
                </span>
              </div>

              {detail.tags.length > 0 && (
                <div className="tag-row">
                  {detail.tags.slice(0, 8).map((tag) => (
                    <span key={tag} className="tag">
                      {tag}
                    </span>
                  ))}
                </div>
              )}
            </header>

            <div className="detail-scroll" key={atomId}>
              <article className="atom-detail">
                <section className="detail-section">
                  <h2>1. 한 줄 핵심 정의</h2>
                  <p className="pitch">{detail.elevatorPitch}</p>
                </section>

                <section className="detail-section">
                  <h2>2. 왜 필요한가</h2>
                  <p>{detail.whyNeeded}</p>
                </section>

                <section className="detail-section">
                  <h2>3. 내부 동작 메커니즘</h2>
                  <Markdown>{detail.mechanismMd}</Markdown>
                </section>

                {detail.comparisonMd && (
                  <section className="detail-section">
                    <h2>4. 비교표</h2>
                    <Markdown>{detail.comparisonMd}</Markdown>
                  </section>
                )}

                {detail.codeExampleMd && (
                  <section className="detail-section">
                    <h2>5. 실전 코드 & 실행 추적</h2>
                    <Markdown>{detail.codeExampleMd}</Markdown>
                  </section>
                )}

                {detail.misconceptions.length > 0 && (
                  <section className="detail-section">
                    <h2>6. 흔한 오개념</h2>
                    <ul className="misconception-cards">
                      {detail.misconceptions.map((item) => (
                        <li key={item.wrong}>
                          <strong>❌ {item.wrong}</strong>
                          <p>✅ {item.actual}</p>
                          {item.whyConfusing && <span>헷갈리는 이유: {item.whyConfusing}</span>}
                        </li>
                      ))}
                    </ul>
                  </section>
                )}

                {detail.edgeCasesMd && (
                  <section className="detail-section">
                    <h2>7. 엣지 케이스</h2>
                    <Markdown>{detail.edgeCasesMd}</Markdown>
                  </section>
                )}

                <section className="detail-section">
                  <h2>8. 이해 체크포인트</h2>
                  <ul className="rubric-list">
                    {detail.rubric.map((item) => (
                      <li key={item}>{item}</li>
                    ))}
                  </ul>
                </section>

                {(detail.prerequisites.length > 0 || detail.related.length > 0) && (
                  <section className="detail-section">
                    <h2>9. 연결된 지식 그래프</h2>
                    <div className="graph-list">
                      {detail.prerequisites.length > 0 && (
                        <div>
                          <span className="label">선수 개념</span>
                          {detail.prerequisites.map((item) => (
                            <button
                              key={item.id}
                              type="button"
                              className="graph-node"
                              onClick={() => navigate(`/kb/${encodeURIComponent(item.id)}`)}
                            >
                              {item.title}
                            </button>
                          ))}
                        </div>
                      )}
                      {detail.related.length > 0 && (
                        <div>
                          <span className="label">연관 개념</span>
                          {detail.related.map((item) => (
                            <button
                              key={item.id}
                              type="button"
                              className="graph-node"
                              onClick={() => navigate(`/kb/${encodeURIComponent(item.id)}`)}
                            >
                              {item.title}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  </section>
                )}

                <section className="detail-section">
                  <h2>10. 원문 출처</h2>
                  <div className="source-links">
                    {detail.sources.map((source) => (
                      <a
                        key={`${source.repo}-${source.path}-${source.anchor ?? ''}`}
                        href={sourceHref(source)}
                        target="_blank"
                        rel="noreferrer noopener"
                      >
                        <ExternalIcon width={14} height={14} /> {source.repo} · {source.path}
                        {source.anchor ?? ''}
                      </a>
                    ))}
                  </div>
                  <p className="source-note">
                    원문의 섹션 경로와 줄 앵커를 그대로 보존했어요. 수집 이후에도 GitHub에서 바로
                    대조할 수 있어요.
                  </p>
                </section>
              </article>
            </div>
          </>
        )}
      </section>
    </div>
  );
}
