// chat.ts - POST /v1/chat/completions

import { Elysia, t } from 'elysia';
import { type RoutingRole, inferModelFamily } from '../domain/models/ModelService.ts';
import { modelService } from '../domain/models/ModelService.ts';
import { parseOutputLanguage } from '../domain/proxy/OutputLanguageGuard.ts';
import { proxyService } from '../domain/proxy/ProxyService.ts';
import { normalizeExplicitSessionKey } from '../domain/proxy/SessionKey.ts';
import type { ChatRequest } from '../domain/types.ts';

export const chatRoute = new Elysia().post(
  '/v1/chat/completions',
  async ({ body, headers, set, request }) => {
    const chatReq = body as unknown as ChatRequest;

    // 사용자 직접 입력 API 키(BYOK) 패스스루 확인
    const userApiKey = headers['x-user-api-key'];
    const userProvider = headers['x-user-provider'];
    const userModel = headers['x-user-model'];
    const userBaseUrl = headers['x-user-base-url'];
    const opencodeKeyOverride = headers['x-opencode-api-key'];
    const explicitSessionKey =
      normalizeExplicitSessionKey(headers['x-session-id']) ??
      normalizeExplicitSessionKey(headers['x-conversation-id']) ??
      normalizeExplicitSessionKey(headers['x-claude-code-session-id']);
    // 동물 대화처럼 텍스트만 주고받는 요청은 멀티모달 모델/폴백을 쓰지 않는다.
    const textOnlyHeader = headers['x-text-only-models'];
    const textOnlyModels = textOnlyHeader === '1' || textOnlyHeader === 'true';
    // 다국어 배치가 보내는 출력 언어. 없으면 텍스트 전용 요청은 하위 호환으로 'ko'.
    const outputLanguage = parseOutputLanguage(headers['x-output-language']);
    // 2티어 역할 라우팅 + 모델 패밀리 다양성/제외 (SwingState/ReValue 분업).
    const routingRole: RoutingRole | undefined =
      headers['x-routing-role'] === 'fast-extract' || headers['x-routing-role'] === 'deep-judge'
        ? headers['x-routing-role']
        : undefined;
    const modelFamily = headers['x-model-family']?.trim().toLowerCase() || undefined;
    const excludeFamilies = headers['x-exclude-family']
      ? headers['x-exclude-family']
          .split(',')
          .map((f) => f.trim().toLowerCase())
          .filter(Boolean)
      : undefined;

    // 실제 실행 모델/패밀리를 응답 헤더로 돌려줘 호출부가 패밀리별 편향을 누적 추적하게 한다.
    // (스트리밍은 모델이 첫 토큰 전까지 확정되지 않아 논스트리밍에서만 붙인다.)
    const applyGatewayMetaHeaders = async (modelId: string) => {
      // 카탈로그 fetch를 새로 일으키지 않도록 캐시 조회만 쓴다 (요청 경로 부작용 방지).
      const meta = modelService.peekModelById(modelId);
      const family = meta?.modelFamily ?? inferModelFamily(modelId, meta?.providerName);
      set.headers['x-gateway-model'] = modelId;
      set.headers['x-gateway-model-family'] = family;
      if (meta?.providerName) set.headers['x-gateway-provider'] = meta.providerName;
      console.debug(
        `[Gateway:calibration] ${JSON.stringify({ model: modelId, family, provider: meta?.providerName ?? null, role: routingRole ?? null })}`
      );
      return { family, providerName: meta?.providerName as string | undefined };
    };

    if (userApiKey && typeof userApiKey === 'string' && userApiKey.trim()) {
      const passConfig = {
        apiKey: userApiKey.trim(),
        provider: typeof userProvider === 'string' ? userProvider : 'openai',
        model: typeof userModel === 'string' && userModel.trim() ? userModel.trim() : chatReq.model,
        baseUrl:
          typeof userBaseUrl === 'string' && userBaseUrl.trim() ? userBaseUrl.trim() : undefined,
      };

      if (chatReq.stream) {
        const streamResult = await proxyService.chatStreamPassThrough(chatReq, passConfig);
        // BYOK 스트리밍은 패스스루 응답이라 헤더를 덧붙이지 않는다.
        if ('error' in streamResult) {
          set.status = 503;
          return streamResult as unknown as Response;
        }
        const publicAlias = chatReq.model?.trim()
          ? await modelService.resolvePublicModelAlias(chatReq.model.trim())
          : null;
        const streamHeaders: Record<string, string> = {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache, no-transform',
          Connection: 'keep-alive',
          'X-Accel-Buffering': 'no',
        };
        if (publicAlias) streamHeaders['x-gateway-public-model'] = publicAlias;
        return new Response(streamResult.stream, {
          headers: streamHeaders,
        });
      }

      const result = await proxyService.chatPassThrough(chatReq, passConfig);
      if ('error' in result) {
        set.status = 503;
      } else {
        const usedModel = passConfig.model ?? 'gateway-passthrough';
        const meta = await applyGatewayMetaHeaders(usedModel);
        const response = result as unknown as Response;
        try {
          response.headers.set('x-gateway-model', usedModel);
          response.headers.set('x-gateway-model-family', meta.family);
          if (meta.providerName) response.headers.set('x-gateway-provider', meta.providerName);
        } catch {
          // 응답 헤더가 immutable인 제공사 응답은 그대로 둔다.
        }
      }
      return result as unknown as Response;
    }

    // 1. 스트리밍 요청 (기본 게이트웨이 로테이션)
    if (chatReq.stream) {
      const streamResult = await proxyService.chatStream(
        chatReq,
        typeof opencodeKeyOverride === 'string' && opencodeKeyOverride.trim()
          ? opencodeKeyOverride.trim()
          : undefined,
        { routingRole, modelFamily, excludeFamilies, sessionKey: explicitSessionKey }
      );
      if ('error' in streamResult) {
        set.status = 503;
        return streamResult as unknown as Response;
      }
      return new Response(streamResult.stream, {
        headers: {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache, no-transform',
          Connection: 'keep-alive',
          'X-Accel-Buffering': 'no',
        },
      });
    }

    // 2. 논스트리밍 요청 (기본 게이트웨이 로테이션)
    const result = await proxyService.chat(
      chatReq,
      typeof opencodeKeyOverride === 'string' && opencodeKeyOverride.trim()
        ? opencodeKeyOverride.trim()
        : undefined,
      {
        textOnlyModels,
        outputLanguage,
        signal: request.signal,
        // deep-judge(감사)는 호출부 예산(60초)에 맞춰 후보 팬아웃 시간을 넉넉히 준다.
        // 그 외 논스트리밍은 기존 18초로 빠르게 실패해 다음 후보로 넘어간다.
        deadlineMs: routingRole === 'deep-judge' ? 55_000 : 18_000,
        routingRole,
        modelFamily,
        excludeFamilies,
        sessionKey: explicitSessionKey,
      }
    );

    // GatewayError인 경우 503 반환
    if ('error' in result) {
      set.status = 503;
    } else {
      await applyGatewayMetaHeaders(result.model);
      const publicAlias = chatReq.model?.trim()
        ? await modelService.resolvePublicModelAlias(chatReq.model.trim())
        : null;
      if (publicAlias) {
        set.headers['x-gateway-public-model'] = publicAlias;
        result.model = publicAlias;
      }
    }

    return result as unknown as Response;
  },
  {
    body: t.Object({
      model: t.Optional(t.String()),
      messages: t.Array(
        t.Object({
          role: t.String(),
          content: t.Any(),
          // 에이전트 루프의 tool 결과 메시지와 이전 턴의 tool_calls를 보존한다.
          tool_call_id: t.Optional(t.String()),
          tool_calls: t.Optional(t.Array(t.Any())),
          name: t.Optional(t.String()),
        })
      ),
      temperature: t.Optional(t.Number({ minimum: 0, maximum: 2 })),
      max_tokens: t.Optional(t.Integer({ minimum: 1, maximum: 32768 })),
      stream: t.Optional(t.Boolean()),
      reasoning_effort: t.Optional(t.String()),
      data_collection: t.Optional(t.String()),
      zdr: t.Optional(t.Boolean()),
      // OpenAI 호환 도구 호출: 스키마에 명시하지 않으면 Elysia가 검증에서 제거한다.
      tools: t.Optional(t.Array(t.Any())),
      tool_choice: t.Optional(t.Any()),
      // 구조화 출력: 명시하지 않으면 검증에서 제거되어 json_object/json_schema가 깨진다.
      response_format: t.Optional(t.Any()),
    }),
    response: t.Union([
      t.Object({
        id: t.String(),
        object: t.String(),
        model: t.String(),
        choices: t.Array(
          t.Object({
            index: t.Optional(t.Integer()),
            message: t.Object({
              role: t.String(),
              content: t.String(),
              tool_calls: t.Optional(t.Array(t.Any())),
              tool_call_id: t.Optional(t.String()),
              refusal: t.Optional(t.Nullable(t.String())),
            }),
            finish_reason: t.Optional(t.Nullable(t.String())),
          })
        ),
        usage: t.Optional(
          t.Object({
            prompt_tokens: t.Optional(t.Number()),
            completion_tokens: t.Optional(t.Number()),
            total_tokens: t.Optional(t.Number()),
          })
        ),
      }),
      t.Object({
        error: t.Object({
          code: t.String(),
          message: t.String(),
          type: t.String(),
          attempts: t.Optional(
            t.Array(
              t.Object({
                provider: t.String(),
                modelId: t.String(),
                apiKeyHash: t.String(),
                httpStatus: t.Integer(),
                errorCategory: t.String(),
                errorSnippet: t.String(),
                attemptedAt: t.String(),
              })
            )
          ),
        }),
      }),
    ]),
    detail: {
      summary: 'Chat Completions',
      description: 'OpenAI 호환 채팅 완성 엔드포인트. 멀티 제공사 키 로테이션 및 폴백 자동 처리.',
      tags: ['Chat'],
    },
  }
);
