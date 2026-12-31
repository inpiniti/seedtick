import { describe, expect, test } from 'bun:test';
import { JobError } from '../src/domain/errors.ts';
import { collectHypeLeaderboard, fetchPageText } from '../src/domain/jobs/youtubeJobs.ts';

function ecnReset(): Error {
  return Object.assign(new Error('ECONNRESET: The socket connection was closed unexpectedly'), {
    code: 'ECONNRESET',
  });
}

function feedHtml(): string {
  const feedData = {
    contents: {
      twoColumnBrowseResultsRenderer: {
        tabs: [
          {
            tabRenderer: {
              title: '하이프',
              selected: true,
              content: {
                sectionListRenderer: {
                  contents: [
                    {
                      itemSectionRenderer: {
                        contents: [
                          {
                            shelfRenderer: {
                              title: { simpleText: 'Top 100' },
                              content: {
                                horizontalListRenderer: {
                                  items: [
                                    {
                                      gridVideoRenderer: {
                                        videoId: 'aaaaaaaaaaa',
                                        title: { runs: [{ text: '1위 영상' }] },
                                        shortBylineText: {
                                          runs: [
                                            {
                                              text: '채널A',
                                              navigationEndpoint: {
                                                browseEndpoint: { browseId: 'UCaaaaaaaaa' },
                                              },
                                            },
                                          ],
                                        },
                                        badges: [
                                          { metadataBadgeRenderer: { label: '하이프 순위 1위' } },
                                        ],
                                      },
                                    },
                                  ],
                                },
                              },
                            },
                          },
                        ],
                      },
                    },
                  ],
                },
              },
            },
          },
        ],
      },
    },
  };
  return `<html><script>var ytInitialData = ${JSON.stringify(feedData)};</script></html>`;
}

function browseJson(): Record<string, unknown> {
  const html = feedHtml();
  const marker = 'var ytInitialData = ';
  const start = html.indexOf('{', marker.length);
  const end = html.lastIndexOf('};</script>');
  return JSON.parse(html.slice(start, end + 1)) as Record<string, unknown>;
}

describe('fetchPageText resilience', () => {
  test('retries after ECONNRESET and succeeds with browser-like headers', async () => {
    const calls: Array<{ headers: Record<string, string> }> = [];
    const fetchImpl = (async (_url: string | URL | Request, init?: RequestInit) => {
      calls.push({ headers: (init?.headers ?? {}) as Record<string, string> });
      if (calls.length === 1) throw ecnReset();
      return new Response('<html>ok</html>', { status: 200 });
    }) as unknown as typeof fetch;

    const text = await fetchPageText(
      fetchImpl,
      'https://www.youtube.com/feed/hype?gl=KR&hl=ko',
      undefined,
      { retryDelaysMs: [1, 1] }
    );
    expect(text).toBe('<html>ok</html>');
    expect(calls).toHaveLength(2);
    expect(calls[1]?.headers['user-agent']).toContain('Chrome/131');
    expect(calls[1]?.headers.cookie).toContain('SOCS=CAI');
  });

  test('retries retryable HTTP status (503) then succeeds', async () => {
    let calls = 0;
    const fetchImpl = (async () => {
      calls += 1;
      if (calls === 1) return new Response('busy', { status: 503 });
      return new Response('ok', { status: 200 });
    }) as unknown as typeof fetch;

    const text = await fetchPageText(fetchImpl, 'https://www.youtube.com/feed/hype', undefined, {
      retryDelaysMs: [1],
    });
    expect(text).toBe('ok');
    expect(calls).toBe(2);
  });

  test('does not retry 4xx responses', async () => {
    let calls = 0;
    const fetchImpl = (async () => {
      calls += 1;
      return new Response('not found', { status: 404 });
    }) as unknown as typeof fetch;

    let caught: unknown;
    try {
      await fetchPageText(fetchImpl, 'https://www.youtube.com/feed/hype', undefined, {
        retryDelaysMs: [1, 1],
      });
    } catch (error) {
      caught = error;
    }
    expect(calls).toBe(1);
    expect(caught).toBeInstanceOf(JobError);
    const jobError = caught as JobError;
    expect(jobError.code).toBe('UPSTREAM_ERROR');
    expect(jobError.status).toBe(502);
    expect(jobError.message).toContain('after 1 attempt');
    expect(jobError.message).toContain('HTTP 404');
  });

  test('throws JobError.upstream with attempts when retry limit is exceeded', async () => {
    let calls = 0;
    const fetchImpl = (async () => {
      calls += 1;
      throw ecnReset();
    }) as unknown as typeof fetch;

    let caught: unknown;
    try {
      await fetchPageText(fetchImpl, 'https://www.youtube.com/feed/hype', undefined, {
        retryDelaysMs: [1, 2],
      });
    } catch (error) {
      caught = error;
    }
    expect(calls).toBe(3);
    const jobError = caught as JobError;
    expect(jobError).toBeInstanceOf(JobError);
    expect(jobError.code).toBe('UPSTREAM_ERROR');
    expect(jobError.message).toContain('after 3 attempt');
    expect(jobError.message).toContain('ECONNRESET');
    expect(jobError.details).toMatchObject({ details: { attempts: 3 } });
  });

  test('does not retry when caller aborts mid-request', async () => {
    let calls = 0;
    const controller = new AbortController();
    const fetchImpl = (async (_url: string | URL | Request, init?: RequestInit) => {
      calls += 1;
      return await new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
        setTimeout(() => controller.abort(), 5);
      });
    }) as unknown as typeof fetch;

    let caught: unknown;
    try {
      await fetchPageText(fetchImpl, 'https://www.youtube.com/feed/hype', controller.signal, {
        retryDelaysMs: [1, 1],
        timeoutMs: 5000,
      });
    } catch (error) {
      caught = error;
    }
    expect(calls).toBe(1);
    const jobError = caught as JobError;
    expect(jobError).toBeInstanceOf(JobError);
    expect(jobError.message).toContain('aborted');
    expect(jobError.details).toMatchObject({ details: { cancelled: true, attempts: 1 } });
  });

  test('does not retry when caller aborts during retry backoff', async () => {
    let calls = 0;
    const controller = new AbortController();
    const fetchImpl = (async () => {
      calls += 1;
      throw ecnReset();
    }) as unknown as typeof fetch;

    const promise = fetchPageText(
      fetchImpl,
      'https://www.youtube.com/feed/hype',
      controller.signal,
      { retryDelaysMs: [500, 500] }
    );
    setTimeout(() => controller.abort(), 10);

    let caught: unknown;
    try {
      await promise;
    } catch (error) {
      caught = error;
    }
    expect(calls).toBe(1);
    const jobError = caught as JobError;
    expect(jobError).toBeInstanceOf(JobError);
    expect(jobError.message).toContain('aborted');
    expect(jobError.details).toMatchObject({ details: { attempts: 1 } });
  });
});

