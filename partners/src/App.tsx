import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  CircleAlert,
  ExternalLink,
  Flame,
  Folder,
  FolderOpen,
  LoaderCircle,
  LogIn,
  LogOut,
  MousePointerClick,
  PackageSearch,
  RefreshCw,
  Rocket,
  Search,
  ShieldCheck,
  ShoppingBag,
  TrendingUp,
  Truck,
} from 'lucide-react';
import {
  UnauthorizedError,
  fetchAuthStatus,
  fetchKeywords,
  fetchNaverProducts,
  fetchProducts,
} from './api';
import type {
  CoupangProduct,
  DisplayProduct,
  KeywordCategoryGroup,
  KeywordItem,
  KeywordsResponse,
  NaverProduct,
} from './api';
import {
  AUTH_SERVICE_URL,
  authServiceOrigin,
  buildAuthPopupUrl,
  buildAuthRedirectUrl,
  clearStoredAuthToken,
  consumeOAuthCallback,
  exchangeOAuthCode,
  isTrustedAuthMessage,
  readStoredAuthSession,
  writeStoredAuthToken,
  type AuthSession,
} from './auth';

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

function ProductRow({
  product,
  isLowest,
}: {
  product: DisplayProduct;
  isLowest: boolean;
}) {
  const coupangProduct = product.source === 'naver' ? null : product;
  return (
    <li className="product-row">
      <img className="product-image" src={product.imageUrl} alt="" loading="lazy" />
      <div className="product-info">
        <p className="product-name">{product.name}</p>
        <div className="product-badges">
          {isLowest ? <span className="badge badge-lowest">최저가</span> : null}
          {coupangProduct?.isRocket ? (
            <span className="badge badge-rocket">
              <Rocket size={12} aria-hidden="true" />
              로켓배송
            </span>
          ) : null}
          {coupangProduct?.isFreeShipping ? (
            <span className="badge badge-free">
              <Truck size={12} aria-hidden="true" />
              무료배송
            </span>
          ) : null}
          {product.source === 'naver' ? (
            <span className="badge badge-mall">{product.mallName}</span>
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
        {product.source === 'naver' ? '네이버에서 보기' : '쿠팡에서 보기'}
        <ExternalLink size={14} aria-hidden="true" />
      </a>
    </li>
  );
}

function ProductSection({
  title,
  state,
  items,
  error,
  onRetry,
  lowestKey,
}: {
  title: string;
  state: ProductState;
  items: DisplayProduct[];
  error: string | null;
  onRetry: () => void;
  lowestKey: string | null;
}) {
  const hint = error ? credentialHint(error) : null;
  return (
    <div className="product-source">
      <h3 className="product-source-title">
        {title}
        {state === 'success' ? <span className="count-badge">{items.length}개</span> : null}
      </h3>
      {state === 'loading' ? (
        <div role="status" aria-label={`${title} 상품을 불러오고 있어요`}>
          <ProductSkeleton />
        </div>
      ) : null}
      {state === 'error' ? (
        <div className="error-state product-source-state" role="alert">
          <CircleAlert size={28} aria-hidden="true" className="error-state-icon" />
          <p className="empty-state-title">상품을 불러오지 못했어요</p>
          <p className="error-message">{error}</p>
          {hint ? <p className="error-hint">{hint}</p> : null}
          <button type="button" className="secondary-button" onClick={onRetry}>
            다시 시도하기
          </button>
        </div>
      ) : null}
      {state === 'success' && items.length === 0 ? (
        <div className="empty-state empty-state-compact">
          <PackageSearch size={28} aria-hidden="true" className="empty-state-icon" />
          <p className="empty-state-title">찾은 상품이 없어요</p>
          <p className="empty-state-text">다른 키워드로 바꿔서 다시 찾아보세요.</p>
        </div>
      ) : null}
      {state === 'success' && items.length > 0 ? (
        <ul className="product-list">
          {items.map((product) => {
            const key = `${product.source ?? 'coupang'}:${product.id}`;
            return <ProductRow key={key} product={product} isLowest={key === lowestKey} />;
          })}
        </ul>
      ) : null}
    </div>
  );
}

export default function App() {
  const [keywordState, setKeywordState] = useState<LoadState>('idle');
  const [keywordData, setKeywordData] = useState<KeywordsResponse | null>(null);
  const [keywordError, setKeywordError] = useState<string | null>(null);

  const [filterText, setFilterText] = useState('');
  const [activeParentId, setActiveParentId] = useState('all');
  const [collapsedParents, setCollapsedParents] = useState<ReadonlySet<string>>(new Set());
  const [collapsedLeaves, setCollapsedLeaves] = useState<ReadonlySet<string>>(new Set());

  const [selectedTerm, setSelectedTerm] = useState<string | null>(null);
  const [selectedKeywordId, setSelectedKeywordId] = useState<string | null>(null);
  const [productState, setProductState] = useState<ProductState>('idle');
  const [products, setProducts] = useState<CoupangProduct[]>([]);
  const [productError, setProductError] = useState<string | null>(null);
  const [naverProductState, setNaverProductState] = useState<ProductState>('idle');
  const [naverProducts, setNaverProducts] = useState<NaverProduct[]>([]);
  const [naverProductError, setNaverProductError] = useState<string | null>(null);
  const [manualTerm, setManualTerm] = useState('');

  const [authSession, setAuthSession] = useState<AuthSession | null>(() => readStoredAuthSession());
  const [authRequired, setAuthRequired] = useState(false);
  const [authPending, setAuthPending] = useState(false);
  const [authNotice, setAuthNotice] = useState<string | null>(null);

  const keywordAbortRef = useRef<AbortController | null>(null);
  const productAbortRef = useRef<AbortController | null>(null);
  const naverProductAbortRef = useRef<AbortController | null>(null);
  const popupRef = useRef<Window | null>(null);
  const popupPollRef = useRef<number | null>(null);

  useEffect(() => {
    const authStatusController = new AbortController();
    void fetchAuthStatus(authStatusController.signal).then((status) => {
      if (status.authRequired) {
        setAuthRequired(true);
        if (!status.authenticated) {
          clearStoredAuthToken();
          setAuthSession(null);
        }
      }
    });

    const callback = consumeOAuthCallback();
    if (callback.kind === 'error') {
      setAuthNotice(callback.message);
    } else if (callback.kind === 'code') {
      setAuthPending(true);
      void exchangeOAuthCode(callback.code, callback.redirectUri)
        .then((token) => {
          const next = writeStoredAuthToken(token);
          if (!next) {
            setAuthNotice('로그인 토큰이 만료됐거나 올바르지 않아요. 다시 로그인해 주세요.');
            return;
          }
          setAuthSession(next);
          setAuthNotice(null);
        })
        .catch((error) => {
          setAuthNotice(
            error instanceof Error ? error.message : '로그인에 실패했어요. 다시 시도해 주세요.'
          );
        })
        .finally(() => {
          setAuthPending(false);
        });
    }

    const onMessage = (event: MessageEvent) => {
      if (!isTrustedAuthMessage(event, authServiceOrigin())) return;
      if (popupPollRef.current !== null) {
        window.clearInterval(popupPollRef.current);
        popupPollRef.current = null;
      }
      if (popupRef.current && !popupRef.current.closed) {
        try {
          popupRef.current.close();
        } catch {
          // 무시해요
        }
      }
      popupRef.current = null;
      setAuthPending(false);
      const next = writeStoredAuthToken(event.data.token);
      if (!next) {
        setAuthNotice('로그인 토큰이 만료됐거나 올바르지 않아요. 다시 로그인해 주세요.');
        return;
      }
      setAuthSession(next);
      setAuthNotice(null);
    };
    window.addEventListener('message', onMessage);

    return () => {
      authStatusController.abort();
      window.removeEventListener('message', onMessage);
      if (popupPollRef.current !== null) {
        window.clearInterval(popupPollRef.current);
        popupPollRef.current = null;
      }
      keywordAbortRef.current?.abort();
      productAbortRef.current?.abort();
      naverProductAbortRef.current?.abort();
    };
  }, []);

  const handleAuthLogin = () => {
    setAuthNotice(null);
    if (popupPollRef.current !== null) {
      window.clearInterval(popupPollRef.current);
      popupPollRef.current = null;
    }
    const popup = window.open(
      buildAuthPopupUrl(),
      'seedtick-auth',
      'popup=1,width=480,height=680'
    );
    if (!popup) {
      window.location.assign(buildAuthRedirectUrl());
      return;
    }
    popupRef.current = popup;
    setAuthPending(true);
    try {
      popup.focus();
    } catch {
      // 무시해요
    }
    popupPollRef.current = window.setInterval(() => {
      if (!popup.closed) return;
      if (popupPollRef.current !== null) {
        window.clearInterval(popupPollRef.current);
        popupPollRef.current = null;
      }
      popupRef.current = null;
      setAuthPending(false);
    }, 500);
  };

  const handleAuthLogout = () => {
    clearStoredAuthToken();
    setAuthSession(null);
    setAuthNotice(null);
    fetch(`${AUTH_SERVICE_URL}/auth/logout`, { method: 'POST', credentials: 'include' }).catch(
      () => {
        // 원격 세션 정리에 실패해도 로컬 토큰은 이미 삭제했어요
      }
    );
  };

  const handleUnauthorized = () => {
    setAuthRequired(true);
    clearStoredAuthToken();
    setAuthSession(null);
  };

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
      if (error instanceof UnauthorizedError) handleUnauthorized();
      setKeywordState('error');
      setKeywordError(error instanceof Error ? error.message : '데이터를 불러오지 못했어요.');
    }
  };

  const loadCoupangProducts = async (term: string) => {
    productAbortRef.current?.abort();
    const controller = new AbortController();
    productAbortRef.current = controller;
    setProductState('loading');
    setProductError(null);
    setProducts([]);

    try {
      const data = await fetchProducts(term, controller.signal);
      setProducts(data.products);
      setProductState('success');
    } catch (error) {
      if (isAbortError(error)) return;
      if (error instanceof UnauthorizedError) handleUnauthorized();
      setProductState('error');
      setProductError(error instanceof Error ? error.message : '상품을 불러오지 못했어요.');
    }
  };

  const loadNaverProducts = async (term: string) => {
    naverProductAbortRef.current?.abort();
    const controller = new AbortController();
    naverProductAbortRef.current = controller;
    setNaverProductState('loading');
    setNaverProductError(null);
    setNaverProducts([]);

    try {
      const data = await fetchNaverProducts(term, controller.signal);
      setNaverProducts(data.products);
      setNaverProductState('success');
    } catch (error) {
      if (isAbortError(error)) return;
      if (error instanceof UnauthorizedError) handleUnauthorized();
      setNaverProductState('error');
      setNaverProductError(error instanceof Error ? error.message : '상품을 불러오지 못했어요.');
    }
  };

  const loadProducts = (term: string, keywordId: string | null) => {
    setSelectedTerm(term);
    setSelectedKeywordId(keywordId);
    void loadCoupangProducts(term);
    void loadNaverProducts(term);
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
      .filter(
        (group) =>
          activeParentId === 'all' || (group.parentId ?? group.id) === activeParentId
      )
      .map((group) => ({
        ...group,
        items: group.items.filter(
          (item) => query.length === 0 || item.term.toLowerCase().includes(query)
        ),
      }))
      .filter((group) => group.items.length > 0);
  }, [keywordData, filterText, activeParentId]);

  const parents = useMemo(() => {
    if (!keywordData) return [];
    const seen = new Map<string, string>();
    for (const group of keywordData.categories) {
      const parentId = group.parentId ?? group.id;
      if (!seen.has(parentId)) seen.set(parentId, group.parentName ?? group.name);
    }
    return [...seen.entries()].map(([id, name]) => ({ id, name }));
  }, [keywordData]);

  const visibleTree = useMemo(() => {
    const tree: Array<{
      id: string;
      name: string;
      leaves: KeywordCategoryGroup[];
      count: number;
    }> = [];
    const byParent = new Map<string, (typeof tree)[number]>();
    for (const group of visibleGroups) {
      const parentId = group.parentId ?? group.id;
      let entry = byParent.get(parentId);
      if (!entry) {
        entry = { id: parentId, name: group.parentName ?? group.name, leaves: [], count: 0 };
        byParent.set(parentId, entry);
        tree.push(entry);
      }
      entry.leaves.push(group);
      entry.count += group.items.length;
    }
    return tree;
  }, [visibleGroups]);

  const isSearching = filterText.trim().length > 0;

  const toggleCollapsed = (
    setter: React.Dispatch<React.SetStateAction<ReadonlySet<string>>>,
    key: string
  ) => {
    setter((previous) => {
      const next = new Set(previous);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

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

  let lowestKey: string | null = null;
  let lowestPrice = Number.POSITIVE_INFINITY;
  const considerForLowest = (product: DisplayProduct) => {
    if (product.price < lowestPrice) {
      lowestPrice = product.price;
      lowestKey = `${product.source ?? 'coupang'}:${product.id}`;
    }
  };
  if (productState === 'success') products.forEach(considerForLowest);
  if (naverProductState === 'success') naverProducts.forEach(considerForLowest);
  const totalProductCount =
    (productState === 'success' ? products.length : 0) +
    (naverProductState === 'success' ? naverProducts.length : 0);
  const anyProductLoading = productState === 'loading' || naverProductState === 'loading';

  const handleSelectKeyword = (item: KeywordItem) => {
    setManualTerm(item.term);
    void loadProducts(item.term, item.id);
  };

  return (
    <div className="page">
      <header className="top">
        <h1 className="top-title">
          <TrendingUp size={16} aria-hidden="true" className="top-title-icon" />
          파트너스 키워드 인사이트
        </h1>
        <span className="top-subtitle">네이버 쇼핑인사이트 × 쿠팡 파트너스</span>
        <span className="top-spacer" />
        {keywordState === 'loading' ? (
          <span className="top-meta" role="status">
            카테고리별로 키워드를 비교하고 있어요
          </span>
        ) : null}
        {keywordData && keywordState !== 'loading' ? (
          <span className="top-meta">
            {keywordData.source} · {keywordData.startDate} ~ {keywordData.endDate} ·{' '}
            {formatGeneratedAt(keywordData.generatedAt)} 조회 · 총 {keywordData.count}개
            {keywordData.cached ? ' · 오늘 캐시' : ''}
          </span>
        ) : null}
        <nav className="top-links" aria-label="바로가기">
          <a
            className="btn oghost top-link"
            href="https://partners.coupang.com/"
            target="_blank"
            rel="noopener noreferrer"
          >
            쿠팡 파트너스
            <ExternalLink size={13} aria-hidden="true" />
          </a>
          <a
            className="btn oghost top-link"
            href="https://brandconnect.naver.com/about/creator"
            target="_blank"
            rel="noopener noreferrer"
          >
            쇼핑커넥트
            <ExternalLink size={13} aria-hidden="true" />
          </a>
        </nav>
        {authSession ? (
          <div className="top-auth">
            <span className="auth-pill">
              <ShieldCheck size={13} aria-hidden="true" />
              {authSession.payload.sub}
            </span>
            <button
              type="button"
              className="btn oghost top-link"
              onClick={handleAuthLogout}
            >
              <LogOut size={13} aria-hidden="true" />
              로그아웃
            </button>
          </div>
        ) : (
          <button
            type="button"
            className={authRequired ? 'btn blue top-link' : 'btn oghost top-link'}
            onClick={handleAuthLogin}
            disabled={authPending}
          >
            <LogIn size={13} aria-hidden="true" />
            {authPending ? '로그인 중...' : authRequired ? 'Seedtick Auth로 로그인' : 'Auth 로그인'}
          </button>
        )}
        <button
          type="button"
          className="btn blue top-cta"
          onClick={() => void loadKeywords()}
          disabled={keywordState === 'loading'}
        >
          {keywordState === 'loading' ? (
            <>
              <LoaderCircle className="spin" size={16} aria-hidden="true" />
              키워드를 조회하고 있어요
            </>
          ) : keywordState === 'success' ? (
            <>
              <RefreshCw size={16} aria-hidden="true" />
              다시 조회하기
            </>
          ) : (
            <>
              <Search size={16} aria-hidden="true" />
              인기 키워드 조회하기
            </>
          )}
        </button>
      </header>

      <main className="layout">
        <aside className="keyword-panel" aria-labelledby="keyword-heading">
          <div className="panel-header">
            <h2 id="keyword-heading" className="panel-title">
              <Flame size={20} aria-hidden="true" className="panel-title-icon" />
              인기 키워드
            </h2>
            {keywordData ? <span className="count-badge">{keywordData.count}개</span> : null}
          </div>

          {authNotice ? (
            <div className="inline-error" role="alert">
              <CircleAlert size={16} aria-hidden="true" />
              <span>{authNotice}</span>
            </div>
          ) : null}

          {keywordState === 'idle' ? (
            <div className="empty-state">
              <MousePointerClick size={32} aria-hidden="true" className="empty-state-icon" />
              <p className="empty-state-title">
                {authRequired && !authSession
                  ? 'Seedtick Auth로 로그인해 주세요'
                  : '아직 조회하지 않았어요'}
              </p>
              <p className="empty-state-text">
                {authRequired && !authSession
                  ? '한 번 로그인하면 인기 키워드와 연관 상품을 바로 조회할 수 있어요.'
                  : '위 버튼을 누르면 카테고리별 인기 키워드가 여기에 나타나요.'}
              </p>
              {authRequired && !authSession ? (
                <button
                  type="button"
                  className="btn blue"
                  onClick={handleAuthLogin}
                  disabled={authPending}
                >
                  <LogIn size={15} aria-hidden="true" />
                  {authPending ? '로그인 창을 여는 중...' : 'Seedtick Auth로 로그인'}
                </button>
              ) : null}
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
              <div className="error-actions">
                {authRequired && !authSession ? (
                  <button
                    type="button"
                    className="btn blue"
                    onClick={handleAuthLogin}
                    disabled={authPending}
                  >
                    <LogIn size={15} aria-hidden="true" />
                    Seedtick Auth로 로그인
                  </button>
                ) : null}
                <button
                  type="button"
                  className="secondary-button"
                  onClick={() => void loadKeywords()}
                >
                  다시 시도하기
                </button>
              </div>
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
                    className={`chip${activeParentId === 'all' ? ' chip-active' : ''}`}
                    aria-pressed={activeParentId === 'all'}
                    onClick={() => setActiveParentId('all')}
                  >
                    전체
                  </button>
                  {parents.map((parent) => (
                    <button
                      key={parent.id}
                      type="button"
                      className={`chip${activeParentId === parent.id ? ' chip-active' : ''}`}
                      aria-pressed={activeParentId === parent.id}
                      onClick={() => setActiveParentId(parent.id)}
                    >
                      {parent.name}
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
                <div className="keyword-tree">
                  {visibleTree.map((parent) => {
                    const parentCollapsed = !isSearching && collapsedParents.has(parent.id);
                    return (
                      <div className="tree-parent" key={parent.id}>
                        <button
                          type="button"
                          className="folder-row"
                          aria-expanded={!parentCollapsed}
                          aria-label={`${parent.name} 폴더 ${parentCollapsed ? '펼치기' : '접기'}`}
                          onClick={() => toggleCollapsed(setCollapsedParents, parent.id)}
                        >
                          {parentCollapsed ? (
                            <ChevronRight size={14} aria-hidden="true" className="folder-chevron" />
                          ) : (
                            <ChevronDown size={14} aria-hidden="true" className="folder-chevron" />
                          )}
                          {parentCollapsed ? (
                            <Folder size={15} aria-hidden="true" className="folder-icon" />
                          ) : (
                            <FolderOpen size={15} aria-hidden="true" className="folder-icon folder-icon-open" />
                          )}
                          <span className="folder-name">{parent.name}</span>
                          <span className="folder-count">{parent.count}개</span>
                        </button>
                        {!parentCollapsed ? (
                          <div className="tree-children">
                            {parent.leaves.map((group) => {
                              const leafCollapsed =
                                !isSearching && collapsedLeaves.has(group.id);
                              return (
                                <div className="tree-leaf" key={group.id}>
                                  <button
                                    type="button"
                                    className="subfolder-row"
                                    aria-expanded={!leafCollapsed}
                                    aria-label={`${group.name} 세부 폴더 ${leafCollapsed ? '펼치기' : '접기'}`}
                                    onClick={() => toggleCollapsed(setCollapsedLeaves, group.id)}
                                  >
                                    {leafCollapsed ? (
                                      <ChevronRight size={13} aria-hidden="true" className="folder-chevron" />
                                    ) : (
                                      <ChevronDown size={13} aria-hidden="true" className="folder-chevron" />
                                    )}
                                    <span className="folder-name">{group.name}</span>
                                    <span className="folder-count">{group.items.length}개</span>
                                  </button>
                                  {!leafCollapsed ? (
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
                                  ) : null}
                                </div>
                              );
                            })}
                          </div>
                        ) : null}
                      </div>
                    );
                  })}
                </div>
              )}
            </>
          ) : null}
        </aside>

        <section className="product-panel" aria-labelledby="product-heading">
          <div className="panel-header">
            <h2 id="product-heading" className="panel-title">
              <ShoppingBag size={20} aria-hidden="true" className="panel-title-icon" />
              {selectedTerm ? `‘${selectedTerm}’ 연관 상품` : '연관 상품'}
            </h2>
            {totalProductCount > 0 ? (
              <span className="count-badge">{totalProductCount}개</span>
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
                disabled={manualTerm.trim().length === 0 || anyProductLoading}
              >
                {anyProductLoading ? (
                  <LoaderCircle className="spin" size={18} aria-hidden="true" />
                ) : (
                  <Search size={18} aria-hidden="true" />
                )}
                상품 찾기
              </button>
            </div>
          </form>

          {selectedTerm === null ? (
            <div className="empty-state">
              <PackageSearch size={32} aria-hidden="true" className="empty-state-icon" />
              <p className="empty-state-title">키워드를 선택해 주세요</p>
              <p className="empty-state-text">
                왼쪽 목록에서 키워드를 누르면 쿠팡과 네이버 상품이 여기에 나란히 나타나요.
              </p>
            </div>
          ) : (
            <>
              <ProductSection
                title="쿠팡 상품"
                state={productState}
                items={products}
                error={productError}
                onRetry={() => void loadCoupangProducts(selectedTerm)}
                lowestKey={lowestKey}
              />
              <ProductSection
                title="네이버 상품"
                state={naverProductState}
                items={naverProducts}
                error={naverProductError}
                onRetry={() => void loadNaverProducts(selectedTerm)}
                lowestKey={lowestKey}
              />
            </>
          )}
        </section>
      </main>

      <footer className="page-footer">
        <p>
          가격은 조회 시점 기준이에요. 쿠팡 파트너스 활동의 일환으로, 쿠팡 링크를 통해 구매하면
          일정 수수료를 받을 수 있어요.
        </p>
      </footer>
    </div>
  );
}
