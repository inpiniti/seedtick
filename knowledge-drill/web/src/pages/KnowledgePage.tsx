import type { AtomDetail, AtomSummary, DomainNode, SearchResult } from '@shared/types';
import { useEffect, useMemo, useState } from 'react';
import { api, errorMessage } from '../api';
import { EmptyState, ErrorBanner, SectionHeader, Skeleton } from '../components/Common';
import {
  ArrowRightIcon,
  BookIcon,
  ExternalIcon,
  LayersIcon,
  SearchIcon,
  SparkIcon,
} from '../components/Icons';
import { Markdown } from '../components/Markdown';
import { difficultyLabel, navigate, nextDueLabel, percent } from '../utils';

const DOMAIN_LABELS: Record<string, string> = {
  '01-cs-os-architecture': 'OS & 컴퓨터 구조',
  '02-network-protocols': '네트워크 & 프로토콜',
  '03-database-storage': '데이터베이스 & 스토리지',
  '04-data-structures-algorithms': '자료구조 & 알고리즘',
  '05-javascript-typescript': 'JavaScript & TypeScript',
  '06-frontend-browser-web': '브라우저 & 프론트엔드',
  '07-backend-distributed-systems': '백엔드 & 분산 시스템',
  '08-security-cryptography': '보안 & 암호학',
  '09-software-design-patterns': '소프트웨어 공학 & 패턴',
  '10-linux-shell-devops': '리눅스·셸·컨테이너',
  '11-classic-cs-papers': '고전 CS 논문',
};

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

  return (
    <div className="page kb-page">
      <header className="page-head compact">
        <div>
          <p className="eyebrow">지식 백과 · 원문 근거 포함</p>
          <h1>탁 치면 바로 나오는 전체 정리</h1>
          <p className="subcopy">
            {totalAtoms.toLocaleString()}개 지식 카드 · 11개 도메인 · 원문 섹션과 연결된 근거 카드
          </p>
        </div>
        <button
          type="button"
          className="btn btn-ghost"
          onClick={() => {
            window.dispatchEvent(new CustomEvent('kd:search'));
          }}
        >
          <SearchIcon width={18} height={18} /> 검색 <kbd>Ctrl K</kbd>
        </button>
      </header>

      {error && <ErrorBanner message={error} />}

      <div className="kb-layout">
        <aside className="kb-domains card">
          <button
            type="button"
            className={`domain-tab ${!selectedDomain ? 'is-active' : ''}`}
            onClick={() => setSelectedDomain(undefined)}
          >
            <span>전체 도메인</span>
            <em>{totalAtoms}</em>
          </button>
          {domainOptions.map((domain) => (
            <button
              key={domain.id}
              type="button"
              className={`domain-tab ${selectedDomain === domain.id ? 'is-active' : ''}`}
              onClick={() => setSelectedDomain(domain.id)}
            >
              <span>{DOMAIN_LABELS[domain.id] ?? domain.name}</span>
              <em>{domain.atomCount}</em>
            </button>
          ))}
        </aside>

        <section className="kb-list card">
          <div className="kb-search">
            <SearchIcon width={18} height={18} />
            <input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="이 도메인 안에서 검색"
              aria-label="지식 카드 검색"
            />
          </div>

          <div className="kb-list-head">
            <span>{searchResults ? `검색 결과 ${searchResults.length}개` : `${total}개 카드`}</span>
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

          {loadingList && atoms.length === 0 ? (
            <Skeleton rows={6} />
          ) : (searchResults ?? atoms).length === 0 ? (
            <EmptyState
              icon={<BookIcon width={24} height={24} />}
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
                        onClick={() => navigate(`/kb/${encodeURIComponent(atom.id)}`)}
                      >
                        <div className="atom-list-title">
                          <strong>{atom.title}</strong>
                          {atom.isLeech && <span className="dot dot-danger" />}
                          {atom.quality === 'curated' && <span className="tag">큐레이션</span>}
                        </div>
                        <span>{atom.elevatorPitch}</span>
                        <em>
                          {atom.masteryStage > 1 ? `Stage ${atom.masteryStage}` : '새 개념'} ·
                          기억력 {percent(atom.retrievability)}
                        </em>
                      </button>
                    </li>
                  ))}
            </ul>
          )}

          {!searchResults && atoms.length < total && (
            <button
              type="button"
              className="btn btn-ghost btn-block"
              onClick={loadMore}
              disabled={loadingList}
            >
              {loadingList ? '불러오는 중…' : `${total - atoms.length}개 더 보기`}
            </button>
          )}
        </section>

        <article className="kb-detail card">
          {loadingDetail ? (
            <Skeleton rows={8} />
          ) : !detail ? (
            <EmptyState
              icon={<LayersIcon width={26} height={26} />}
              title="카드를 골라 주세요"
              description="왼쪽 목록에서 개념을 선택하면 정의·메커니즘·비교표·오개념·출처를 한 번에 볼 수 있어요."
            />
          ) : (
            <div className="atom-detail">
              <div className="detail-head">
                <div>
                  <span className="eyebrow">{DOMAIN_LABELS[detail.domain] ?? detail.domain}</span>
                  <h1>{detail.title}</h1>
                  {detail.englishTerm && <p className="english-term">{detail.englishTerm}</p>}
                </div>
                <div className="detail-actions">
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    onClick={() => navigate(`/drill?atomId=${encodeURIComponent(detail.id)}`)}
                  >
                    이 개념만 훈련 <ArrowRightIcon width={16} height={16} />
                  </button>
                </div>
              </div>

              <div className="detail-meta">
                <span>{difficultyLabel(detail.difficulty)}</span>
                <span>빈출 {detail.frequency}/5</span>
                <span>기억력 {percent(detail.retrievability)}</span>
                <span>다음 복습 {nextDueLabel(detail.dueAt)}</span>
                <span className={detail.isLeech ? 'warn' : ''}>
                  {detail.isLeech ? '취약 개념' : `Stage ${detail.masteryStage}`}
                </span>
                <span className="tag">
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
                            {item.title} · {percent(item.retrievability)}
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
                            {item.title} · {percent(item.retrievability)}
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
                      href={`https://github.com/${source.repo}/blob/${source.commit ?? 'HEAD'}/${source.path}${
                        source.anchor ? source.anchor : ''
                      }`}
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

              <div className="detail-foot">
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => navigate(`/drill?atomId=${encodeURIComponent(detail.id)}`)}
                >
                  <SparkIcon width={18} height={18} /> 이 개념만 바로 훈련하기
                </button>
                <span className="muted">
                  정답률{' '}
                  {detail.correctRate == null ? '—' : `${Math.round(detail.correctRate * 100)}%`} ·
                  복습 {detail.reviewLogsCount}회
                </span>
              </div>
            </div>
          )}
        </article>
      </div>
    </div>
  );
}
