// PlannerService — 한국어 테마 한 줄을 받아
// ① ACE Music v1 Flash용 영어 프롬프트 5~10곡
// ② 16:9 키즈 벡터 이미지 영어 프롬프트 5~10장 (+ Gemini 통합 가이드, 썸네일 후보)
// ③ 유튜브 제목·설명·태그·영상 상단 타이틀
// 을 한 번의 텍스트 LLM 호출로 만든다. LLM 실패/파싱 실패 시에도 기본 템플릿으로 항상 결과를 돌려준다.

import {
  DEFAULT_OVERLAY_TITLE,
  KIDS_PRESET,
  SCENE_COUNT_DEFAULT,
  SCENE_COUNT_MAX,
  SCENE_COUNT_MIN,
  THEME_SUGGESTIONS,
  TRACK_COUNT_DEFAULT,
  TRACK_COUNT_MAX,
  TRACK_COUNT_MIN,
} from '../../../shared/presets.ts';
import type { AlbumPlan, ScenePlan, TrackPlan, YoutubePlan } from '../../../shared/types.ts';
import type { GatewayClient } from '../gateway/GatewayClient.ts';

const MASTER_ART_ANCHOR =
  'Children’s picture-book flat vector illustration, soft pastel palette, rounded shapes, cute friendly characters, clean thick outlines, gentle warm lighting, 16:9 widescreen composition, kept simple for toddlers, generous empty space at the top third for a title overlay, absolutely no text, no letters, no numbers, no watermark, no logos.';

const MUSIC_SAFETY_GUIDE =
  'Upbeat, cheerful, bright major-key instrumental background music for 2-year-old toddlers. No vocals, no lyrics, no spoken words. Friendly rhythm instruments such as xylophone, marimba, ukulele, glockenspiel, small hand drum, shaker, pizzicato strings, soft bass. Playful tempo around 100-128 bpm, steady 4/4 beat, clear melody, gentle dynamics, soft highs, no harsh cymbals, no sudden loud sounds, no distortion, loop-friendly ending.';

const SYSTEM_PROMPT = `You are a kids' music producer, children's book illustrator art director, and YouTube channel manager.
You MUST reply with a single valid JSON object only. No markdown code fences, no explanations before or after.`;

export function normalizeTheme(themeKo: string): string {
  const trimmed = themeKo.trim().replace(/\s+/g, ' ');
  return trimmed.length > 0 ? trimmed.slice(0, 200) : THEME_SUGGESTIONS[0];
}

export function buildPlannerPrompt(
  themeKo: string,
  trackCount: number,
  sceneCount: number
): string {
  return `사용자가 입력한 한국어 테마: "${themeKo}"
테마 성격: ${KIDS_PRESET.promptPhraseKo} (${KIDS_PRESET.labelKo})

이 테마로 만 2세 유튜브 영상(정지 일러스트 5~10장 + BGM 5~10곡 슬라이드쇼)을 자동 제작한다.
아래 JSON 스키마와 정확히 같은 구조로만 응답하라. JSON 외 설명·코드블록 금지.

{
  "music": {
    "masterStyleEn": "전체 앨범 공통 사운드 스타일을 영어 한 문단으로 (장르, 악기, 템포, 분위기, no vocals)",
    "tracks": [
      { "titleKo": "곡 제목 한글", "titleEn": "곡 제목 영어", "promptEn": "ACE Music용 영어 프롬프트 (악기·리듬·스타일·무보컬, 다른 곡과 악기 조합을 변주)" }
    ]
  },
  "images": {
    "masterArtStyleEn": "전체 일러스트 공통 화풍 앵커를 영어 한 문단으로 (파스텔 플랫 벡터, 둥근 형태, 상단 1/3 여백, NO text)",
    "scenes": [
      { "labelKo": "장면 한글 라벨 (짧게)", "promptEn": "장면별 영어 이미지 프롬프트 (그림체 앵커 포함, NO text)", "isThumbnailCandidate": true }
    ],
    "geminiGuidePrompt": "Gemini에서 첫 장면+화풍을 한 번에 생성할 복사용 영어 프롬프트"
  },
  "youtube": {
    "overlayTitle": "영상 상단·썸네일에 넣을 짧은 영문 타이틀 (소문자 2~4단어, 예: cute happy music)",
    "titleCandidates": ["유튜브 제목 후보 1", "유튜브 제목 후보 2", "유튜브 제목 후보 3"],
    "descriptionIntroKo": "유튜브 설명 첫 문단 (한국어 2~3문장, 해요체, 만 2세 아이와 부모 대상)",
    "tags": ["태그1", "태그2", "태그3"],
    "pinnedCommentKo": "고정 댓글 문구 (한국어 한 문장)"
  }
}

규칙:
- music.tracks 는 정확히 ${trackCount}곡. 곡마다 악기 조합과 리듬 변주를 다르게 해서 45분 내내 지루하지 않게 해라.
- music.tracks[*].promptEn 은 반드시 영어만. 길이 40~120 단어, "instrumental", "no vocals" 포함, bpm과 악기, 리듬감, 분위기, 아이 친화적 안전 수칙 포함.
- images.scenes 는 정확히 ${sceneCount}장. 장면마다 다른 구도·소재(등장 동물/배경/행동).
- images.scenes[*].promptEn 은 반드시 영어만. 장면 설명 + 화풍 앵커("flat vector, pastel, cute, 16:9, no text") 포함.
- isThumbnailCandidate 는 가장 대표성 있는 1~2장만 true.
- youtube.overlayTitle 은 영어 소문자만, 2~4단어.
- youtube.titleCandidates 는 한국어 제목 3개 (만 2세 키즈 감성, 검색 키워드 포함, 각 40자 이하).
- youtube.tags 는 한국어/영어 믹스 8~12개.
- 모든 필드는 비우지 마라.

공통 음악 가이드(참고): ${MUSIC_SAFETY_GUIDE}
공통 그림체 가이드(참고): ${MASTER_ART_ANCHOR}`;
}

