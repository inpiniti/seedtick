// health.ts - GET /health

import { Elysia, t } from 'elysia';
import { proxyService } from '../domain/proxy/ProxyService.ts';

export const healthRoute = new Elysia().get(
  '/health',
  () => ({
    status: 'ok' as const,
    timestamp: new Date().toISOString(),
    providers: {
      cline: proxyService.getKeyEntries('cline').length > 0,
      kilo: proxyService.getKeyEntries('kilo').length > 0,
      openrouter: proxyService.getKeyEntries('openrouter').length > 0,
      gemini: proxyService.getKeyEntries('gemini').length > 0,
      orcarouter: proxyService.getKeyEntries('orcarouter').length > 0,
      vaaya: proxyService.getKeyEntries('vaaya').length > 0,
      sandbase: proxyService.getKeyEntries('sandbase').length > 0,
      tokenharbor: proxyService.getKeyEntries('tokenharbor').length > 0,
      moonmath: proxyService.getKeyEntries('moonmath').length > 0,
      naga: proxyService.getKeyEntries('naga').length > 0,
      xkiro: proxyService.getKeyEntries('xkiro').length > 0,
      huggingface: proxyService.getKeyEntries('huggingface').length > 0,
    },
  }),
  {
    response: {
      200: t.Object({
        status: t.Literal('ok'),
        timestamp: t.String(),
        providers: t.Object({
          cline: t.Boolean(),
          kilo: t.Boolean(),
          openrouter: t.Boolean(),
          gemini: t.Boolean(),
          orcarouter: t.Boolean(),
          vaaya: t.Boolean(),
          sandbase: t.Boolean(),
          tokenharbor: t.Boolean(),
          moonmath: t.Boolean(),
          naga: t.Boolean(),
          xkiro: t.Boolean(),
          huggingface: t.Boolean(),
        }),
      }),
    },
    detail: {
      summary: 'Health Check',
      description: '서비스 상태 확인',
      tags: ['Health'],
    },
  }
);
