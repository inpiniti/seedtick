import type { AtomSummary, DomainNode, SearchResult } from '@shared/types';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { api, errorMessage } from '../api';
import { EmptyState, ErrorBanner, Skeleton } from '../components/Common';
import { ArrowRightIcon, ReadIcon, SearchIcon } from '../components/Icons';
import { domainLabel, navigate } from '../utils';

type SortKey = 'frequency' | 'recent' | 'title';

const SORTS: { key: SortKey; label: string }[] = [
  { key: 'frequency', label: '추천순' },
  { key: 'recent', label: '최신순' },
  { key: 'title', label: '제목순' },
];

const PAGE_SIZE = 48;

export function ReadPage() {
  const [domains, setDomains] = useState<DomainNode[]>([]);
  const [atoms, setAtoms] = useState<AtomSummary[]>([]);
  const [total, setTotal] = useState(0);
  const [selectedDomain, setSelectedDomain] = useState<string | undefined>();
  const [sort, setSort] = useState<SortKey>('frequency');
  const [query, setQuery] = useState('');
  const [searchResults, setSearchResults] = useState<SearchResult[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadDomains = useCallback(() => {
    api
      .domains()
      .then((response) => setDomains(response))
      .catch(() => setDomains([]));
  }, []);

  useEffect(() => {
    loadDomains();
  }, [loadDomains]);

  const loadFirstPage = useCallback(() => {
    let cancelled = false;
    setLoading(true);
    api
      .atoms({ domain: selectedDomain, limit: PAGE_SIZE, offset: 0, orderBy: sort })
      .then((response) => {
        if (cancelled) return;
        setAtoms(response.atoms);
        setTotal(response.total);
        setError(null);
      })
      .catch((caught) => {
        if (!cancelled) setError(errorMessage(caught));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedDomain, sort]);

  useEffect(() => loadFirstPage(), [loadFirstPage]);

  useEffect(() => {
    const trimmed = query.trim();
    if (trimmed.length < 2) {
      setSearchResults(null);
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      api
        .search(trimmed)
        .then((response) => {
          if (!cancelled) {
            setSearchResults(response.results);
            setError(null);
          }
        })
        .catch((caught) => {
          if (!cancelled) setError(errorMessage(caught));
        });
    }, 220);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [query]);

  const loadMore = () => {
    setLoadingMore(true);
    api
      .atoms({ domain: selectedDomain, limit: PAGE_SIZE, offset: atoms.length, orderBy: sort })
      .then((response) => {
        setAtoms((current) => [...current, ...response.atoms]);
        setTotal(response.total);
      })
      .catch((caught) => setError(errorMessage(caught)))
      .finally(() => setLoadingMore(false));
  };

  const domainOptions = useMemo(() => domains.filter((domain) => domain.atomCount > 0), [domains]);
  const totalAtoms = useMemo(
    () => domains.reduce((sum, domain) => sum + domain.atomCount, 0),
    [domains]
  );

  const filteredSearch = useMemo(() => {
    if (!searchResults) return null;
    if (!selectedDomain) return searchResults;
    return searchResults.filter((result) => result.domain === selectedDomain);
  }, [searchResults, selectedDomain]);

  const showFeature =
    !filteredSearch && !selectedDomain && sort === 'frequency' && atoms.length > 0;
  const feature = showFeature ? atoms[0] : null;
  const feedAtoms = showFeature ? atoms.slice(1) : atoms;

  return (
    <div className="page read-page">
      <header className="page-head read-head">
        <div>
          <p className="eyebrow">읽는 지식 · 원문 근거 연결</p>
          <h1>블로그처럼 읽는 개발 지식</h1>
          <p className="subcopy">
            {totalAtoms.toLocaleString()}개 글 · {domainOptions.length}개 주제 · 문제를 풀지 않아도
            원하는 만큼 읽고 넘길 수 있어요.
          </p>
        </div>
        <button
          type="button"
          className="btn btn-ghost btn-sm"
          onClick={() => navigate('/dashboard')}
        >
          학습 현황 보기
        </button>
      </header>

      {error && <ErrorBanner message={error} onRetry={loadFirstPage} />}

      <section className="read-tools" aria-label="글 찾기와 정렬">
        <div className="read-search">
          <SearchIcon width={18} height={18} />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="제목·키워드로 글 찾기 (예: 이벤트 루프, 인덱스, 캐시)"
            aria-label="지식 글 검색"
          />
          {query && (
            <button
              type="button"
              className="read-search-clear"
              onClick={() => setQuery('')}
              aria-label="검색어 지우기"
            >
              지우기
            </button>
          )}
        </div>
        <section className="read-sort" aria-label="정렬">
          {SORTS.map((option) => (
            <button
              key={option.key}
              type="button"
              className={`read-sort-btn ${sort === option.key ? 'is-active' : ''}`}
              aria-pressed={sort === option.key}
              onClick={() => setSort(option.key)}
            >
              {option.label}
            </button>
          ))}
        </section>
      </section>

      <section className="read-domains" aria-label="주제">
        <button
          type="button"
          className={`read-chip ${!selectedDomain ? 'is-active' : ''}`}
          aria-pressed={!selectedDomain}
          onClick={() => setSelectedDomain(undefined)}
        >
          전체
        </button>
        {domainOptions.map((domain) => (
          <button
            key={domain.id}
            type="button"
            className={`read-chip ${selectedDomain === domain.id ? 'is-active' : ''}`}
            aria-pressed={selectedDomain === domain.id}
            onClick={() => setSelectedDomain(domain.id)}
          >
            {domainLabel(domain.id)}
          </button>
        ))}
      </section>

      {loading && atoms.length === 0 ? (
        <div className="read-grid">
          <Skeleton rows={4} />
          <Skeleton rows={4} />
          <Skeleton rows={4} />
        </div>
      ) : totalAtoms === 0 ? (
        <EmptyState
          icon={<ReadIcon width={26} height={26} />}
          title="아직 읽을 글이 없어요"
          description="설정에서 지식 소스를 동기화하면 원문에서 정리한 글이 여기에 채워져요."
          action={
            <button type="button" className="btn btn-primary" onClick={() => navigate('/settings')}>
              소스 연결하러 가기 <ArrowRightIcon width={18} height={18} />
            </button>
          }
        />
      ) : filteredSearch ? (
        <section className="read-search-results" aria-live="polite">
          <div className="read-section-head">
            <h2>검색 결과</h2>
            <span>
              “{query.trim()}” · {filteredSearch.length}개
            </span>
          </div>
          {filteredSearch.length === 0 ? (
            <EmptyState
              icon={<ReadIcon width={24} height={24} />}
              title="일치하는 글이 없어요"
              description="다른 키워드로 검색하거나 주제 필터를 풀어 보세요."
            />
          ) : (
            <div className="read-list">
              {filteredSearch.map((result) => (
                <a
                  key={result.atomId}
                  className="read-list-item"
                  href={`#/read/${encodeURIComponent(result.atomId)}`}
                >
                  <span className="read-domain">{domainLabel(result.domain)}</span>
                  <strong>{result.title}</strong>
                  <p>{result.elevatorPitch}</p>
                </a>
              ))}
            </div>
          )}
        </section>
      ) : (
        <>
          {feature && (
            <a
              className="read-feature"
              href={`#/read/${encodeURIComponent(feature.id)}`}
              aria-label={`${feature.title} 읽기`}
            >
              <div className="read-feature-top">
                <span className="read-domain">{domainLabel(feature.domain)}</span>
                <span className="read-minutes">{feature.readingMinutes}분 읽기</span>
              </div>
              <h2>{feature.title}</h2>
              {feature.englishTerm && <p className="read-en">{feature.englishTerm}</p>}
              <p className="read-pitch">{feature.elevatorPitch}</p>
              <div className="read-feature-foot">
                <div className="read-tags">
                  {feature.tags.slice(0, 4).map((tag) => (
                    <span key={tag} className="tag">
                      {tag}
                    </span>
                  ))}
                </div>
                <span className="read-more">
                  글 읽기 <ArrowRightIcon width={15} height={15} />
                </span>
              </div>
            </a>
          )}

          <div className="read-section-head">
            <h2>{selectedDomain ? domainLabel(selectedDomain) : '모든 글'}</h2>
            <span>{total.toLocaleString()}개</span>
          </div>

          {feedAtoms.length === 0 && !feature ? (
            <EmptyState
              icon={<ReadIcon width={24} height={24} />}
              title="조건에 맞는 글이 없어요"
              description="다른 주제를 골라 보세요."
            />
          ) : (
            <div className="read-grid">
              {feedAtoms.map((atom) => (
                <a
                  key={atom.id}
                  className="read-card"
                  href={`#/read/${encodeURIComponent(atom.id)}`}
                >
                  <div className="read-card-top">
                    <span className="read-domain">{domainLabel(atom.domain)}</span>
                    <span className="read-minutes">{atom.readingMinutes}분 읽기</span>
                  </div>
                  <h3>{atom.title}</h3>
                  {atom.englishTerm && <p className="read-en">{atom.englishTerm}</p>}
                  <p className="read-pitch">{atom.elevatorPitch}</p>
                  <div className="read-card-foot">
                    <div className="read-tags">
                      {atom.tags.slice(0, 2).map((tag) => (
                        <span key={tag} className="tag">
                          {tag}
                        </span>
                      ))}
                    </div>
                    <span className="read-more">
                      읽기 <ArrowRightIcon width={14} height={14} />
                    </span>
                  </div>
                </a>
              ))}
            </div>
          )}

          {atoms.length < total && (
            <button
              type="button"
              className="btn btn-ghost btn-block"
              onClick={loadMore}
              disabled={loadingMore}
            >
              {loadingMore
                ? '불러오는 중…'
                : `${(total - atoms.length).toLocaleString()}개 글 더 보기`}
            </button>
          )}
        </>
      )}
    </div>
  );
}
