import { afterEach, describe, expect, test } from 'bun:test';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import App from './App';

const originalFetch = globalThis.fetch;

const keywordsPayload = {
  count: 3,
  source: '네이버 쇼핑인사이트',
  generatedAt: '2026-12-22T01:00:00.000Z',
  startDate: '2026-11-22',
  endDate: '2026-12-21',
  comparisonNote: '각 카테고리 안에서 기준 키워드 대비 상대 지수로 정렬했어요.',
  categories: [
    {
      id: 'living',
      name: '생활 · 주방 · 반려',
      items: [
        { id: 'living-1', term: '텀블러', categoryId: 'living', categoryName: '생활 · 주방 · 반려', score: 120 },
        { id: 'living-2', term: '보온병', categoryId: 'living', categoryName: '생활 · 주방 · 반려', score: 80 },
      ],
    },
    {
      id: 'digital',
      name: '디지털 · 가전',
      items: [
        { id: 'digital-1', term: '보조배터리', categoryId: 'digital', categoryName: '디지털 · 가전', score: 95 },
      ],
    },
  ],
};

const productsPayload = {
  keyword: '텀블러',
  count: 1,
  products: [
    {
      id: '1001',
      name: '스탠리 스타일 대용량 텀블러 887ml',
      price: 18900,
      imageUrl: 'https://example.com/tumbler.jpg',
      productUrl: 'https://www.coupang.com/vp/products/1001',
      isRocket: true,
      isFreeShipping: true,
    },
  ],
};

const naverProductsPayload = {
  keyword: '텀블러',
  count: 1,
  products: [
    {
      id: '2001',
      name: '네이버 대용량 텀블러 1L',
      price: 15900,
      imageUrl: 'https://example.com/naver-tumbler.jpg',
      productUrl: 'https://search.shopping.naver.com/catalog/2001',
      source: 'naver',
      mallName: '스마트스토어A',
    },
  ],
};

function mockFetch(handler: (url: string) => Response) {
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input.toString();
    return handler(url);
  }) as typeof globalThis.fetch;
}

afterEach(() => {
  cleanup();
  globalThis.fetch = originalFetch;
});

describe('파트너스 키워드 인사이트 UI', () => {
  test('조회 버튼을 누르면 키워드 목록이 나오고 키워드를 누르면 상품이 나타나요', async () => {
    mockFetch((url) => {
      if (url.includes('/api/keywords')) return Response.json(keywordsPayload);
      if (url.includes('/api/naver-products')) return Response.json(naverProductsPayload);
      if (url.includes('/api/products')) return Response.json(productsPayload);
      return new Response('not found', { status: 404 });
    });

    render(<App />);

    expect(screen.getByRole('link', { name: /쿠팡 파트너스/ }).getAttribute('href')).toBe(
      'https://partners.coupang.com/'
    );
    expect(screen.getByRole('link', { name: /쇼핑커넥트/ }).getAttribute('href')).toBe(
      'https://brandconnect.naver.com/about/creator'
    );

    fireEvent.click(screen.getByRole('button', { name: /인기 키워드 조회하기/ }));

    expect(await screen.findByText('텀블러')).toBeTruthy();
    expect(screen.getAllByText('생활 · 주방 · 반려').length).toBeGreaterThan(0);
    expect(screen.getByText('보조배터리')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: '텀블러 상품 보기' }));

    expect(await screen.findByText('스탠리 스타일 대용량 텀블러 887ml')).toBeTruthy();
    expect(screen.getByText('₩18,900')).toBeTruthy();
    expect(screen.getByText('로켓배송')).toBeTruthy();

    const link = screen.getByRole('link', { name: /쿠팡에서 보기/ });
    expect(link.getAttribute('href')).toBe('https://www.coupang.com/vp/products/1001');

    expect(await screen.findByText('네이버 대용량 텀블러 1L')).toBeTruthy();
    expect(screen.getByText('₩15,900')).toBeTruthy();
    expect(screen.getByText('스마트스토어A')).toBeTruthy();
    expect(screen.getByText('최저가')).toBeTruthy();

    const naverLink = screen.getByRole('link', { name: /네이버에서 보기/ });
    expect(naverLink.getAttribute('href')).toBe('https://search.shopping.naver.com/catalog/2001');
  });

  test('키워드 조회에 실패하면 안내와 다시 시도 버튼이 나타나요', async () => {
    mockFetch((url) => {
      if (url.includes('/api/keywords')) {
        return Response.json(
          { error: '네이버 API 인증정보를 설정해 주세요. NAVER_CLIENT_ID와 NAVER_CLIENT_SECRET이 필요해요.' },
          { status: 503 }
        );
      }
      return new Response('not found', { status: 404 });
    });

    render(<App />);

    fireEvent.click(screen.getByRole('button', { name: /인기 키워드 조회하기/ }));

    expect(await screen.findByText('키워드를 불러오지 못했어요')).toBeTruthy();
    expect(screen.getAllByText(/NAVER_CLIENT_ID/).length).toBeGreaterThan(0);
    expect(screen.getByRole('button', { name: '다시 시도하기' })).toBeTruthy();
  });

  test('상위 폴더를 접으면 안의 키워드가 숨고 펼치면 다시 나타나요', async () => {
    mockFetch((url) => {
      if (url.includes('/api/keywords')) return Response.json(keywordsPayload);
      return new Response('not found', { status: 404 });
    });

    render(<App />);

    fireEvent.click(screen.getByRole('button', { name: /인기 키워드 조회하기/ }));
    expect(await screen.findByText('텀블러')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: '생활 · 주방 · 반려 폴더 접기' }));
    expect(screen.queryByText('텀블러')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: '생활 · 주방 · 반려 폴더 펼치기' }));
    expect(await screen.findByText('텀블러')).toBeTruthy();
  });
});
