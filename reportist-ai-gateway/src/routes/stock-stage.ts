// stock-stage.ts - 12동물 주식 분석 릴레이 (SSE 스트리밍)

import { Elysia, t } from 'elysia';
import { StockRelayService } from '../domain/stock-stage/StockRelayService.ts';
import { SPECIALISTS } from '../domain/stock-stage/specialists.ts';
import type { RelayRequest } from '../domain/stock-stage/types.ts';

const stockRelayService = new StockRelayService();

const SSE_HEADERS = {
  'Content-Type': 'text/event-stream; charset=utf-8',
  'Cache-Control': 'no-cache, no-transform',
  Connection: 'keep-alive',
  'X-Accel-Buffering': 'no',
};

export const stockStageRoute = new Elysia()
  .get('/v1/stock-stage/specialists', () => ({ specialists: SPECIALISTS }), {
    detail: {
      summary: '주식 릴레이 전문가 목록',
      description: '12동물 분석 전문가의 순서·역할·도구·페르소나를 반환한다.',
      tags: ['StockStage'],
    },
  })
  .post(
    '/v1/stock-stage/relay',
    ({ body }) =>
      new Response(stockRelayService.stream(body as RelayRequest), { headers: SSE_HEADERS }),
    {
      body: t.Object({
        query: t.String({ minLength: 1 }),
        market: t.Optional(t.Union([t.Literal('KR'), t.Literal('US'), t.Literal('AUTO')])),
        policy: t.Optional(t.Union([t.Literal('fast'), t.Literal('deep'), t.Literal('auto')])),
        profile: t.Optional(
          t.Union([t.Literal('beginner'), t.Literal('active'), t.Literal('office')])
        ),
      }),
      detail: {
        summary: '12동물 주식 분석 릴레이',
        description:
          '종목 재료·시황·차트·재무·멘탈을 12명의 전문가가 순차 분석하는 SSE 스트림. ' +
          'meta→step×12→done 이벤트를 전송하고 [DONE]으로 종료한다.',
        tags: ['StockStage'],
      },
    }
  );
