import { createHmac } from 'node:crypto';
import { KEYWORD_CATEGORIES, KEYWORD_COUNT } from '../data/keywords';
import type { KeywordCategory, KeywordCandidate } from '../data/keywords';
import { extractBearerToken, verifySeedtickAuthToken } from './authToken';

type Environment = Record<string, string | undefined>;
type ProviderFetch = typeof globalThis.fetch;

type NaverTrendPoint = {
  period: string;
  ratio: number;
};

type NaverTrendResult = {
  title: string;
  data: NaverTrendPoint[];
};

type TrendKeyword = KeywordCandidate & {
  categoryId: string;
  categoryName: string;
  parentId: string;
  parentName: string;
  score: number | null;
};

type CoupangProduct = {
  id: string;
  name: string;
  price: number;
  imageUrl: string;
  productUrl: string;
  isRocket: boolean;
  isFreeShipping: boolean;
  source: 'coupang';
};

type NaverProduct = {
  id: string;
  name: string;
  price: number;
  imageUrl: string;
  productUrl: string;
  source: 'naver';
  mallName: string;
};

class ProviderError extends Error {
  constructor(
    readonly provider: '네이버' | '쿠팡',
    readonly status: number
  ) {
    super(`${provider} API returned HTTP ${status}`);
  }
}

function jsonResponse(body: unknown, status = 200): Response {
  return Response.json(body, {
    status,
    headers: { 'cache-control': 'no-store' },
  });
}

function dateString(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function getTrendWindow(now: Date) {
  const end = new Date(now);
  end.setUTCDate(end.getUTCDate() - 1);
  const start = new Date(end);
  start.setUTCDate(start.getUTCDate() - 29);

  return { startDate: dateString(start), endDate: dateString(end) };
}

function getRelativeScore(
  points: NaverTrendPoint[] | undefined,
  anchorPoints: NaverTrendPoint[] | undefined
): number | null {
  if (!points?.length || !anchorPoints?.length) return null;

  const anchorByDate = new Map(anchorPoints.map((point) => [point.period, point.ratio]));
  let total = 0;
  let comparableDays = 0;

  for (const point of points) {
    const anchorRatio = anchorByDate.get(point.period);
    if (anchorRatio === undefined || anchorRatio <= 0) continue;

    total += (point.ratio / anchorRatio) * 100;
    comparableDays += 1;
  }

  return comparableDays > 0 ? total / comparableDays : null;
}

function isRetriableNaverStatus(status: number): boolean {
  return status === 429 || status >= 500;
}

async function fetchNaverTrendWithRetry(
  init: RequestInit,
  fetcher: ProviderFetch,
  retryDelaysMs: number[],
  sleep: (ms: number) => Promise<void>
): Promise<Response> {
  let lastError: ProviderError | null = null;
  const url = 'https://openapi.naver.com/v1/datalab/shopping/category/keywords';

  for (let attempt = 0; attempt <= retryDelaysMs.length; attempt += 1) {
    try {
      const response = await fetcher(url, init);
      if (response.ok) return response;
      if (!isRetriableNaverStatus(response.status)) {
        throw new ProviderError('네이버', response.status);
      }
      lastError = new ProviderError('네이버', response.status);
    } catch (error) {
      if (error instanceof ProviderError && !isRetriableNaverStatus(error.status)) throw error;
      lastError = error instanceof ProviderError ? error : new ProviderError('네이버', 502);
    }

    if (attempt < retryDelaysMs.length) {
      await sleep(retryDelaysMs[attempt]);
    }
  }

  throw lastError ?? new ProviderError('네이버', 502);
}

async function fetchNaverCategory(
  category: KeywordCategory,
  dateRange: ReturnType<typeof getTrendWindow>,
  env: Environment,
  fetcher: ProviderFetch,
  retryDelaysMs: number[],
  sleep: (ms: number) => Promise<void>
): Promise<TrendKeyword[]> {
  const results: TrendKeyword[] = [];
  const batches: KeywordCandidate[][] = [];
  for (let index = 0; index < category.candidates.length; index += 4) {
    batches.push(category.candidates.slice(index, index + 4));
  }

  let firstBatchError: ProviderError | null = null;

  for (const batch of batches) {
    const anchorTitle = `기준 키워드: ${category.comparisonTerm}`;
    const keywordGroups = [
      { name: anchorTitle, param: [category.comparisonTerm] },
      ...batch.map(({ term }) => ({ name: term, param: [term] })),
    ];

    try {
      const response = await fetchNaverTrendWithRetry(
        {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'X-Naver-Client-Id': env.NAVER_CLIENT_ID ?? '',
            'X-Naver-Client-Secret': env.NAVER_CLIENT_SECRET ?? '',
          },
          body: JSON.stringify({
            ...dateRange,
            timeUnit: 'date',
            category: category.naverCategoryCode,
            keyword: keywordGroups,
          }),
        },
        fetcher,
        retryDelaysMs,
        sleep
      );

      const payload = (await response.json()) as { results?: NaverTrendResult[] };
      if (!Array.isArray(payload.results)) throw new ProviderError('네이버', 502);

      const resultByTitle = new Map(payload.results.map((result) => [result.title, result]));
      const anchorPoints = resultByTitle.get(anchorTitle)?.data;
      for (const candidate of batch) {
        results.push({
          ...candidate,
          categoryId: category.id,
          categoryName: category.name,
          parentId: category.parentId,
          parentName: category.parentName,
          score: getRelativeScore(resultByTitle.get(candidate.term)?.data, anchorPoints),
        });
      }
    } catch (error) {
      const providerError =
        error instanceof ProviderError ? error : new ProviderError('네이버', 502);
      firstBatchError ??= providerError;
    }
  }

  if (batches.length > 0 && results.length === 0 && firstBatchError) throw firstBatchError;
  return results;
}

