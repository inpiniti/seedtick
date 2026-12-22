import { useEffect, useMemo, useRef, useState } from 'react';
import {
  CircleAlert,
  ExternalLink,
  Flame,
  LoaderCircle,
  MousePointerClick,
  PackageSearch,
  RefreshCw,
  Rocket,
  Search,
  ShoppingBag,
  TrendingUp,
  Truck,
} from 'lucide-react';
import { fetchKeywords, fetchProducts } from './api';
import type {
  CoupangProduct,
  KeywordCategoryGroup,
  KeywordItem,
  KeywordsResponse,
} from './api';

type LoadState = 'idle' | 'loading' | 'success' | 'error';
type ProductState = 'idle' | 'loading' | 'success' | 'error';

function formatPrice(price: number): string {
  return `₩${price.toLocaleString('ko-KR')}`;
}

function formatGeneratedAt(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString('ko-KR', {
    month: 'long',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

function isAbortError(error: unknown): boolean {
  return error instanceof DOMException && error.name === 'AbortError';
}

function credentialHint(message: string): string | null {
  if (message.includes('NAVER_CLIENT_ID')) {
    return 'partners/.env 파일에 NAVER_CLIENT_ID와 NAVER_CLIENT_SECRET을 입력하고 API 서버를 다시 실행해 주세요.';
  }
  if (message.includes('COUPANG_ACCESS_KEY')) {
    return 'partners/.env 파일에 COUPANG_ACCESS_KEY와 COUPANG_SECRET_KEY를 입력하고 API 서버를 다시 실행해 주세요.';
  }
  return null;
}

function KeywordSkeleton() {
  return (
    <div className="keyword-skeleton" aria-hidden="true">
      {[0, 1, 2, 3, 4, 5, 6, 7].map((index) => (
        <div className="keyword-skeleton-row" key={index}>
          <span className="skeleton-bar skeleton-rank" />
          <span className="skeleton-bar skeleton-term" />
          <span className="skeleton-bar skeleton-score" />
        </div>
      ))}
    </div>
  );
}

function ProductSkeleton() {
  return (
    <div className="product-skeleton" aria-hidden="true">
      {[0, 1, 2, 3].map((index) => (
        <div className="product-skeleton-row" key={index}>
          <span className="skeleton-thumb" />
          <span className="product-skeleton-lines">
            <span className="skeleton-bar skeleton-product-name" />
            <span className="skeleton-bar skeleton-product-price" />
          </span>
        </div>
      ))}
    </div>
  );
}

function ProductRow({ product }: { product: CoupangProduct }) {
  return (
    <li className="product-row">
      <img className="product-image" src={product.imageUrl} alt="" loading="lazy" />
      <div className="product-info">
        <p className="product-name">{product.name}</p>
        <div className="product-badges">
          {product.isRocket ? (
            <span className="badge badge-rocket">
              <Rocket size={12} aria-hidden="true" />
              로켓배송
            </span>
          ) : null}
          {product.isFreeShipping ? (
            <span className="badge badge-free">
              <Truck size={12} aria-hidden="true" />
              무료배송
            </span>
          ) : null}
        </div>
        <p className="product-price">{formatPrice(product.price)}</p>
      </div>
      <a
        className="product-link"
        href={product.productUrl}
        target="_blank"
        rel="sponsored noopener noreferrer"
      >
        쿠팡에서 보기
        <ExternalLink size={14} aria-hidden="true" />
      </a>
    </li>
  );
}

export default function App() {
  const [keywordState, setKeywordState] = useState<LoadState>('idle');
  const [keywordData, setKeywordData] = useState<KeywordsResponse | null>(null);
  const [keywordError, setKeywordError] = useState<string | null>(null);

  const [filterText, setFilterText] = useState('');
  const [activeCategoryId, setActiveCategoryId] = useState('all');

  const [selectedTerm, setSelectedTerm] = useState<string | null>(null);
  const [selectedKeywordId, setSelectedKeywordId] = useState<string | null>(null);
  const [productState, setProductState] = useState<ProductState>('idle');
  const [products, setProducts] = useState<CoupangProduct[]>([]);
  const [productError, setProductError] = useState<string | null>(null);
  const [manualTerm, setManualTerm] = useState('');

  const keywordAbortRef = useRef<AbortController | null>(null);
  const productAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => {
      keywordAbortRef.current?.abort();
      productAbortRef.current?.abort();
    };
  }, []);

  const loadKeywords = async () => {
    keywordAbortRef.current?.abort();
    const controller = new AbortController();
    keywordAbortRef.current = controller;
    setKeywordState('loading');
    setKeywordError(null);

    try {
      const data = await fetchKeywords(controller.signal);
      setKeywordData(data);
      setKeywordState('success');
    } catch (error) {
      if (isAbortError(error)) return;
      setKeywordState('error');
      setKeywordError(error instanceof Error ? error.message : '데이터를 불러오지 못했어요.');
    }
  };

  const loadProducts = async (term: string, keywordId: string | null) => {
    productAbortRef.current?.abort();
    const controller = new AbortController();
    productAbortRef.current = controller;
    setSelectedTerm(term);
    setSelectedKeywordId(keywordId);
    setProductState('loading');
    setProductError(null);
    setProducts([]);

    try {
      const data = await fetchProducts(term, controller.signal);
      setProducts(data.products);
      setProductState('success');
    } catch (error) {
      if (isAbortError(error)) return;
      setProductState('error');
      setProductError(error instanceof Error ? error.message : '상품을 불러오지 못했어요.');
    }
  };

  const handleManualSearch = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const term = manualTerm.trim();
    if (term.length === 0) return;
    void loadProducts(term, null);
  };

  const visibleGroups = useMemo<KeywordCategoryGroup[]>(() => {
    if (!keywordData) return [];
    const query = filterText.trim().toLowerCase();
    return keywordData.categories
      .filter((group) => activeCategoryId === 'all' || group.id === activeCategoryId)
      .map((group) => ({
        ...group,
        items: group.items.filter(
          (item) => query.length === 0 || item.term.toLowerCase().includes(query)
        ),
      }))
      .filter((group) => group.items.length > 0);
  }, [keywordData, filterText, activeCategoryId]);

  const visibleCount = useMemo(
    () => visibleGroups.reduce((sum, group) => sum + group.items.length, 0),
    [visibleGroups]
  );

  const rankById = useMemo(() => {
    const ranks = new Map<string, number>();
    keywordData?.categories.forEach((group) => {
      group.items.forEach((item, index) => ranks.set(item.id, index + 1));
    });
    return ranks;
  }, [keywordData]);

  const maxScoreByCategory = useMemo(() => {
    const maxScores = new Map<string, number>();
    keywordData?.categories.forEach((group) => {
      const max = group.items.reduce((maxScore, item) => {
        return item.score !== null && item.score > maxScore ? item.score : maxScore;
      }, 0);
      maxScores.set(group.id, max);
    });
    return maxScores;
  }, [keywordData]);

  const keywordHint = keywordError ? credentialHint(keywordError) : null;
  const productHint = productError ? credentialHint(productError) : null;

  const handleSelectKeyword = (item: KeywordItem) => {
    setManualTerm(item.term);
    void loadProducts(item.term, item.id);
  };

  return (
    <div className="page">
      <header className="hero">
        <p className="hero-eyebrow">
          <TrendingUp size={16} aria-hidden="true" />
          네이버 쇼핑인사이트 × 쿠팡 파트너스
        </p>
        <h1 className="hero-title">파트너스 키워드 인사이트</h1>
        <p className="hero-subtitle">
          인기 키워드 200개를 한 번에 조회하고, 키워드를 누르면 연관 쿠팡 상품을 바로 살펴봐요.
        </p>
        <button
          type="button"
          className="primary-button hero-cta"
          onClick={() => void loadKeywords()}
          disabled={keywordState === 'loading'}
        >
          {keywordState === 'loading' ? (
            <>
              <LoaderCircle className="spin" size={20} aria-hidden="true" />
              키워드를 조회하고 있어요
            </>
          ) : keywordState === 'success' ? (
            <>
              <RefreshCw size={20} aria-hidden="true" />
              다시 조회하기
            </>
          ) : (
            <>
              <Search size={20} aria-hidden="true" />
              인기 키워드 200개 조회하기
            </>
          )}
        </button>
        {keywordState === 'loading' ? (
          <p className="hero-progress" role="status">
            카테고리별로 키워드를 비교하고 있어요. 잠시만 기다려 주세요.
          </p>
        ) : null}
        {keywordData && keywordState !== 'loading' ? (
          <p className="hero-meta">
            {keywordData.source} · {keywordData.startDate} ~ {keywordData.endDate} ·{' '}
            {formatGeneratedAt(keywordData.generatedAt)} 조회 · 총 {keywordData.count}개
          </p>
        ) : null}
      </header>

      <main className="layout">
        <section className="panel keyword-panel" aria-labelledby="keyword-heading">
          <div className="panel-header">
            <h2 id="keyword-heading" className="panel-title">
              <Flame size={20} aria-hidden="true" className="panel-title-icon" />
              인기 키워드
            </h2>
            {keywordData ? <span className="count-badge">{keywordData.count}개</span> : null}
          </div>

          {keywordState === 'idle' ? (
            <div className="empty-state">
              <MousePointerClick size={32} aria-hidden="true" className="empty-state-icon" />
              <p className="empty-state-title">아직 조회하지 않았어요</p>
              <p className="empty-state-text">
                위 버튼을 누르면 카테고리별 인기 키워드 200개가 여기에 나타나요.
              </p>
            </div>
          ) : null}

          {keywordState === 'loading' ? (
            <div role="status" aria-label="키워드를 불러오고 있어요">
              <KeywordSkeleton />
            </div>
          ) : null}

          {keywordState === 'error' ? (
            <div className="error-state" role="alert">
              <CircleAlert size={32} aria-hidden="true" className="error-state-icon" />
              <p className="empty-state-title">키워드를 불러오지 못했어요</p>
              <p className="error-message">{keywordError}</p>
              {keywordHint ? <p className="error-hint">{keywordHint}</p> : null}
              <button
                type="button"
                className="secondary-button"
                onClick={() => void loadKeywords()}
              >
                다시 시도하기
              </button>
            </div>
          ) : null}

          {keywordState === 'success' && keywordData ? (
            <>
              {keywordError ? (
                <div className="inline-error" role="alert">
                  <CircleAlert size={16} aria-hidden="true" />
                  <span>{keywordError}</span>
                </div>
              ) : null}
              <p className="keyword-note">{keywordData.comparisonNote}</p>

              <div className="keyword-filters">
                <label className="filter-label" htmlFor="keyword-filter">
                  키워드 찾기
                </label>
                <input
                  id="keyword-filter"
                  className="text-input"
                  type="search"
                  value={filterText}
                  onChange={(event) => setFilterText(event.target.value)}
                  placeholder="예: 텀블러, 캠핑"
                />
                <div className="category-chips" role="group" aria-label="카테고리 선택">
                  <button
                    type="button"
                    className={`chip${activeCategoryId === 'all' ? ' chip-active' : ''}`}
                    aria-pressed={activeCategoryId === 'all'}
                    onClick={() => setActiveCategoryId('all')}
                  >
                    전체
                  </button>
                  {keywordData.categories.map((group) => (
                    <button
                      key={group.id}
                      type="button"
                      className={`chip${activeCategoryId === group.id ? ' chip-active' : ''}`}
                      aria-pressed={activeCategoryId === group.id}
                      onClick={() => setActiveCategoryId(group.id)}
                    >
                      {group.name}
                    </button>
                  ))}
                </div>
              </div>

              <p className="keyword-result-count" role="status">
                {visibleCount}개를 보여주고 있어요
              </p>

              {visibleGroups.length === 0 ? (
                <div className="empty-state empty-state-compact">
                  <Search size={28} aria-hidden="true" className="empty-state-icon" />
                  <p className="empty-state-title">조건에 맞는 키워드가 없어요</p>
                  <p className="empty-state-text">검색어나 카테고리를 바꿔서 다시 찾아보세요.</p>
                </div>
              ) : (
                <div className="keyword-groups">
                  {visibleGroups.map((group) => (
                    <div className="keyword-group" key={group.id}>
                      <h3 className="keyword-group-title">{group.name}</h3>
                      <ul className="keyword-list">
                        {group.items.map((item) => {
                          const rank = rankById.get(item.id) ?? null;
                          const maxScore = maxScoreByCategory.get(group.id) ?? 0;
                          const barWidth =
                            item.score !== null && maxScore > 0
                              ? Math.max(4, Math.round((item.score / maxScore) * 100))
                              : 0;
                          const isSelected = selectedKeywordId === item.id;
                          return (
                            <li key={item.id}>
                              <button
                                type="button"
                                className={`keyword-row${isSelected ? ' keyword-row-selected' : ''}`}
                                aria-pressed={isSelected}
                                aria-label={`${item.term} 상품 보기`}
                                onClick={() => handleSelectKeyword(item)}
                              >
                                <span className="keyword-rank">{rank}</span>
                                <span className="keyword-term">{item.term}</span>
                                <span className="keyword-score">
                                  <span className="score-track" aria-hidden="true">
                                    <span
                                      className="score-fill"
                                      style={{ width: `${barWidth}%` }}
                                    />
                                  </span>
                                  <span className="score-value">
                                    {item.score !== null ? Math.round(item.score) : '—'}
                                  </span>
                                </span>
                              </button>
                            </li>
                          );
                        })}
                      </ul>
                    </div>
                  ))}
                </div>
              )}
            </>
          ) : null}
        </section>

        <section className="panel product-panel" aria-labelledby="product-heading">
          <div className="panel-header">
            <h2 id="product-heading" className="panel-title">
              <ShoppingBag size={20} aria-hidden="true" className="panel-title-icon" />
              {selectedTerm ? `‘${selectedTerm}’ 연관 상품` : '연관 상품'}
            </h2>
            {productState === 'success' ? (
              <span className="count-badge">{products.length}개</span>
            ) : null}
          </div>

          <form className="product-search" onSubmit={handleManualSearch}>
            <label className="filter-label" htmlFor="manual-product-search">
              직접 검색하기
            </label>
            <div className="product-search-row">
              <input
                id="manual-product-search"
                className="text-input"
                type="search"
                value={manualTerm}
                onChange={(event) => setManualTerm(event.target.value)}
                placeholder="상품 검색어를 입력해 주세요"
                maxLength={100}
              />
              <button
                type="submit"
                className="secondary-button product-search-button"
                disabled={manualTerm.trim().length === 0 || productState === 'loading'}
              >
                {productState === 'loading' ? (
                  <LoaderCircle className="spin" size={18} aria-hidden="true" />
                ) : (
                  <Search size={18} aria-hidden="true" />
                )}
                상품 찾기
              </button>
            </div>
          </form>

          {productState === 'idle' ? (
            <div className="empty-state">
              <PackageSearch size={32} aria-hidden="true" className="empty-state-icon" />
              <p className="empty-state-title">키워드를 선택해 주세요</p>
              <p className="empty-state-text">
                왼쪽 목록에서 키워드를 누르면 쿠팡 상품이 여기에 나타나요.
              </p>
            </div>
          ) : null}

          {productState === 'loading' ? (
            <div role="status" aria-label="상품을 불러오고 있어요">
              <p className="product-loading-text">쿠팡 상품을 찾고 있어요.</p>
              <ProductSkeleton />
            </div>
          ) : null}

          {productState === 'error' ? (
            <div className="error-state" role="alert">
              <CircleAlert size={32} aria-hidden="true" className="error-state-icon" />
              <p className="empty-state-title">상품을 불러오지 못했어요</p>
              <p className="error-message">{productError}</p>
              {productHint ? <p className="error-hint">{productHint}</p> : null}
              {selectedTerm ? (
                <button
                  type="button"
                  className="secondary-button"
                  onClick={() => void loadProducts(selectedTerm, selectedKeywordId)}
                >
                  다시 시도하기
                </button>
              ) : null}
            </div>
          ) : null}

          {productState === 'success' && products.length === 0 ? (
            <div className="empty-state">
              <PackageSearch size={32} aria-hidden="true" className="empty-state-icon" />
              <p className="empty-state-title">찾은 상품이 없어요</p>
              <p className="empty-state-text">
                다른 키워드로 바꿔서 다시 찾아보세요.
              </p>
            </div>
          ) : null}

          {productState === 'success' && products.length > 0 ? (
            <ul className="product-list">
              {products.map((product) => (
                <ProductRow key={product.id} product={product} />
              ))}
            </ul>
          ) : null}
        </section>
      </main>

      <footer className="page-footer">
        <p>
          가격은 조회 시점 기준이에요. 쿠팡 파트너스 활동의 일환으로, 링크를 통해 구매하면 일정
          수수료를 받을 수 있어요.
        </p>
      </footer>
    </div>
  );
}
