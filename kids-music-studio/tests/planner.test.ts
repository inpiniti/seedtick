import { describe, expect, test } from 'bun:test';
import {
  buildFallbackPlan,
  buildPlannerPrompt,
  extractJsonObject,
  normalizePlan,
  normalizeTheme,
  PlannerService,
} from '../src/server/domain/planner/PlannerService.ts';
import { GatewayClient } from '../src/server/domain/gateway/GatewayClient.ts';

describe('planner helpers', () => {
  test('normalizeTheme falls back to a suggestion when blank', () => {
    expect(normalizeTheme('   ')).not.toBe('');
    expect(normalizeTheme('  숲속   동물 ')).toBe('숲속 동물');
  });

  test('buildPlannerPrompt includes Korean theme, preset phrase and counts', () => {
    const prompt = buildPlannerPrompt('숲속 음악회', 7, 8);
    expect(prompt).toContain('숲속 음악회');
    expect(prompt).toContain('만2세용 키즈 신나고 경쾌한 bgm');
    expect(prompt).toContain('정확히 7곡');
    expect(prompt).toContain('정확히 8장');
  });

  test('extractJsonObject tolerates code fences and trailing commas', () => {
    const parsed = extractJsonObject('설명\n```json\n{"a": 1, "b": [1,2,],}\n```');
    expect(parsed).toEqual({ a: 1, b: [1, 2] });
    expect(extractJsonObject('not json')).toBeNull();
  });

  test('normalizePlan fills missing tracks/scenes and strips Korean from English prompts', () => {
    const plan = normalizePlan(
      {
        music: {
          masterStyleEn: 'upbeat kids instrumental',
          tracks: [
            { titleKo: '바다 친구들', titleEn: 'Sea Friends', promptEn: 'cheerful xylophone and ukulele, 120 bpm, no vocals' },
            { titleKo: '한글만', titleEn: 'Korean only', promptEn: '신나는 음악' },
          ],
        },
        images: {
          masterArtStyleEn: 'pastel flat vector',
          scenes: [
            { labelKo: '장면', promptEn: 'cute whale playing xylophone in pastel flat vector, 16:9, no text', isThumbnailCandidate: true },
          ],
        },
        youtube: {
          overlayTitle: 'happy ocean',
          titleCandidates: ['제목1', '제목2', '제목3'],
          descriptionIntroKo: '설명이에요.',
          tags: ['바다', '아기', '음악'],
          pinnedCommentKo: '댓글이에요.',
        },
      },
      '바닷속 음악',
      6,
      6,
      'test/model'
    );
    expect(plan.source).toBe('llm');
    expect(plan.music.tracks).toHaveLength(6);
    expect(plan.music.tracks[0].promptEn).toContain('xylophone');
    expect(plan.images.scenes).toHaveLength(6);
    expect(plan.youtube.overlayTitle).toBe('happy ocean');
    expect(plan.youtube.titleCandidates).toEqual(['제목1', '제목2', '제목3']);
    // 썸네일 후보는 최소 1장 유지
    expect(plan.images.scenes.some((scene) => scene.isThumbnailCandidate)).toBe(true);
    // 영어 필드에 한글이 섞인 프롬프트는 정제된다
    expect(/[\uAC00-\uD7A3]/.test(plan.music.tracks[1].promptEn)).toBe(false);
  });

  test('fallback plan has requested counts and valid English prompts', () => {
    const plan = buildFallbackPlan('무지개 나라', 5, 7);
    expect(plan.source).toBe('fallback');
    expect(plan.music.tracks).toHaveLength(5);
    expect(plan.images.scenes).toHaveLength(7);
    for (const track of plan.music.tracks) {
      expect(track.promptEn.toLowerCase()).toContain('no vocals');
      expect(/[\uAC00-\uD7A3]/.test(track.promptEn)).toBe(false);
    }
    for (const scene of plan.images.scenes) {
      expect(scene.promptEn).toContain('no text');
    }
  });

  test('PlannerService falls back when gateway is not configured', async () => {
    const gateway = new GatewayClient({ baseUrl: 'http://example.invalid', secret: '' });
    const planner = new PlannerService(gateway);
    const plan = await planner.plan({ themeKo: '바다', trackCount: 5, sceneCount: 5 });
    expect(plan.source).toBe('fallback');
    expect(plan.music.tracks).toHaveLength(5);
  });

  test('PlannerService uses LLM JSON when available', async () => {
    const llmPayload = {
      music: {
        masterStyleEn: 'upbeat',
        tracks: Array.from({ length: 5 }, (_, i) => ({
          titleKo: `곡 ${i + 1}`,
          titleEn: `Song ${i + 1}`,
          promptEn: `upbeat xylophone kids instrumental number ${i + 1}, 120 bpm, no vocals`,
        })),
      },
      images: {
        masterArtStyleEn: 'pastel flat vector',
        scenes: Array.from({ length: 5 }, (_, i) => ({
          labelKo: `장면 ${i + 1}`,
          promptEn: `cute scene ${i + 1} in pastel flat vector, 16:9, no text`,
          isThumbnailCandidate: i === 0,
        })),
        geminiGuidePrompt: 'pastel flat vector scene guide, no text',
      },
      youtube: {
        overlayTitle: 'happy kids',
        titleCandidates: ['제목 1', '제목 2', '제목 3'],
        descriptionIntroKo: '설명이에요.',
        tags: ['키즈', '음악', '아기'],
        pinnedCommentKo: '댓글이에요.',
      },
    };
    const fetcher = (async () =>
      Response.json({
        model: 'test/model',
        choices: [{ message: { content: JSON.stringify(llmPayload) } }],
      })) as unknown as typeof fetch;
    const gateway = new GatewayClient({ baseUrl: 'http://gateway.test', secret: 'secret', fetcher });
    const planner = new PlannerService(gateway);
    const plan = await planner.plan({ themeKo: '바다', trackCount: 5, sceneCount: 5 });
    expect(plan.source).toBe('llm');
    expect(plan.model).toBe('test/model');
    expect(plan.music.tracks[0].titleKo).toBe('곡 1');
    expect(plan.youtube.overlayTitle).toBe('happy kids');
  });
});
