import { describe, expect, test } from 'bun:test';
import {
  type CurlResult,
  createYoutubeTransportFetch,
} from '../src/domain/youtubeFetchTransport.ts';

function resetError(): Error {
  return Object.assign(new Error('ECONNRESET: The socket connection was closed unexpectedly'), {
    code: 'ECONNRESET',
  });
}

function curlOk(body: string, status = 200): CurlResult {
  return { exitCode: 0, stdout: `${body}\n${status}`, stderr: '' };
}

describe('createYoutubeTransportFetch', () => {
  test('uses direct fetch first and remembers it', async () => {
    const calls: string[] = [];
    const baseFetch = (async (input: Parameters<typeof fetch>[0]) => {
      calls.push(String(input));
      return new Response('<html>direct</html>', { status: 200 });
    }) as unknown as typeof fetch;
    const transport = createYoutubeTransportFetch(baseFetch, {
      spawnCurl: async () => {
        throw new Error('curl should not be called');
      },
    });
    const response = await transport.fetchImpl('https://www.youtube.com/feed/hype');
    expect(await response.text()).toBe('<html>direct</html>');
    expect(calls).toEqual(['https://www.youtube.com/feed/hype']);
    expect(transport.getLastTransport()).toBe('direct');
  });

  test('falls back to curl when direct fetch fails and then prefers curl', async () => {
    let directCalls = 0;
    const baseFetch = (async () => {
      directCalls += 1;
      throw resetError();
    }) as unknown as typeof fetch;
    const curlArgs: string[][] = [];
    const transport = createYoutubeTransportFetch(baseFetch, {
      spawnCurl: async (args) => {
        curlArgs.push(args);
        return curlOk('<html>curl</html>');
      },
    });
    const init: RequestInit = {
      headers: { 'user-agent': 'TestAgent', cookie: 'SOCS=CAI' },
    };
    const first = await transport.fetchImpl('https://www.youtube.com/feed/hype', init);
    expect(first.status).toBe(200);
    expect(await first.text()).toBe('<html>curl</html>');
    expect(transport.getLastTransport()).toBe('curl');
    expect(curlArgs[0]).toContain('-H');
    expect(curlArgs[0]).toContain('user-agent: TestAgent');
    expect(curlArgs[0]).toContain('https://www.youtube.com/feed/hype');

    const second = await transport.fetchImpl('https://www.youtube.com/playlist?list=OLHtest');
    expect(second.ok).toBe(true);
    // 두 번째 요청은 curl부터 시작하므로 직접 fetch는 다시 호출되지 않는다.
    expect(directCalls).toBe(1);
    expect(curlArgs).toHaveLength(2);
  });

  test('falls back to relay when direct and curl fail', async () => {
    const baseFetch = (async (input: Parameters<typeof fetch>[0]) => {
      const url = String(input);
      if (url.startsWith('https://r.jina.ai/')) {
        return new Response('<html>relayed</html>', { status: 200 });
      }
      throw resetError();
    }) as unknown as typeof fetch;
    const transport = createYoutubeTransportFetch(baseFetch, {
      relayUrl: 'https://r.jina.ai/',
      relayApiKey: 'jina-key',
      spawnCurl: async () => {
        throw new Error('curl failed: exit 35');
      },
    });
    const response = await transport.fetchImpl('https://www.youtube.com/feed/hype?gl=KR');
    expect(response.status).toBe(200);
    expect(await response.text()).toBe('<html>relayed</html>');
    expect(transport.getLastTransport()).toBe('relay');
  });

  test('relay request URL/headers and pacing are applied', async () => {
    const relayRequests: Array<{ url: string; headers: Headers }> = [];
    const baseFetch = (async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
      const url = String(input);
      if (url.startsWith('https://relay.test/')) {
        relayRequests.push({ url, headers: new Headers(init?.headers) });
        return new Response('relayed', { status: 200 });
      }
      throw resetError();
    }) as unknown as typeof fetch;
    const sleeps: number[] = [];
    const transport = createYoutubeTransportFetch(baseFetch, {
      relayUrl: 'https://relay.test',
      relayApiKey: 'secret-key',
      relayMinIntervalMs: 1000,
      spawnCurl: async () => {
        throw new Error('curl failed');
      },
      now: () => 0,
      sleep: async (ms) => {
        sleeps.push(ms);
      },
    });
    await transport.fetchImpl('https://www.youtube.com/feed/hype?gl=KR&hl=ko');
    await transport.fetchImpl('https://www.youtube.com/watch?v=aaaaaaaaaaa');

    expect(relayRequests).toHaveLength(2);
    expect(relayRequests[0]?.url).toBe(
      'https://relay.test/https://www.youtube.com/feed/hype?gl=KR&hl=ko'
    );
    expect(relayRequests[0]?.headers.get('x-return-format')).toBe('html');
    expect(relayRequests[0]?.headers.get('authorization')).toBe('Bearer secret-key');
    expect(sleeps).toEqual([1000]);
  });

  test('throws combined error when every transport fails', async () => {
    const baseFetch = (async (input: Parameters<typeof fetch>[0]) => {
      if (String(input).startsWith('https://r.jina.ai/')) {
        return new Response('upstream down', { status: 503 });
      }
      throw resetError();
    }) as unknown as typeof fetch;
    const transport = createYoutubeTransportFetch(baseFetch, {
      relayUrl: 'https://r.jina.ai/',
      spawnCurl: async () => ({ exitCode: 28, stdout: '', stderr: 'Operation timed out' }),
      sleep: async () => {},
    });
    // 릴레이가 503 응답을 반환하면 전송 자체는 성공한 것으로 보고 그 응답을 돌려준다.
    const response = await transport.fetchImpl('https://www.youtube.com/feed/hype');
    expect(response.status).toBe(503);
    expect(transport.getLastTransport()).toBe('relay');

    const failing = createYoutubeTransportFetch(
      (async () => {
        throw resetError();
      }) as unknown as typeof fetch,
      {
        relayUrl: 'https://r.jina.ai/',
        spawnCurl: async () => ({ exitCode: 28, stdout: '', stderr: 'Operation timed out' }),
        sleep: async () => {},
      }
    );
    let caught: unknown;
    try {
      await failing.fetchImpl('https://www.youtube.com/feed/hype');
    } catch (error) {
      caught = error;
    }
    const message = caught instanceof Error ? caught.message : String(caught);
    expect(message).toContain('direct:');
    expect(message).toContain('curl:');
    expect(message).toContain('relay:');
  });

  test('non-youtube URLs only use direct fetch', async () => {
    let curlCalls = 0;
    let directCalls = 0;
    const baseFetch = (async () => {
      directCalls += 1;
      throw resetError();
    }) as unknown as typeof fetch;
    const transport = createYoutubeTransportFetch(baseFetch, {
      relayUrl: 'https://r.jina.ai/',
      spawnCurl: async () => {
        curlCalls += 1;
        return curlOk('x');
      },
    });
    await expect(transport.fetchImpl('https://example.com/data.json')).rejects.toThrow();
    expect(directCalls).toBe(1);
    expect(curlCalls).toBe(0);
  });

  test('POST requests are not sent through the GET-only relay', async () => {
    const seen: string[] = [];
    const baseFetch = (async (input: Parameters<typeof fetch>[0]) => {
      const url = String(input);
      seen.push(url);
      if (url.startsWith('https://r.jina.ai/')) throw new Error('relay must not be called');
      throw resetError();
    }) as unknown as typeof fetch;
    const transport = createYoutubeTransportFetch(baseFetch, {
      relayUrl: 'https://r.jina.ai/',
      spawnCurl: async () => curlOk('{}'),
    });
    const response = await transport.fetchImpl('https://www.youtube.com/youtubei/v1/browse', {
      method: 'POST',
      body: '{}',
    });
    expect(response.status).toBe(200);
    expect(seen.some((url) => url.startsWith('https://r.jina.ai/'))).toBe(false);
    expect(transport.getLastTransport()).toBe('curl');
  });

  test('skips timedtext caption fetch once relay is preferred', async () => {
    let networkCalls = 0;
    const baseFetch = (async (input: Parameters<typeof fetch>[0]) => {
      networkCalls += 1;
      if (String(input).startsWith('https://r.jina.ai/')) {
        return new Response('<html>watch</html>', { status: 200 });
      }
      throw resetError();
    }) as unknown as typeof fetch;
    const transport = createYoutubeTransportFetch(baseFetch, {
      relayUrl: 'https://r.jina.ai/',
      spawnCurl: async () => {
        throw new Error('curl failed');
      },
      sleep: async () => {},
    });
    await transport.fetchImpl('https://www.youtube.com/watch?v=aaaaaaaaaaa');
    expect(transport.getLastTransport()).toBe('relay');
    const before = networkCalls;
    await expect(
      transport.fetchImpl('https://www.youtube.com/api/timedtext?v=aaaaaaaaaaa&fmt=json3')
    ).rejects.toThrow('timedtext');
    expect(networkCalls).toBe(before);
  });

  test('respects caller abort before starting a transport', async () => {
    let directCalls = 0;
    const baseFetch = (async () => {
      directCalls += 1;
      return new Response('ok');
    }) as unknown as typeof fetch;
    const transport = createYoutubeTransportFetch(baseFetch);
    const controller = new AbortController();
    controller.abort(new Error('cancelled by caller'));
    await expect(
      transport.fetchImpl('https://www.youtube.com/feed/hype', { signal: controller.signal })
    ).rejects.toThrow('cancelled by caller');
    expect(directCalls).toBe(0);
  });

  test('fixed mode only uses that transport', async () => {
    let directCalls = 0;
    let curlCalls = 0;
    const baseFetch = (async () => {
      directCalls += 1;
      throw resetError();
    }) as unknown as typeof fetch;
    const transport = createYoutubeTransportFetch(baseFetch, {
      mode: 'curl',
      relayUrl: 'https://r.jina.ai/',
      spawnCurl: async () => {
        curlCalls += 1;
        return curlOk('forced-curl');
      },
    });
    const response = await transport.fetchImpl('https://www.youtube.com/feed/hype');
    expect(await response.text()).toBe('forced-curl');
    expect(directCalls).toBe(0);
    expect(curlCalls).toBe(1);
  });
});
