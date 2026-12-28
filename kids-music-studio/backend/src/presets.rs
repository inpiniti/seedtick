// 만 2세 키즈 음악·영상 제작 프리셋과 선택지 (src/shared/presets.ts와 동일 값)

pub const KIDS_PRESET_LABEL_KO: &str = "만 2세용 키즈 신나고 경쾌한 BGM";
pub const KIDS_PRESET_PHRASE_KO: &str = "만2세용 키즈 신나고 경쾌한 bgm";
pub const KIDS_PRESET_DESCRIPTION_KO: &str = "만 2세가 듣기 좋은 밝은 장조의 신나고 경쾌한 무보컬 연주 음악이에요. 날카로운 고음과 큰 소리를 피하고 부드러운 리듬 악기를 사용해요.";

pub const DEFAULT_THEME_KO: &str = "숲속 동물들이 리듬악기 치는 신나는 음악";

pub const THEME_SUGGESTIONS: &[&str] = &[
    "숲속 동물들이 리듬악기 치는 신나는 음악",
    "바닷속 친구들과 함께하는 신나는 리듬 여행",
    "동물원에서 만나는 즐거운 악기 소리",
    "구름 위를 날아다니는 반짝반짝 음악회",
    "장난감 친구들과 함께하는 즐거운 놀이 음악",
    "무지개 나라의 신나는 행진곡",
];

pub const TRACK_COUNT_MIN: i64 = 5;
pub const TRACK_COUNT_MAX: i64 = 10;
pub const TRACK_COUNT_DEFAULT: i64 = 6;

pub const SCENE_COUNT_MIN: i64 = 5;
pub const SCENE_COUNT_MAX: i64 = 10;
pub const SCENE_COUNT_DEFAULT: i64 = 6;

pub const MUSIC_SECONDS_MIN: f64 = 10.0;
pub const MUSIC_SECONDS_MAX: f64 = 240.0;
pub const MUSIC_SECONDS_DEFAULT: f64 = 60.0;

pub const BEATS_PER_SLIDE_OPTIONS: &[i64] = &[4, 8, 16, 32];
pub const DEFAULT_BEATS_PER_SLIDE: i64 = 16;
pub const DEFAULT_CROSSFADE_SEC: f64 = 1.5;
pub const END_FADE_OUT_SEC: f64 = 1.8;

pub const TARGET_MINUTE_OPTIONS: &[i64] = &[15, 30, 45, 60];
pub const DEFAULT_TARGET_MINUTES: i64 = 45;
pub const REPEAT_COUNT_MIN: i64 = 1;
pub const REPEAT_COUNT_MAX: i64 = 30;
pub const DEFAULT_REPEAT_COUNT: i64 = 3;

pub const DEFAULT_OVERLAY_TITLE: &str = "cute happy music";

pub fn resolution_size(resolution: &str) -> (u32, u32) {
    match resolution {
        "720p" => (1280, 720),
        _ => (1920, 1080),
    }
}

pub const THUMBNAIL_WIDTH: u32 = 1280;
pub const THUMBNAIL_HEIGHT: u32 = 720;

pub const LOOP_CLIP_SECONDS: f64 = 3.0;
pub const LOOP_CLIP_MIN_SECONDS: f64 = 1.0;
pub const LOOP_CLIP_MAX_SECONDS: f64 = 10.0;

pub const LOOP_CLIP_DEFAULT_PROMPT: &str = "gentle subtle looping animation, the characters bob and play instruments to the rhythm, floating music notes, soft pastel colors, camera stays still, seamless loop, no text";

pub const GEMINI_WEB_URL: &str = "https://gemini.google.com/app";

pub const MAX_IMAGE_UPLOAD_BYTES: usize = 20 * 1024 * 1024;

pub const DEFAULT_GATEWAY_URL: &str = "https://younginpiniti-ai-gateway.hf.space";
pub const DEFAULT_PORT: u16 = 4180;