/** LLM 텍스트에서 JSON 객체를 추출한다. 코드블록/앞뒤 설명/후행 쉼표를 관대하게 처리. */
export function extractJsonObject(raw: string): Record<string, unknown> | null {
  let text = raw.trim();
  const fenceMatch = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenceMatch) text = fenceMatch[1].trim();

  const firstBrace = text.indexOf('{');
  const lastBrace = text.lastIndexOf('}');
  if (firstBrace < 0 || lastBrace <= firstBrace) return null;
  const candidate = text.slice(firstBrace, lastBrace + 1);

  const attempts = [candidate, candidate.replace(/,\s*([}\]])/g, '$1')];
  for (const attempt of attempts) {
    try {
      const parsed = JSON.parse(attempt) as unknown;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      // 다음 후보 시도
    }
  }
  return null;
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function asString(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function asStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.map((item) => asStringRecursive(item)).filter(Boolean);
}

function asStringRecursive(value: unknown): string {
  if (typeof value === 'string') return value.trim();
  if (typeof value === 'number') return String(value);
  if (Array.isArray(value)) return value.map(asStringRecursive).filter(Boolean).join(', ');
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    return (
      asString(record.text) ||
      asString(record.title) ||
      asString(record.name) ||
      asString(record.prompt)
    );
  }
  return '';
}

/** 한국어 테마에서 짧은 키워드를 뽑아 기본 제목에 사용한다. */
function themeKeywords(themeKo: string): string {
  const stripped = themeKo.replace(/[^\p{L}\p{N}\s]/gu, ' ').trim();
  const words = stripped.split(/\s+/).filter(Boolean);
  return words.slice(0, 4).join(' ') || '키즈 음악';
}

function hasKorean(text: string): boolean {
  return /[\uAC00-\uD7A3]/.test(text);
}

function hasLatin(text: string): boolean {
  return /[A-Za-z]{3,}/.test(text);
}

function clampCount(value: number | undefined, fallback: number, min: number, max: number): number {
  const numeric = typeof value === 'number' && Number.isFinite(value) ? Math.round(value) : fallback;
  return Math.min(max, Math.max(min, numeric));
}

