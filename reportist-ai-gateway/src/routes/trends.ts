// trends.ts - GET /v1/trends (실시간 트렌드 기반 동물 토론 주제 목록)

import { Elysia, t } from 'elysia';
import { trendsService } from '../domain/trends/TrendsService.ts';

export const trendsRoute = new Elysia().get(
  '/v1/trends',
  async ({ set, query }) => {
    const excluded = (query.exclude ?? '')
      .split(',')
      .map((value) => value.trim())
      .filter(Boolean)
      .slice(0, 40);
    // exclude는 이미 캐시된 배치에서 메모리 필터링만 한다. (매 요청마다 RSS+LLM을
    // 다시 부르지 않도록 해 구버전 탭이 남아있어도 공용 쿼터가 새지 않게 한다.)
    const payload = await trendsService.getTrendsExcluding(excluded);
    set.headers['cache-control'] =
      payload.source === 'rss+llm'
        ? 'public, s-maxage=1800, stale-while-revalidate=3600'
        : 'public, s-maxage=15, stale-while-revalidate=60';
    return payload;
  },
  {
    query: t.Object({
      exclude: t.Optional(t.String()),
    }),
    response: t.Object({
      items: t.Array(
        t.Object({
          keyword: t.String(),
          topic: t.String(),
          context: t.String(),
        })
      ),
      updatedAt: t.String(),
      source: t.Union([t.Literal('rss+llm'), t.Literal('rss'), t.Literal('fallback')]),
    }),
    detail: {
      summary: 'Trending topics',
      description:
        '실시간 한국 화제 목록을 반환합니다. exclude=키워드1,키워드2 로 이미 토론한 주제를 제외할 수 있습니다. 캐시된 배치에서 필터링하므로 추가 LLM 호출 없이 30분 캐시가 적용됩니다. 인증 불필요.',
      tags: ['Trends'],
    },
  }
);