async function mapWithConcurrency<T, R>(
  values: T[],
  concurrency: number,
  mapValue: (value: T) => Promise<R>
): Promise<R[]> {
  const results = new Array<R>(values.length);
  let nextIndex = 0;

  const workers = Array.from({ length: Math.min(concurrency, values.length) }, async () => {
    while (nextIndex < values.length) {
      const currentIndex = nextIndex;
      nextIndex += 1;
      results[currentIndex] = await mapValue(values[currentIndex]);
    }
  });

  await Promise.all(workers);
  return results;
}

function formatCoupangDate(now: Date): string {
  const twoDigits = (value: number) => String(value).padStart(2, '0');
  const year = String(now.getUTCFullYear()).slice(-2);
  return `${year}${twoDigits(now.getUTCMonth() + 1)}${twoDigits(now.getUTCDate())}T${twoDigits(now.getUTCHours())}${twoDigits(now.getUTCMinutes())}${twoDigits(now.getUTCSeconds())}Z`;
}

function getCoupangAuthorization(
  accessKey: string,
  secretKey: string,
  path: string,
  query: string,
  now: Date
): string {
  const signedDate = formatCoupangDate(now);
  const message = `${signedDate}GET${path}${query}`;
  const signature = createHmac('sha256', secretKey).update(message).digest('hex');
  return `CEA algorithm=HmacSHA256,access-key=${accessKey},signed-date=${signedDate},signature=${signature}`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function parseCoupangProducts(payload: unknown): CoupangProduct[] {
  if (!isRecord(payload) || !isRecord(payload.data) || !Array.isArray(payload.data.productData)) {
    throw new ProviderError('쿠팡', 502);
  }

  return payload.data.productData.flatMap((entry): CoupangProduct[] => {
    if (
      !isRecord(entry) ||
      typeof entry.productId !== 'number' ||
      typeof entry.productName !== 'string' ||
      typeof entry.productPrice !== 'number' ||
      typeof entry.productImage !== 'string' ||
      typeof entry.productUrl !== 'string'
    ) {
      return [];
    }

    const productUrl = new URL(entry.productUrl);
    const imageUrl = new URL(entry.productImage);
    if (productUrl.protocol !== 'https:' || imageUrl.protocol !== 'https:') return [];

    return [
      {
        id: String(entry.productId),
        name: entry.productName,
        price: entry.productPrice,
        imageUrl: imageUrl.toString(),
        productUrl: productUrl.toString(),
        isRocket: entry.isRocket === true,
        isFreeShipping: entry.isFreeShipping === true,
        source: 'coupang',
      },
    ];
  });
}

function stripNaverTitle(title: string): string {
  return title
    .replace(/<[^>]*>/g, '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .trim();
}

// 네이버 쇼핑커넥트 공식 링크 변환 API 문서가 확인되면 여기서 제휴 링크로 바꿔요.
// 지금은 쇼핑 검색 API가 돌려준 상품 URL을 그대로 써요 (수수료 트래킹 없음).
function toShoppingConnectLink(url: string): string {
  return url;
}

function parseNaverProducts(payload: unknown): NaverProduct[] {
  if (!isRecord(payload) || !Array.isArray(payload.items)) {
    throw new ProviderError('네이버', 502);
  }

  return payload.items.flatMap((entry): NaverProduct[] => {
    if (
      !isRecord(entry) ||
      (typeof entry.productId !== 'number' && typeof entry.productId !== 'string') ||
      typeof entry.title !== 'string' ||
      typeof entry.link !== 'string' ||
      typeof entry.image !== 'string' ||
      typeof entry.lprice !== 'number' ||
      entry.lprice <= 0
    ) {
      return [];
    }

    const name = stripNaverTitle(entry.title);
    if (name.length === 0) return [];

    const productUrl = new URL(entry.link);
    const imageUrl = new URL(entry.image);
    if (productUrl.protocol !== 'https:' || imageUrl.protocol !== 'https:') return [];

    return [
      {
        id: String(entry.productId),
        name,
        price: entry.lprice,
        imageUrl: imageUrl.toString(),
        productUrl: toShoppingConnectLink(productUrl.toString()),
        source: 'naver',
        mallName: typeof entry.mallName === 'string' && entry.mallName.length > 0 ? entry.mallName : '네이버쇼핑',
      },
    ];
  });
}

async function fetchNaverProducts(
  term: string,
  env: Environment,
  fetcher: ProviderFetch
): Promise<NaverProduct[]> {
  const query = new URLSearchParams({ query: term, display: '10', start: '1', sort: 'sim' });
  const response = await fetcher(`https://openapi.naver.com/v1/search/shop.json?${query}`, {
    headers: {
      'X-Naver-Client-Id': env.NAVER_CLIENT_ID ?? '',
      'X-Naver-Client-Secret': env.NAVER_CLIENT_SECRET ?? '',
    },
  });

  if (!response.ok) throw new ProviderError('네이버', response.status);
  return parseNaverProducts((await response.json()) as unknown);
}

type KeywordsResponseBody = {
  cacheVersion: number;
  count: number;
  source: string;
  generatedAt: string;
  startDate: string;
  endDate: string;
  comparisonNote: string;
  categories: Array<{
    id: string;
    name: string;
    parentId: string;
    parentName: string;
    items: TrendKeyword[];
  }>;
};

// 키워드 결과는 하루 한 번만 네이버에서 가져와 Supabase에 날짜별로 캐시해요.
// service_role 키는 서버에서만 쓰고, 지난 날짜 행은 저장할 때 지워 누적하지 않아요.
// 응답 형식이 바뀔 때마다 CACHE_VERSION을 올려 옛 캐시를 자동으로 버려요.
const CACHE_TABLE = 'partners_keyword_cache';
const CACHE_VERSION = 2;

function cacheDateString(nowDate: Date): string {
  return new Date(nowDate.getTime() + 9 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

type SupabaseCacheConfig = {
  url: string;
  key: string;
};

function getSupabaseCacheConfig(env: Environment): SupabaseCacheConfig | null {
  const url = env.SUPABASE_URL?.replace(/\/+$/, '');
  const key = env.SUPABASE_SERVICE_ROLE_KEY;
  return url && key ? { url, key } : null;
}

function supabaseHeaders(key: string, extra?: Record<string, string>): Record<string, string> {
  return {
    apikey: key,
    authorization: `Bearer ${key}`,
    ...extra,
  };
}

async function fetchCachedKeywords(
  config: SupabaseCacheConfig,
  fetcher: ProviderFetch,
  date: string
): Promise<KeywordsResponseBody | null> {
  const response = await fetcher(
    `${config.url}/rest/v1/${CACHE_TABLE}?select=payload&cache_date=eq.${date}&limit=1`,
    { headers: supabaseHeaders(config.key, { accept: 'application/json' }) }
  );
  if (!response.ok) throw new Error(`Supabase cache read failed: HTTP ${response.status}`);

  const rows = (await response.json()) as unknown;
  if (!Array.isArray(rows) || !isRecord(rows[0]) || !isRecord(rows[0].payload)) return null;

  const payload = rows[0].payload;
  if (payload.cacheVersion !== CACHE_VERSION) return null;
  if (typeof payload.count !== 'number' || !Array.isArray(payload.categories)) return null;
  const hasTreeShape = payload.categories.every(
    (category) =>
      isRecord(category) &&
      typeof category.parentName === 'string' &&
      category.parentName.length > 0 &&
      Array.isArray(category.items)
  );
  if (!hasTreeShape) return null;
  return payload as unknown as KeywordsResponseBody;
}

async function storeCachedKeywords(
  config: SupabaseCacheConfig,
  fetcher: ProviderFetch,
  date: string,
  body: KeywordsResponseBody,
  nowDate: Date
): Promise<void> {
  const response = await fetcher(`${config.url}/rest/v1/${CACHE_TABLE}?on_conflict=cache_date`, {
    method: 'POST',
    headers: supabaseHeaders(config.key, {
      'content-type': 'application/json',
      prefer: 'resolution=merge-duplicates,return=minimal',
    }),
    body: JSON.stringify({ cache_date: date, payload: body, updated_at: nowDate.toISOString() }),
  });
  if (!response.ok) throw new Error(`Supabase cache write failed: HTTP ${response.status}`);

  // 지난 날짜 캐시는 누적하지 않고 지워요.
  try {
    await fetcher(`${config.url}/rest/v1/${CACHE_TABLE}?cache_date=lt.${date}`, {
      method: 'DELETE',
      headers: supabaseHeaders(config.key),
    });
  } catch (error) {
    console.error('Partners cache prune failed:', error);
  }
}

async function fetchCoupangProducts(
  term: string,
  env: Environment,
  fetcher: ProviderFetch,
  now: Date
): Promise<CoupangProduct[]> {
  const path = '/v2/providers/affiliate_open_api/apis/openapi/v1/products/search';
  const query = `keyword=${encodeURIComponent(term)}&limit=10`;
  const response = await fetcher(`https://api-gateway.coupang.com${path}?${query}`, {
    headers: {
      Authorization: getCoupangAuthorization(
        env.COUPANG_ACCESS_KEY ?? '',
        env.COUPANG_SECRET_KEY ?? '',
        path,
        query,
        now
      ),
      'content-type': 'application/json',
    },
  });

  if (!response.ok) throw new ProviderError('쿠팡', response.status);

  const payload = (await response.json()) as unknown;
  if (isRecord(payload) && payload.rCode !== undefined && payload.rCode !== '0') {
    throw new ProviderError('쿠팡', 502);
  }
  return parseCoupangProducts(payload);
}

const DEFAULT_RETRY_DELAYS_MS = [300, 900];
const KEYWORD_CATEGORY_CONCURRENCY = 3;

export function createApiHandler({
  env,
  fetcher = fetch,
  now = () => new Date(),
  retryDelaysMs = DEFAULT_RETRY_DELAYS_MS,
  sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)),
}: {
  env: Environment;
  fetcher?: ProviderFetch;
  now?: () => Date;
  retryDelaysMs?: number[];
  sleep?: (ms: number) => Promise<void>;
}): (request: Request) => Promise<Response> {
  return async (request) => {
    const url = new URL(request.url);
    const authSecret = env.AUTH_TOKEN_SECRET?.trim() ?? '';

    const checkAuth = (): { ok: true; sub?: string; exp?: number } | { ok: false } => {
      if (!authSecret) return { ok: true };
      const bearer = extractBearerToken(request);
      if (!bearer) return { ok: false };
      const verified = verifySeedtickAuthToken(bearer, authSecret, Math.floor(now().getTime() / 1000));
      if (!verified.valid) return { ok: false };
      return { ok: true, sub: verified.sub, exp: verified.exp };
    };

    try {
      if (request.method === 'GET' && url.pathname === '/api/auth/status') {
        const auth = checkAuth();
        if (!authSecret) {
          return jsonResponse({ authRequired: false, authenticated: true });
        }
        return jsonResponse({
          authRequired: true,
          authenticated: auth.ok,
          ...(auth.ok && auth.sub ? { sub: auth.sub, exp: auth.exp } : {}),
        });
      }

      if (
        request.method === 'GET' &&
        (url.pathname === '/api/keywords' ||
          url.pathname === '/api/products' ||
          url.pathname === '/api/naver-products')
      ) {
        const auth = checkAuth();
        if (!auth.ok) {
          return jsonResponse(
            {
              error: 'Seedtick Auth로 로그인해 주세요.',
              code: 'UNAUTHORIZED',
            },
            401
          );
        }
      }

      if (request.method === 'GET' && url.pathname === '/api/keywords') {
        const cacheConfig = getSupabaseCacheConfig(env);
        const today = cacheDateString(now());
        if (cacheConfig) {
          try {
            const cached = await fetchCachedKeywords(cacheConfig, fetcher, today);
            if (cached) return jsonResponse({ ...cached, cached: true });
          } catch (error) {
            console.error('Partners cache read failed:', error);
          }
        }

        if (!env.NAVER_CLIENT_ID || !env.NAVER_CLIENT_SECRET) {
          return jsonResponse(
            { error: '네이버 API 인증정보를 설정해 주세요. NAVER_CLIENT_ID와 NAVER_CLIENT_SECRET이 필요해요.' },
            503
          );
        }

        const dateRange = getTrendWindow(now());
        const categoryResults = await mapWithConcurrency(
          KEYWORD_CATEGORIES,
          KEYWORD_CATEGORY_CONCURRENCY,
          async (category) => {
            try {
              return {
                items: await fetchNaverCategory(
                  category,
                  dateRange,
                  env,
                  fetcher,
                  retryDelaysMs,
                  sleep
                ),
                error: null,
              };
            } catch (error) {
              return {
                items: [] as TrendKeyword[],
                error: error instanceof ProviderError ? error : new ProviderError('네이버', 502),
              };
            }
          }
        );
        const failedCategories = categoryResults.flatMap((result) =>
          result.error ? [result.error] : []
        );
        if (categoryResults.length > 0 && failedCategories.length === categoryResults.length) {
          throw failedCategories[0];
        }
        const categories = KEYWORD_CATEGORIES.map((category, index) => ({
          id: category.id,
          name: category.name,
          parentId: category.parentId,
          parentName: category.parentName,
          items: categoryResults[index].items.sort((left, right) => {
            if (left.score === null) return right.score === null ? 0 : 1;
            if (right.score === null) return -1;
            return right.score - left.score || left.term.localeCompare(right.term, 'ko');
          }),
        }));

        const responseBody: KeywordsResponseBody = {
          cacheVersion: CACHE_VERSION,
          count: KEYWORD_COUNT,
          source: '네이버 쇼핑인사이트',
          generatedAt: now().toISOString(),
          ...dateRange,
          comparisonNote: '각 카테고리 안에서 기준 키워드 대비 상대 지수로 정렬했어요.',
          categories,
        };

        if (cacheConfig) {
          try {
            await storeCachedKeywords(cacheConfig, fetcher, today, responseBody, now());
          } catch (error) {
            console.error('Partners cache write failed:', error);
          }
        }

        return jsonResponse({ ...responseBody, cached: false });
      }

      if (request.method === 'GET' && url.pathname === '/api/products') {
        const term = url.searchParams.get('keyword')?.trim() ?? '';
        if (term.length < 1 || term.length > 100) {
          return jsonResponse({ error: '검색어를 1~100자 사이로 입력해 주세요.' }, 400);
        }
        if (!env.COUPANG_ACCESS_KEY || !env.COUPANG_SECRET_KEY) {
          return jsonResponse(
            { error: '쿠팡 파트너스 API 인증정보를 설정해 주세요. COUPANG_ACCESS_KEY와 COUPANG_SECRET_KEY가 필요해요.' },
            503
          );
        }

        const products = await fetchCoupangProducts(term, env, fetcher, now());
        return jsonResponse({ keyword: term, count: products.length, products });
      }

      if (request.method === 'GET' && url.pathname === '/api/naver-products') {
        const term = url.searchParams.get('keyword')?.trim() ?? '';
        if (term.length < 1 || term.length > 100) {
          return jsonResponse({ error: '검색어를 1~100자 사이로 입력해 주세요.' }, 400);
        }
        if (!env.NAVER_CLIENT_ID || !env.NAVER_CLIENT_SECRET) {
          return jsonResponse(
            { error: '네이버 API 인증정보를 설정해 주세요. NAVER_CLIENT_ID와 NAVER_CLIENT_SECRET이 필요해요.' },
            503
          );
        }

        const products = await fetchNaverProducts(term, env, fetcher);
        return jsonResponse({ keyword: term, count: products.length, products });
      }

      return jsonResponse({ error: '요청한 API를 찾을 수 없어요.' }, 404);
    } catch (error) {
      if (error instanceof ProviderError) {
        const message =
          error.provider === '네이버'
            ? `네이버 API 요청에 실패했어요 (HTTP ${error.status}). 개발자센터에서 API 권한(데이터랩·검색 활성화)과 호출 한도를 확인해 주세요.`
            : `쿠팡 파트너스 상품 조회에 실패했어요 (HTTP ${error.status}). API 권한과 검색어를 확인해 주세요.`;
        return jsonResponse({ error: message }, 502);
      }

      console.error('Partners API request failed:', error);
      return jsonResponse({ error: '데이터를 불러오지 못했어요. 설정과 네트워크를 확인해 주세요.' }, 500);
    }
  };
}
