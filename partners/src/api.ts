import { readStoredAuthSession } from './auth';

export type KeywordItem = {
  id: string;
  term: string;
  categoryId: string;
  categoryName: string;
  parentId?: string;
  parentName?: string;
  score: number | null;
};

export type KeywordCategoryGroup = {
  id: string;
  name: string;
  parentId?: string;
  parentName?: string;
  items: KeywordItem[];
};

export type KeywordsResponse = {
  cacheVersion?: number;
  count: number;
  source: string;
  generatedAt: string;
  startDate: string;
  endDate: string;
  comparisonNote: string;
  categories: KeywordCategoryGroup[];
  cached?: boolean;
};

export type CoupangProduct = {
  id: string;
  name: string;
  price: number;
  imageUrl: string;
  productUrl: string;
  isRocket: boolean;
  isFreeShipping: boolean;
  source?: 'coupang';
};

export type NaverProduct = {
  id: string;
  name: string;
  price: number;
  imageUrl: string;
  productUrl: string;
  source: 'naver';
  mallName: string;
};

export type DisplayProduct = CoupangProduct | NaverProduct;

export type ProductsResponse = {
  keyword: string;
  count: number;
  products: CoupangProduct[];
};

export type NaverProductsResponse = {
  keyword: string;
  count: number;
  products: NaverProduct[];
};

export type AuthStatusResponse = {
  authRequired: boolean;
  authenticated: boolean;
  sub?: string;
};

export class UnauthorizedError extends Error {
  readonly status = 401;

  constructor(message = 'Seedtick Auth로 로그인해 주세요.') {
    super(message);
    this.name = 'UnauthorizedError';
  }
}

async function parseJson(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return null;
  }
}

function readErrorMessage(payload: unknown, status: number): string {
  if (
    typeof payload === 'object' &&
    payload !== null &&
    'error' in payload &&
    typeof payload.error === 'string' &&
    payload.error.length > 0
  ) {
    return payload.error;
  }
  return `요청에 실패했어요 (HTTP ${status}). 잠시 뒤에 다시 시도해 주세요.`;
}

function buildFetchInit(signal?: AbortSignal): RequestInit {
  const session = readStoredAuthSession();
  if (!session) {
    return signal ? { signal } : {};
  }
  return {
    ...(signal ? { signal } : {}),
    headers: {
      Authorization: `Bearer ${session.token}`,
    },
  };
}

export async function fetchAuthStatus(signal?: AbortSignal): Promise<AuthStatusResponse> {
  try {
    const response = await fetch('/api/auth/status', buildFetchInit(signal));
    if (!response.ok) {
      return { authRequired: false, authenticated: true };
    }
    const payload = (await parseJson(response)) as Partial<AuthStatusResponse> | null;
    if (!payload || typeof payload !== 'object') {
      return { authRequired: false, authenticated: true };
    }
    return {
      authRequired: payload.authRequired === true,
      authenticated: payload.authenticated !== false,
      ...(typeof payload.sub === 'string' ? { sub: payload.sub } : {}),
    };
  } catch {
    return { authRequired: false, authenticated: true };
  }
}

export async function fetchKeywords(signal?: AbortSignal): Promise<KeywordsResponse> {
  const response = await fetch('/api/keywords', buildFetchInit(signal));
  const payload = await parseJson(response);
  if (response.status === 401) throw new UnauthorizedError(readErrorMessage(payload, 401));
  if (!response.ok) throw new Error(readErrorMessage(payload, response.status));
  return payload as KeywordsResponse;
}

export async function fetchProducts(
  term: string,
  signal?: AbortSignal
): Promise<ProductsResponse> {
  const response = await fetch(
    `/api/products?keyword=${encodeURIComponent(term)}`,
    buildFetchInit(signal)
  );
  const payload = await parseJson(response);
  if (response.status === 401) throw new UnauthorizedError(readErrorMessage(payload, 401));
  if (!response.ok) throw new Error(readErrorMessage(payload, response.status));
  return payload as ProductsResponse;
}

export async function fetchNaverProducts(
  term: string,
  signal?: AbortSignal
): Promise<NaverProductsResponse> {
  const response = await fetch(
    `/api/naver-products?keyword=${encodeURIComponent(term)}`,
    buildFetchInit(signal)
  );
  const payload = await parseJson(response);
  if (response.status === 401) throw new UnauthorizedError(readErrorMessage(payload, 401));
  if (!response.ok) throw new Error(readErrorMessage(payload, response.status));
  return payload as NaverProductsResponse;
}