function fallbackTracks(themeKo: string, count: number): TrackPlan[] {
  const keyword = themeKeywords(themeKo);
  const instruments = [
    ['xylophone', 'ukulele', 'shaker', 'soft bass'],
    ['marimba', 'glockenspiel', 'hand drum', 'pizzicato strings'],
    ['celesta', 'acoustic guitar', 'tambourine', 'soft bass'],
    ['kalimba', 'ukulele', 'woodblock', 'pizzicato strings'],
    ['glockenspiel', 'marimba', 'bongo drum', 'shaker'],
    ['soft piano', 'xylophone', 'hand drum', 'soft bass'],
    ['melodica', 'ukulele', 'tambourine', 'pizzicato strings'],
    ['music box', 'glockenspiel', 'shaker', 'soft bass'],
    ['celesta', 'marimba', 'woodblock', 'soft bass'],
    ['kalimba', 'glockenspiel', 'bongo drum', 'pizzicato strings'],
  ] as const;
  const tempos = [112, 120, 104, 118, 124, 108, 126, 114, 110, 122];
  const moods = [
    'bright and bouncy',
    'playful and cheerful',
    'happy and gentle',
    'lively and silly',
    'warm and sunny',
    'merry and skipping',
    'sweet and twinkling',
    'joyful and dancing',
    'cozy and smiling',
    'sprightly and fun',
  ];
  const titles = [
    '신나는 아침 인사',
    '리듬악기 놀이',
    '폴짝폴짝 행진곡',
    '반짝반짝 음표 춤',
    '동글동글 북 소리',
    '즐거운 숲속 음악회',
    '딸랑딸랑 탬버린',
    '통통통 작은 북',
    '아장아장 댄스',
    '행복한 멜로디',
  ];
  return Array.from({ length: count }, (_, index) => {
    const set = instruments[index % instruments.length];
    const titleKo = index === 0 ? `${keyword} 음악회` : titles[index % titles.length];
    return {
      titleKo,
      titleEn: `Kids Rhythm Song ${index + 1}`,
      promptEn: `${MUSIC_SAFETY_GUIDE} Mood: ${moods[index % moods.length]}. Tempo: ${tempos[index % tempos.length]} bpm. Instruments: ${set.join(', ')}. Curious perky melody that suits a 2-year-old and stays interesting for the whole track.`,
    };
  });
}

function fallbackScenes(themeKo: string, count: number): ScenePlan[] {
  const keyword = themeKeywords(themeKo);
  const subjects = [
    'cute animal friends playing xylophone and ukulele together in a sunny meadow',
    'happy animals marching with small drums and shakers along a winding path',
    'little rabbit and bear dancing with floating music notes under a rainbow',
    'playful birds and squirrels having a tiny concert on a tree stump stage',
    'cute elephant and chick clapping with tambourines near a flower garden',
    'smiling fox and hedgehog playing marimba beside a cozy mushroom house',
    'cheerful ducklings and frog hopping with bongo drums by a calm pond',
    'cute cat and dog shaking maracas in a gentle balloon-filled sky',
    'friendly turtle and mouse ringing bells in a starry night meadow',
    'sweet owl and deer playing glockenspiel around a warm campfire circle',
  ];
  return Array.from({ length: count }, (_, index) => ({
    labelKo: `${index + 1}. ${keyword} 장면`,
    promptEn: `${MASTER_ART_ANCHOR} Scene: ${subjects[index % subjects.length]}.`,
    isThumbnailCandidate: index === 0,
  }));
}

export function buildFallbackPlan(themeKo: string, trackCount: number, sceneCount: number): AlbumPlan {
  const keyword = themeKeywords(themeKo);
  const tracks = fallbackTracks(themeKo, trackCount);
  const scenes = fallbackScenes(themeKo, sceneCount);
  const youtube: YoutubePlan = {
    overlayTitle: DEFAULT_OVERLAY_TITLE,
    titleCandidates: [
      `${keyword} | 만 2세 키즈 음악 · 45분 연속 재생`,
      `신나는 ${keyword} 🎵 만 2세 아기 음악`,
      `우리 아기 첫 음악회 | ${keyword} BGM`,
    ],
    descriptionIntroKo: `만 2세 아기와 함께 듣기 좋은 신나고 경쾌한 키즈 음악이에요. 밝고 귀여운 일러스트와 함께 리듬악기 소리가 가득해요. 재생 버튼만 누르면 아기와 즐거운 음악 시간이 시작돼요.`,
    tags: ['만2세', '키즈음악', '아기음악', '유아동요', '키즈BGM', '동요', 'kids music', 'baby music', 'toddler', 'nursery rhyme'],
    pinnedCommentKo: `오늘도 아기와 함께 즐거운 음악 시간을 보내요 💙 좋아하는 장면을 댓글로 알려 주세요!`,
  };
  return {
    music: {
      masterStyleEn: MUSIC_SAFETY_GUIDE,
      tracks,
    },
    images: {
      masterArtStyleEn: MASTER_ART_ANCHOR,
      scenes,
      geminiGuidePrompt: `${MASTER_ART_ANCHOR} Scene: ${scenes[0].promptEn.replace(MASTER_ART_ANCHOR, '').replace(/^Scene:\s*/, '').replace(/\.?\s*Theme:.*$/, '')}.`,
    },
    youtube,
    source: 'fallback',
    generatedAt: new Date().toISOString(),
  };
}

