import { afterEach, describe, expect, it } from 'bun:test';
import { z } from 'zod';
import {
  type ChatOptions,
  Gateway,
  GatewayLanguageRejectedError,
  extractJson,
  needsAnyLanguage,
} from '../src/core/gateway.ts';

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});

const options: ChatOptions = {
  system: 'system',
  user: 'user',
  maxTokens: 768,
  temperature: 0,
  outputLanguage: 'any',
  label: 'test',
};

function reply(content: string, finishReason = 'stop', status = 200): Response {
  return new Response(
    JSON.stringify({
      choices: [{ message: { role: 'assistant', content }, finish_reason: finishReason }],
      usage: { prompt_tokens: 10, completion_tokens: 5 },
    }),
    { status, headers: { 'Content-Type': 'application/json' } }
  );
}

const schema = z.object({ status: z.literal('ok'), value: z.string() });

describe('JSON 추출', () => {
  it('think 블록·코드 펜스·꼬리 텍스트를 제거한다', () => {
    const text = '<think>생각</think>\n```json\n{"status":"ok","value":"a"}\n```\n설명';
    expect(extractJson(text)).toEqual({ status: 'ok', value: 'a' });
  });

  it('문자열 내부 중괄호를 무시하고 balanced brace를 찾는다', () => {
    const text = '앞 {"status":"ok","value":"a } b","nested":{"x":1}} 뒤';
    expect(extractJson(text)).toEqual({ status: 'ok', value: 'a } b', nested: { x: 1 } });
  });
});

describe('Gateway 재시도 계약', () => {
  it('잘림(finish_reason=length) 시 max_tokens를 올려 한 번 재시도한다', async () => {
    const bodies: Array<Record<string, unknown>> = [];
    let call = 0;
    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      bodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
      call += 1;
      return call === 1
        ? reply('{"status":"ok","val', 'length')
        : reply('{"status":"ok","value":"done"}');
    }) as unknown as typeof fetch;
    const gateway = new Gateway({
      baseUrl: 'http://localhost',
      secret: 'test',
      logger: () => undefined,
    });
    const result = await gateway.chatJson(options, schema);
    expect(result.value).toBe('done');
    expect(call).toBe(2);
    expect(bodies[1].max_tokens).toBe(1024);
    expect(JSON.stringify(bodies[1].messages)).toContain('잘렸다');
  });

  it('스키마 검증 실패 시 오류를 붙여 한 번 재시도한다', async () => {
    let call = 0;
    globalThis.fetch = (async () => {
      call += 1;
      return call === 1 ? reply('{"status":"bad"}') : reply('{"status":"ok","value":"fixed"}');
    }) as unknown as typeof fetch;
    const gateway = new Gateway({
      baseUrl: 'http://localhost',
      secret: 'test',
      logger: () => undefined,
    });
    expect((await gateway.chatJson(options, schema)).value).toBe('fixed');
    expect(call).toBe(2);
  });

  it('언어 거부 시 ko → any로 폴백한다', async () => {
    const languages: string[] = [];
    let call = 0;
    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      const headers = init?.headers as Record<string, string>;
      languages.push(headers['x-output-language'] ?? '');
      call += 1;
      return call === 1
        ? reply('{"error":"GATEWAY_OUTPUT_LANGUAGE_REJECTED"}', 'stop', 503)
        : reply('브리핑 본문');
    }) as unknown as typeof fetch;
    const gateway = new Gateway({
      baseUrl: 'http://localhost',
      secret: 'test',
      logger: () => undefined,
    });
    const text = await gateway.chatText({ ...options, outputLanguage: 'ko' });
    expect(text).toBe('브리핑 본문');
    expect(languages).toEqual(['ko', 'any']);
    expect(() => new GatewayLanguageRejectedError('x')).toThrow();
  });

  it('요청 본문에 reasoning_effort와 text-only 헤더가 포함된다', async () => {
    let body = '';
    let headers: Record<string, string> = {};
    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      body = String(init?.body);
      headers = init?.headers as Record<string, string>;
      return reply('# 브리핑');
    }) as unknown as typeof fetch;
    const gateway = new Gateway({
      baseUrl: 'http://localhost',
      secret: 'secret-value',
      logger: () => undefined,
    });
    await gateway.chatText(options);
    expect(JSON.parse(body).reasoning_effort).toBe('none');
    expect(headers['x-text-only-models']).toBe('1');
    expect(headers.Authorization).toBe('Bearer secret-value');
    expect(body).not.toContain('response_format');
  });

  it('CJK 2연속·가나 감지', () => {
    expect(needsAnyLanguage('일반 한국어 문장')).toBe(false);
    expect(needsAnyLanguage('中文문서')).toBe(true);
    expect(needsAnyLanguage('こんにちは')).toBe(true);
  });
});
