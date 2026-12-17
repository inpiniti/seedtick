import { describe, expect, test } from 'bun:test';
import {
  createYoutubeJobs,
  extractJsonVar,
  parseHypeFeedShelves,
  parsePlaylistEntries,
} from '../src/domain/jobs/youtubeJobs.ts';

function shelfItem(videoId: string, title: string, channel: string, channelId: string) {
  return {
    gridVideoRenderer: {
      videoId,
      title: { runs: [{ text: title }] },
      shortBylineText: {
        runs: [
          {
            text: channel,
            navigationEndpoint: { browseEndpoint: { browseId: channelId } },
          },
        ],
      },
      badges: [
        {
          metadataBadgeRenderer: { label: '하이프 순위 1위' },
        },
      ],
    },
  };
}

const feedData = {
  contents: {
    twoColumnBrowseResultsRenderer: {
      tabs: [
        { tabRenderer: { title: '음악 및 팟캐스트', selected: false, content: {} } },
        {
          tabRenderer: {
            title: '하이프',
            selected: true,
            content: {
              sectionListRenderer: {
                contents: [
                  { itemSectionRenderer: { contents: [{ carouselItemRenderer: {} }] } },
                  {
                    itemSectionRenderer: {
                      contents: [
                        {
                          shelfRenderer: {
                            title: { simpleText: 'Top 100' },
                            content: {
                              horizontalListRenderer: {
                                items: [
                                  shelfItem('aaaaaaaaaaa', '전체 1위 영상', '채널A', 'UCaaaaaaaaa'),
                                  shelfItem('bbbbbbbbbbb', '전체 2위 영상', '채널B', 'UCbbbbbbbbb'),
                                ],
                              },
                            },
                            menu: {
                              menuRenderer: {
                                topLevelButtons: [
                                  {
                                    buttonRenderer: {
                                      navigationEndpoint: {
                                        browseEndpoint: { browseId: 'VLOLHtest123' },
                                      },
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
                  {
                    itemSectionRenderer: {
                      contents: [
                        {
                          shelfRenderer: {
                            title: { simpleText: '게임' },
                            content: {
                              horizontalListRenderer: {
                                items: [
                                  shelfItem('ccccccccccc', '게임 영상', '채널C', 'UCccccccccc'),
                                ],
                              },
                            },
                            menu: {
                              menuRenderer: {
                                topLevelButtons: [
                                  {
                                    buttonRenderer: {
                                      navigationEndpoint: {
                                        browseEndpoint: { browseId: 'VLOLHgame123' },
                                      },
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

function lockup(contentId: string, title: string, channel: string, channelId: string) {
  return {
    lockupViewModel: {
      contentId,
      contentImage: {
        thumbnailViewModel: {
          overlays: [
            {
              thumbnailBottomOverlayViewModel: {
                badges: [{ thumbnailBadgeViewModel: { text: '12:34' } }],
              },
            },
          ],
        },
      },
      metadata: {
        lockupMetadataViewModel: {
          title: { content: title },
          metadata: {
            contentMetadataViewModel: {
              metadataRows: [
                {
                  metadataParts: [
                    {
                      text: {
                        content: channel,
                        commandRuns: [
                          {
                            onTap: {
                              innertubeCommand: { browseEndpoint: { browseId: channelId } },
                            },
                          },
                        ],
                      },
                    },
                  ],
                },
                {
                  metadataParts: [
                    { text: { content: '조회수 1만회', accessibilityLabel: '조회수 1만회' } },
                    { text: { content: '3일 전' } },
                  ],
                },
                {
                  badges: [{ badgeViewModel: { badgeText: '하이프 순위 1위' } }],
                },
              ],
            },
          },
        },
      },
    },
  };
}

const playlistData = {
  contents: [
    lockup('aaaaaaaaaaa', '전체 1위 영상', '채널A', 'UCaaaaaaaaa'),
    lockup('ddddddddddd', '전체 3위 영상', '채널D', 'UCddddddddd'),
  ],
};

const watchPlayer = {
  videoDetails: {
    title: '테스트 영상',
    author: '채널A',
    channelId: 'UCaaaaaaaaa',
    lengthSeconds: '754',
    shortDescription: '영상 설명입니다.',
  },
  captions: {
    playerCaptionsTracklistRenderer: {
      captionTracks: [
        {
          languageCode: 'ko',
          kind: 'asr',
          baseUrl: 'https://captions.test/timedtext?v=aaaaaaaaaaa',
        },
      ],
    },
  },
};

function pageHtml(varName: string, data: unknown): string {
  return `<html><script>var ${varName} = ${JSON.stringify(data)};</script></html>`;
}

function fakeFetch(captionOk: boolean): typeof fetch {
  return (async (input: string | URL | Request) => {
    const url =
      typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (url.startsWith('https://captions.test/')) {
      if (!captionOk) return new Response('', { status: 500 });
      return new Response(
        JSON.stringify({ events: [{ segs: [{ utf8: '안녕하세요 ' }, { utf8: '자막입니다.' }] }] }),
        { headers: { 'content-type': 'application/json' } }
      );
    }
    if (url.includes('/feed/hype')) {
      return new Response(pageHtml('ytInitialData', feedData), {
        headers: { 'content-type': 'text/html' },
      });
    }
    if (url.includes('/playlist?list=OLHtest123')) {
      return new Response(pageHtml('ytInitialData', playlistData), {
        headers: { 'content-type': 'text/html' },
      });
    }
    if (url.includes('/playlist?list=')) {
      return new Response(pageHtml('ytInitialData', { contents: [] }), {
        headers: { 'content-type': 'text/html' },
      });
    }
    if (url.includes('/watch?v=')) {
      return new Response(pageHtml('ytInitialPlayerResponse', watchPlayer), {
        headers: { 'content-type': 'text/html' },
      });
    }
    return new Response('not found', { status: 404 });
  }) as typeof fetch;
}

describe('youtube parsers', () => {
  test('extractJsonVar handles braces and semicolons inside strings', () => {
    const html = pageHtml('ytInitialData', { text: 'a{b};c"}d' });
    const parsed = extractJsonVar(html, 'ytInitialData') as { text: string };
    expect(parsed.text).toBe('a{b};c"}d');
  });

  test('parseHypeFeedShelves finds overall and topic shelves with playlist ids', () => {
    const boards = parseHypeFeedShelves(feedData);
    expect(boards.map((board) => [board.board, board.topic, board.playlistId])).toEqual([
      ['overall', null, 'OLHtest123'],
      ['topic', '게임', 'OLHgame123'],
    ]);
    expect(boards[0]?.entries[0]).toMatchObject({
      rank: 1,
      videoId: 'aaaaaaaaaaa',
      title: '전체 1위 영상',
      channelName: '채널A',
      channelId: 'UCaaaaaaaaa',
      badgeLabel: '하이프 순위 1위',
      thumbnailUrl: 'https://i.ytimg.com/vi/aaaaaaaaaaa/hqdefault.jpg',
      watchUrl: 'https://www.youtube.com/watch?v=aaaaaaaaaaa',
    });
  });

  test('parsePlaylistEntries reads lockup metadata rows in order', () => {
    const entries = parsePlaylistEntries(playlistData);
    expect(entries).toHaveLength(2);
    expect(entries[0]).toMatchObject({
      rank: 1,
      videoId: 'aaaaaaaaaaa',
      title: '전체 1위 영상',
      channelName: '채널A',
      channelId: 'UCaaaaaaaaa',
      viewCountText: '조회수 1만회',
      publishedTimeText: '3일 전',
      durationText: '12:34',
      badgeLabel: '하이프 순위 1위',
    });
    expect(entries[1]?.rank).toBe(2);
  });
});

describe('youtube jobs', () => {
  test('hypeLeaderboard prefers playlist entries and falls back to shelf', async () => {
    const jobs = createYoutubeJobs(fakeFetch(true));
    const job = jobs.find((entry) => entry.id === 'youtube.hypeLeaderboard');
    if (!job) throw new Error('youtube.hypeLeaderboard job missing');

    const output = (await job.run({}, {})) as {
      entryCount: number;
      boards: Array<{ board: string; source: string; entries: unknown[] }>;
    };
    expect(output.entryCount).toBe(3);
    expect(output.boards[0]).toMatchObject({ board: 'overall', source: 'playlist' });
    expect(output.boards[0]?.entries).toHaveLength(2);
    // 게임 플레이리스트는 비어 있어 선반 1건으로 폴백
    expect(output.boards[1]).toMatchObject({ board: 'topic', source: 'shelf' });
  });

  test('hypeLeaderboard scope overall skips topics', async () => {
    const jobs = createYoutubeJobs(fakeFetch(true));
    const job = jobs.find((entry) => entry.id === 'youtube.hypeLeaderboard');
    if (!job) throw new Error('youtube.hypeLeaderboard job missing');
    const output = (await job.run({ scope: 'overall', includePlaylists: false }, {})) as {
      boards: unknown[];
    };
    expect(output.boards).toHaveLength(1);
  });

  test('videoTranscript returns captions when available, description otherwise', async () => {
    const withCaptions = createYoutubeJobs(fakeFetch(true)).find(
      (entry) => entry.id === 'youtube.videoTranscript'
    );
    if (!withCaptions) throw new Error('youtube.videoTranscript job missing');
    const captioned = (await withCaptions.run({ videoId: 'aaaaaaaaaaa' }, {})) as {
      source: string;
      captionText: string;
      description: string;
      durationSeconds: number;
    };
    expect(captioned.source).toBe('captions');
    expect(captioned.captionText).toBe('안녕하세요 자막입니다.');
    expect(captioned.durationSeconds).toBe(754);

    const withoutCaptions = createYoutubeJobs(fakeFetch(false)).find(
      (entry) => entry.id === 'youtube.videoTranscript'
    );
    if (!withoutCaptions) throw new Error('youtube.videoTranscript job missing');
    const described = (await withoutCaptions.run({ videoId: 'aaaaaaaaaaa' }, {})) as {
      source: string;
      captionText: string;
      description: string;
    };
    expect(described.source).toBe('description');
    expect(described.captionText).toBe('');
    expect(described.description).toBe('영상 설명입니다.');
  });
});