test('includes a response body snippet in the error reason for non-ok status', async () => {
  const fetchImpl = (async () =>
    new Response('{"error":"relay rejected request"}', {
      status: 401,
      headers: { 'content-type': 'application/json' },
    })) as unknown as typeof fetch;
  let caught: unknown;
  try {
    await fetchPageText(fetchImpl, 'https://www.youtube.com/feed/hype', undefined, {
      retryDelaysMs: [],
    });
  } catch (error) {
    caught = error;
  }
  const jobError = caught as JobError;
  expect(jobError.message).toContain('HTTP 401');
  expect(jobError.message).toContain('relay rejected request');
});

describe('collectHypeLeaderboard fallback', () => {
  test('falls back to InnerTube browse API when HTML feed fetch fails', async () => {
    const requests: Array<{ url: string; method: string; body: string }> = [];
    const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
      const url =
        typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      const method = init?.method ?? 'GET';
      const body = typeof init?.body === 'string' ? init.body : '';
      requests.push({ url, method, body });
      if (url.includes('/feed/hype')) {
        throw ecnReset();
      }
      if (url.includes('/youtubei/v1/browse')) {
        expect(method).toBe('POST');
        const payload = JSON.parse(body) as { browseId: string };
        expect(payload.browseId).toBe('FEhype_leaderboard');
        return new Response(JSON.stringify(browseJson()), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response('unexpected', { status: 404 });
    }) as unknown as typeof fetch;

    const result = await collectHypeLeaderboard(
      fetchImpl,
      { country: 'KR', locale: 'ko', scope: 'overall', includePlaylists: false },
      undefined,
      { retryDelaysMs: [] }
    );
    expect(requests.map((request) => request.url)).toEqual([
      'https://www.youtube.com/feed/hype?gl=KR&hl=ko',
      'https://www.youtube.com/youtubei/v1/browse?prettyPrint=false',
    ]);
    expect(result.entryCount).toBe(1);
    expect(result.boards[0]).toMatchObject({ board: 'overall', topic: null, source: 'shelf' });
    expect(result.boards[0]?.entries[0]?.videoId).toBe('aaaaaaaaaaa');
  });

  test('throws UPSTREAM_ERROR when both HTML and fallback fail', async () => {
    const fetchImpl = (async () => {
      throw ecnReset();
    }) as unknown as typeof fetch;

    let caught: unknown;
    try {
      await collectHypeLeaderboard(
        fetchImpl,
        { country: 'KR', locale: 'ko', scope: 'overall', includePlaylists: false },
        undefined,
        { retryDelaysMs: [] }
      );
    } catch (error) {
      caught = error;
    }
    const jobError = caught as JobError;
    expect(jobError).toBeInstanceOf(JobError);
    expect(jobError.code).toBe('UPSTREAM_ERROR');
    expect(jobError.message).toContain('html + innertube fallback');
  });
});