/** LLM JSON을 AlbumPlan으로 정규화하고 부족한 곡/장면은 템플릿으로 채운다. */
export function normalizePlan(
  raw: Record<string, unknown>,
  themeKo: string,
  trackCount: number,
  sceneCount: number,
  model?: string
): AlbumPlan {
  const fallback = buildFallbackPlan(themeKo, trackCount, sceneCount);
  const musicRaw = asRecord(raw.music);
  const imagesRaw = asRecord(raw.images);
  const youtubeRaw = asRecord(raw.youtube);

  const masterStyleEn = asString(musicRaw.masterStyleEn) || fallback.music.masterStyleEn;
  const rawTracks = Array.isArray(musicRaw.tracks) ? musicRaw.tracks : [];
  const llmTracks: TrackPlan[] = rawTracks
    .map((entry) => {
      const record = asRecord(entry);
      const promptEn = asStringRecursive(record.promptEn ?? record.prompt);
      const titleKo = asStringRecursive(record.titleKo ?? record.title);
      const titleEn = asStringRecursive(record.titleEn);
      return { titleKo, titleEn, promptEn };
    })
    .filter((track) => track.promptEn.length >= 12);

  const tracks: TrackPlan[] = [];
  for (let i = 0; i < trackCount; i += 1) {
    const llm = llmTracks[i];
    const fallbackTrack = fallback.music.tracks[i];
    if (!llm) {
      tracks.push(fallbackTrack);
      continue;
    }
    // 영어 프롬프트에 한글이 섞였으면 앵커/안전 가이드 + 테마 설명으로 보정한다.
    const strippedKorean = llm.promptEn.replace(/[\uAC00-\uD7A3]+/g, ' ').replace(/\s+/g, ' ').trim();
    const promptEn = hasLatin(llm.promptEn)
      ? hasKorean(llm.promptEn)
        ? `${MUSIC_SAFETY_GUIDE} ${strippedKorean}`
        : llm.promptEn
      : `${MUSIC_SAFETY_GUIDE} ${strippedKorean}`;
    tracks.push({
      titleKo: llm.titleKo || fallbackTrack.titleKo,
      titleEn: llm.titleEn || fallbackTrack.titleEn,
      promptEn: promptEn.length >= 24 ? promptEn : fallbackTrack.promptEn,
    });
  }

  const masterArtStyleEn = asString(imagesRaw.masterArtStyleEn) || MASTER_ART_ANCHOR;
  const rawScenes = Array.isArray(imagesRaw.scenes) ? imagesRaw.scenes : [];
  const llmScenes: ScenePlan[] = rawScenes
    .map((entry) => {
      const record = asRecord(entry);
      const promptEn = asStringRecursive(record.promptEn ?? record.prompt);
      const labelKo = asStringRecursive(record.labelKo ?? record.label);
      const candidate = record.isThumbnailCandidate;
      return {
        labelKo,
        promptEn,
        isThumbnailCandidate: candidate === true || candidate === 'true',
      };
    })
    .filter((scene) => scene.promptEn.length >= 12);

  const scenes: ScenePlan[] = [];
  for (let i = 0; i < sceneCount; i += 1) {
    const llm = llmScenes[i];
    const fallbackScene = fallback.images.scenes[i];
    if (!llm) {
      scenes.push(fallbackScene);
      continue;
    }
    const hasAnchor = /vector|pastel|illustration|cartoon|flat/i.test(llm.promptEn);
    const promptEn = hasKorean(llm.promptEn)
      ? `${MASTER_ART_ANCHOR} Scene: ${llm.promptEn.replace(/[\uAC00-\uD7A3]+/g, '').trim()}`
      : hasAnchor
        ? llm.promptEn
        : `${MASTER_ART_ANCHOR} Scene: ${llm.promptEn.replace(/\.$/, '')}.`;
    scenes.push({
      labelKo: llm.labelKo || fallbackScene.labelKo,
      promptEn,
      isThumbnailCandidate: llm.isThumbnailCandidate,
    });
  }
  // 썸네일 후보가 없으면 첫 장면을 후보로 둔다.
  if (!scenes.some((scene) => scene.isThumbnailCandidate) && scenes.length > 0) {
    scenes[0].isThumbnailCandidate = true;
  }

  const guide = asString(imagesRaw.geminiGuidePrompt);
  const geminiGuidePrompt =
    guide && hasLatin(guide) && !hasKorean(guide)
      ? guide
      : `${masterArtStyleEn} Scene: ${scenes[0].promptEn.replace(masterArtStyleEn, '').replace(/^Scene:\s*/, '').trim()}`;

  const overlayTitleRaw = asString(youtubeRaw.overlayTitle);
  const overlayTitle =
    overlayTitleRaw && hasLatin(overlayTitleRaw) && !hasKorean(overlayTitleRaw)
      ? overlayTitleRaw.slice(0, 40)
      : fallback.youtube.overlayTitle;
  const titleCandidates = asStringArray(youtubeRaw.titleCandidates).slice(0, 3);
  const tags = asStringArray(youtubeRaw.tags).slice(0, 16);
  const descriptionIntroKo = asStringRecursive(youtubeRaw.descriptionIntroKo);
  const pinnedCommentKo = asStringRecursive(youtubeRaw.pinnedCommentKo);

  return {
    music: { masterStyleEn, tracks },
    images: { masterArtStyleEn, scenes, geminiGuidePrompt },
    youtube: {
      overlayTitle,
      titleCandidates:
        titleCandidates.length === 3
          ? titleCandidates
          : [...titleCandidates, ...fallback.youtube.titleCandidates].slice(0, 3),
      descriptionIntroKo: descriptionIntroKo || fallback.youtube.descriptionIntroKo,
      tags: tags.length >= 3 ? tags : fallback.youtube.tags,
      pinnedCommentKo: pinnedCommentKo || fallback.youtube.pinnedCommentKo,
    },
    source: 'llm',
    model,
    generatedAt: new Date().toISOString(),
  };
}

