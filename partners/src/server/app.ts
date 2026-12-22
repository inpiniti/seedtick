import { createHmac } from 'node:crypto';
import { KEYWORD_CATEGORIES, KEYWORD_COUNT } from '../data/keywords';
import type { KeywordCategory, KeywordCandidate } from '../data/keywords';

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

async function fetchNaverCategory(
  category: KeywordCategory,
  dateRange: ReturnType<typeof getTrendWindow>,
  env: Environment,
  fetcher: ProviderFetch
): Promise<TrendKeyword[]> {
  const results: TrendKeyword[] = [];
  const batches: KeywordCandidate[][] = [];
  for (let index = 0; index < category.candidates.length; index += 4) {
    batches.push(category.candidates.slice(index, index + 4));
  }

  for (const batch of batches) {
    const anchorTitle = `기준 키워드: ${category.comparisonTerm}`;
    const keywordGroups = [
      { name: anchorTitle, param: [category.comparisonTerm] },
      ...batch.map(({ term }) => ({ name: term, param: [term] })),
    ];
    const response = await fetcher(
      'https://openapi.naver.com/v1/datalab/shopping/category/keywords',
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
      }
    );

    if (!response.ok) throw new ProviderError('네이버', response.status);

    const payload = (await response.json()) as { results?: NaverTrendResult[] };
    if (!Array.isArray(payload.results)) throw new ProviderError('네이버', 502);

    const resultByTitle = new Map(payload.results.map((result) => [result.title, result]));
    const anchorPoints = resultByTitle.get(anchorTitle)?.data;
    for (const candidate of batch) {
      results.push({
        ...candidate,
        categoryId: category.id,
        categoryName: category.name,
        score: getRelativeScore(resultByTitle.get(candidate.term)?.data, anchorPoints),
      });
    }
  }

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
      },
    ];
  });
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

export function createApiHandler({
  env,
  fetcher = fetch,
  now = () => new Date(),
}: {
  env: Environment;
  fetcher?: ProviderFetch;
  now?: () => Date;
}): (request: Request) => Promise<Response> {
  return async (request) => {
    const url = new URL(request.url);

    try {
      if (request.method === 'GET' && url.pathname === '/api/keywords') {
        if (!env.NAVER_CLIENT_ID || !env.NAVER_CLIENT_SECRET) {
          return jsonResponse(
            { error: '네이버 API 인증정보를 설정해 주세요. NAVER_CLIENT_ID와 NAVER_CLIENT_SECRET이 필요해요.' },
            503
          );
        }

        const dateRange = getTrendWindow(now());
        const categoryResults = await mapWithConcurrency(
          KEYWORD_CATEGORIES,
          4,
          (category) => fetchNaverCategory(category, dateRange, env, fetcher)
        );
        const categories = KEYWORD_CATEGORIES.map((category, index) => ({
          id: category.id,
          name: category.name,
          items: categoryResults[index].sort((left, right) => {
            if (left.score === null) return right.score === null ? 0 : 1;
            if (right.score === null) return -1;
            return right.score - left.score || left.term.localeCompare(right.term, 'ko');
          }),
        }));

        return jsonResponse({
          count: KEYWORD_COUNT,
          source: '네이버 쇼핑인사이트',
          generatedAt: now().toISOString(),
          ...dateRange,
          comparisonNote: '각 카테고리 안에서 기준 키워드 대비 상대 지수로 정렬했어요.',
          categories,
        });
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

      return jsonResponse({ error: '요청한 API를 찾을 수 없어요.' }, 404);
    } catch (error) {
      if (error instanceof ProviderError) {
        const message =
          error.provider === '네이버'
            ? `네이버 쇼핑인사이트 요청에 실패했어요 (HTTP ${error.status}). API 권한과 호출 한도를 확인해 주세요.`
            : `쿠팡 파트너스 상품 조회에 실패했어요 (HTTP ${error.status}). API 권한과 검색어를 확인해 주세요.`;
        return jsonResponse({ error: message }, 502);
      }

      console.error('Partners API request failed:', error);
      return jsonResponse({ error: '데이터를 불러오지 못했어요. 설정과 네트워크를 확인해 주세요.' }, 500);
    }
  };
}
