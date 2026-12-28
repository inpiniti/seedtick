// 만 2세 키즈 음악·영상 제작 프리셋과 선택지

export const KIDS_PRESET = {
  id: 'age2-upbeat',
  labelKo: '만 2세용 키즈 신나고 경쾌한 BGM',
  /** 플래너 프롬프트에 붙이는 고정 문구 */
  promptPhraseKo: '만2세용 키즈 신나고 경쾌한 bgm',
  descriptionKo:
    '만 2세가 듣기 좋은 밝은 장조의 신나고 경쾌한 무보컬 연주 음악이에요. 날카로운 고음과 큰 소리를 피하고 부드러운 리듬 악기를 사용해요.',
} as const;

export const DEFAULT_THEME_KO = '숲속 동물들이 리듬악기 치는 신나는 음악';

export const THEME_SUGGESTIONS: string[] = [
  '숲속 동물들이 리듬악기 치는 신나는 음악',
  '바닷속 친구들과 함께하는 신나는 리듬 여행',
  '동물원에서 만나는 즐거운 악기 소리',
  '구름 위를 날아다니는 반짝반짝 음악회',
  '장난감 친구들과 함께하는 즐거운 놀이 음악',
  '무지개 나라의 신나는 행진곡',
];

export const TRACK_COUNT_MIN = 5;
export const TRACK_COUNT_MAX = 10;
export const TRACK_COUNT_DEFAULT = 6;

export const SCENE_COUNT_MIN = 5;
export const SCENE_COUNT_MAX = 10;
export const SCENE_COUNT_DEFAULT = 6;

export const MUSIC_SECONDS_MIN = 10;
export const MUSIC_SECONDS_MAX = 240;
export const MUSIC_SECONDS_DEFAULT = 60;
export const MUSIC_SECONDS_OPTIONS = [30, 45, 60, 90, 120, 180, 240];

export const BEATS_PER_SLIDE_OPTIONS = [
  { value: 4, label: '4박 (1마디)' },
  { value: 8, label: '8박 (2마디)' },
  { value: 16, label: '16박 (4마디 · 추천)' },
  { value: 32, label: '32박 (8마디)' },
];

export const DEFAULT_BEATS_PER_SLIDE = 16;
export const DEFAULT_CROSSFADE_SEC = 1.5;
export const END_FADE_OUT_SEC = 1.8;

export const TARGET_MINUTE_OPTIONS = [15, 30, 45, 60];
export const DEFAULT_TARGET_MINUTES = 45;
export const REPEAT_COUNT_MIN = 1;
export const REPEAT_COUNT_MAX = 30;
export const DEFAULT_REPEAT_COUNT = 3;

export const DEFAULT_OVERLAY_TITLE = 'cute happy music';

export const RESOLUTION_PRESETS: Record<'1080p' | '720p', { width: number; height: number }> = {
  '1080p': { width: 1920, height: 1080 },
  '720p': { width: 1280, height: 720 },
};

export const THUMBNAIL_SIZE = { width: 1280, height: 720 } as const;

/** 영상 생성(LTX-2.3 loop) 기본 길이(초) */
export const LOOP_CLIP_SECONDS = 3;
export const LOOP_CLIP_MIN_SECONDS = 1;
export const LOOP_CLIP_MAX_SECONDS = 10;

/** 이미지 → 영상 루프 생성에 쓰는 기본 장면 프롬프트(움직임 최소·루프 고정) */
export const LOOP_CLIP_DEFAULT_PROMPT =
  'gentle subtle looping animation, the characters bob and play instruments to the rhythm, floating music notes, soft pastel colors, camera stays still, seamless loop, no text';

export const GEMINI_WEB_URL = 'https://gemini.google.com/app';

export const MAX_IMAGE_UPLOAD_BYTES = 20 * 1024 * 1024;