export class PlannerService {
  private readonly gateway: GatewayClient;

  constructor(gateway: GatewayClient) {
    this.gateway = gateway;
  }

  async plan(options: {
    themeKo: string;
    trackCount?: number;
    sceneCount?: number;
    signal?: AbortSignal;
  }): Promise<AlbumPlan> {
    const themeKo = normalizeTheme(options.themeKo);
    const trackCount = clampCount(
      options.trackCount,
      TRACK_COUNT_DEFAULT,
      TRACK_COUNT_MIN,
      TRACK_COUNT_MAX
    );
    const sceneCount = clampCount(
      options.sceneCount,
      SCENE_COUNT_DEFAULT,
      SCENE_COUNT_MIN,
      SCENE_COUNT_MAX
    );

    if (!this.gateway.isConfigured()) {
      return buildFallbackPlan(themeKo, trackCount, sceneCount);
    }

    try {
      const result = await this.gateway.chat({
        messages: [
          { role: 'system', content: SYSTEM_PROMPT },
          { role: 'user', content: buildPlannerPrompt(themeKo, trackCount, sceneCount) },
        ],
        maxTokens: 8000,
        temperature: 0.75,
        routingRole: 'deep-judge',
        stream: true,
        signal: options.signal,
      });
      const parsed = extractJsonObject(result.content);
      if (!parsed) {
        return buildFallbackPlan(themeKo, trackCount, sceneCount);
      }
      const plan = normalizePlan(parsed, themeKo, trackCount, sceneCount, result.model);
      // 트랙/장면이 전부 폴백이면 실패로 보고 source를 fallback으로 표시한다.
      const llmTrackCount = Math.min(
        Array.isArray(asRecord(parsed.music).tracks) ? (asRecord(parsed.music).tracks as unknown[]).length : 0,
        trackCount
      );
      if (llmTrackCount === 0) {
        return { ...buildFallbackPlan(themeKo, trackCount, sceneCount), model: result.model };
      }
      return plan;
    } catch {
      return buildFallbackPlan(themeKo, trackCount, sceneCount);
    }
  }
}
