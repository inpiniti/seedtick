import { describe, expect, test } from 'bun:test';
import { createYoutubeTransportFetch } from '../src/domain/youtubeFetchTransport.ts';

describe('template relay', () => {
  test('encodes target URL and forwards headers for GET without pacing', async () => {
    const relayRequests: Array<{ url: string; init?: RequestInit }> = [];
    const baseFetch = (async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
      const url = String(input);
      if (url.startsWith('https://relay.example/api/relay?url=')) {
        relayRequests.push({ url, init });
        return new Response('<html>relayed</html>', { status: 200 });
      }
      throw Object.assign(new Error('ECONNRESET'), { code: 'ECONNRESET' });
    }) as unknown as typeof fetch;
    const sleeps: number[] = [];
    const transport = createYoutubeTransportFetch(baseFetch, {
      relayUrl: 'https://relay.example/api/relay?url={url}',
      relayApiKey: 'relay-secret',
      spawnCurl: async () => {
        throw new Error('curl failed');
      },
      sleep: async (ms) => {
        sleeps.push(ms);
      },
    });
    const response = await transport.fetchImpl('https://www.youtube.com/feed/hype?gl=KR&hl=ko', {
      headers: { 'user-agent': 'TestAgent', cookie: 'SOCS=CAI', authorization: 'Bearer leak' },
    });
    expect(response.status).toBe(200);
    expect(await response.text()).toBe('<html>relayed</html>');
    expect(transport.getLastTransport()).toBe('relay');
    expect(relayRequests).toHaveLength(1);
    const request = relayRequests[0];
    expect(request).toBeDefined();
    if (!request) return;
    expect(request.url).toBe(
      `https://relay.example/api/relay?url=${encodeURIComponent('https://www.youtube.com/feed/hype?gl=KR&hl=ko')}`
    );
    expect(request.init?.method).toBe('GET');
    const headers = new Headers(request.init?.headers);
    expect(headers.get('user-agent')).toBe('TestAgent');
    expect(headers.get('cookie')).toBe('SOCS=CAI');
    expect(headers.get('authorization')).toBe('Bearer relay-secret');
    expect(sleeps).toEqual([]);
  });

  test('forwards POST body and timedtext GET through the relay', async () => {
    const relayRequests: Array<{ url: string; init?: RequestInit }> = [];
    const baseFetch = (async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
      const url = String(input);
      if (url.startsWith('https://relay.example/api/relay?url=')) {
        relayRequests.push({ url, init });
        return new Response('{}', { status: 200 });
      }
      throw Object.assign(new Error('ECONNRESET'), { code: 'ECONNRESET' });
    }) as unknown as typeof fetch;
    const transport = createYoutubeTransportFetch(baseFetch, {
      relayUrl: 'https://relay.example/api/relay?url={url}',
      spawnCurl: async () => {
        throw new Error('curl failed');
      },
    });
    await transport.fetchImpl('https://www.youtube.com/youtubei/v1/browse?prettyPrint=false', {
      method: 'POST',
      body: '{"browseId":"FEhype_leaderboard"}',
      headers: { 'content-type': 'application/json' },
    });
    expect(relayRequests[0]?.init?.method).toBe('POST');
    expect(relayRequests[0]?.init?.body).toBe('{"browseId":"FEhype_leaderboard"}');
    expect(new Headers(relayRequests[0]?.init?.headers).get('content-type')).toBe(
      'application/json'
    );

    await transport.fetchImpl('https://www.youtube.com/api/timedtext?v=aaaaaaaaaaa&fmt=json3');
    expect(relayRequests).toHaveLength(2);
    expect(relayRequests[1]?.url).toContain(
      encodeURIComponent('https://www.youtube.com/api/timedtext')
    );
  });
});
