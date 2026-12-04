// swing.ts - 19동물 5개 데스크 AI 스윙 위원회 라우트 (대시보드 · SSE 심의 · 플랜 조회 · 주간 복기)

import { Elysia, t } from 'elysia';
import { SwingCommitteeService } from '../domain/stock-stage/SwingCommitteeService.ts';
import { SWING_SPECIALISTS } from '../domain/stock-stage/swingSpecialists.ts';
import {
  SEASON_META,
  SWING_DESKS,
  type SwingDeliberationRequest,
} from '../domain/stock-stage/swingTypes.ts';

const swingService = new SwingCommitteeService();

const SSE_HEADERS = {
  'Content-Type': 'text/event-stream; charset=utf-8',
  'Cache-Control': 'no-cache, no-transform',
  Connection: 'keep-alive',
  'X-Accel-Buffering': 'no',
};

export const swingRoute = new Elysia()
  .get(
    '/v1/swing/specialists',
    () => ({
      specialists: SWING_SPECIALISTS,
      desks: SWING_DESKS,
      seasons: Object.values(SEASON_META),
    }),
    {
      detail: {
        summary: 'AI 스윙 위원회 19동물 · 데스크 · 4계절 메타 목록',
        tags: ['Swing'],
      },
    }
  )
  .get(
    '/v1/swing/dashboard',
    ({ query }) =>
      swingService.getDashboardOverview(query.market ?? 'US', query.accountId ?? 'default'),
    {
      query: t.Object({
        market: t.Optional(t.Union([t.Literal('US'), t.Literal('KR')])),
        accountId: t.Optional(t.String()),
      }),
      detail: {
        summary: '스윙 위원회 통합 대시보드',
        description:
          '4계절 판정, 주도 섹터, 스윙 후보, 계좌 보유 요약 및 최신 SwingPlan을 반환한다.',
        tags: ['Swing'],
      },
    }
  )
  .get('/v1/swing/plans/latest', () => swingService.getLatestPlan(), {
    detail: {
      summary: '최신 SwingPlan 및 동물 심의 로그 조회',
      tags: ['Swing'],
    },
  })
  .post(
    '/v1/swing/deliberate',
    ({ body }) =>
      new Response(swingService.streamDeliberation(body as SwingDeliberationRequest), {
        headers: SSE_HEADERS,
      }),
    {
      body: t.Object({
        query: t.Optional(t.String()),
        market: t.Optional(t.Union([t.Literal('US'), t.Literal('KR')])),
        mode: t.Optional(t.Union([t.Literal('SHADOW'), t.Literal('LIVE')])),
        policy: t.Optional(t.Union([t.Literal('fast'), t.Literal('deep'), t.Literal('auto')])),
        profile: t.Optional(
          t.Union([t.Literal('beginner'), t.Literal('active'), t.Literal('office')])
        ),
        includeWeeklyReview: t.Optional(t.Boolean()),
        accountId: t.Optional(t.String()),
      }),
      detail: {
        summary: '19동물 AI 스윙 위원회 SSE 심의',
        description:
          'Desk A~E 순차/병렬 협의로 시장 계절, 주도주 심사, 손익비·비중, 최종 SwingPlan을 SSE로 송출한다.',
        tags: ['Swing'],
      },
    }
  )
  .post(
    '/v1/swing/weekly-review',
    ({ body }) => swingService.runWeeklyReview(body?.policy ?? 'auto', body?.days ?? 14),
    {
      body: t.Optional(
        t.Object({
          policy: t.Optional(t.Union([t.Literal('fast'), t.Literal('deep'), t.Literal('auto')])),
          days: t.Optional(t.Number({ minimum: 1, maximum: 90 })),
        })
      ),
      detail: {
        summary: '19번 비버 주간 매매 일지·오답노트 복기',
        tags: ['Swing'],
      },
    }
  );
