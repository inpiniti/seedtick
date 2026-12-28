// PlannerService — 한국어 테마 한 줄을 받아
// ① ACE Music v1 Flash용 영어 프롬프트 5~10곡
// ② 16:9 키즈 벡터 이미지 영어 프롬프트 5~10장 (+ Gemini 통합 가이드, 썸네일 후보)
// ③ 유튜브 제목·설명·태그·영상 상단 타이틀
// 을 한 번의 텍스트 LLM 호출로 만든다. LLM 실패/파싱 실패 시에도 기본 템플릿으로 항상 결과를 돌려준다.

use serde_json::Value;

use crate::gateway::{ChatCallOptions, ChatMessage, GatewayClient};
use crate::presets::{
    DEFAULT_OVERLAY_TITLE, KIDS_PRESET_LABEL_KO, KIDS_PRESET_PHRASE_KO, SCENE_COUNT_DEFAULT,
    SCENE_COUNT_MAX, SCENE_COUNT_MIN, THEME_SUGGESTIONS, TRACK_COUNT_DEFAULT, TRACK_COUNT_MAX,
    TRACK_COUNT_MIN,
};
use crate::types::{
    AlbumPlan, ImagesPlan, MusicPlan, ScenePlan, TrackPlan, YoutubePlan,
};

pub const MASTER_ART_ANCHOR: &str =
    "Children’s picture-book flat vector illustration, soft pastel palette, rounded shapes, cute friendly characters, clean thick outlines, gentle warm lighting, 16:9 widescreen composition, kept simple for toddlers, generous empty space at the top third for a title overlay, absolutely no text, no letters, no numbers, no watermark, no logos.";

pub const MUSIC_SAFETY_GUIDE: &str =
    "Upbeat, cheerful, bright major-key instrumental background music for 2-year-old toddlers. No vocals, no lyrics, no spoken words. Friendly rhythm instruments such as xylophone, marimba, ukulele, glockenspiel, small hand drum, shaker, pizzicato strings, soft bass. Playful tempo around 100-128 bpm, steady 4/4 beat, clear melody, gentle dynamics, soft highs, no harsh cymbals, no sudden loud sounds, no distortion, loop-friendly ending.";

const SYSTEM_PROMPT: &str = "You are a kids' music producer, children's book illustrator art director, and YouTube channel manager.
You MUST reply with a single valid JSON object only. No markdown code fences, no explanations before or after.";

pub fn normalize_theme(theme_ko: &str) -> String {
    let collapsed = theme_ko.split_whitespace().collect::<Vec<_>>().join(" ");
    if collapsed.is_empty() {
        THEME_SUGGESTIONS[0].to_string()
    } else {
        collapsed.chars().take(200).collect()
    }
}

pub fn build_planner_prompt(theme_ko: &str, track_count: i64, scene_count: i64) -> String {
    format!(
        r#"사용자가 입력한 한국어 테마: "{theme_ko}"
테마 성격: {KIDS_PRESET_PHRASE_KO} ({KIDS_PRESET_LABEL_KO})

이 테마로 만 2세 유튜브 영상(정지 일러스트 5~10장 + BGM 5~10곡 슬라이드쇼)을 자동 제작한다.
아래 JSON 스키마와 정확히 같은 구조로만 응답하라. JSON 외 설명·코드블록 금지.

{{
  "music": {{
    "masterStyleEn": "전체 앨범 공통 사운드 스타일을 영어 한 문단으로 (장르, 악기, 템포, 분위기, no vocals)",
    "tracks": [
      {{ "titleKo": "곡 제목 한글", "titleEn": "곡 제목 영어", "promptEn": "ACE Music용 영어 프롬프트 (악기·리듬·스타일·무보컬, 다른 곡과 악기 조합을 변주)" }}
    ]
  }},
  "images": {{
    "masterArtStyleEn": "전체 일러스트 공통 화풍 앵커를 영어 한 문단으로 (파스텔 플랫 벡터, 둥근 형태, 상단 1/3 여백, NO text)",
    "scenes": [
      {{ "labelKo": "장면 한글 라벨 (짧게)", "promptEn": "장면별 영어 이미지 프롬프트 (그림체 앵커 포함, NO text)", "isThumbnailCandidate": true }}
    ],
    "geminiGuidePrompt": "Gemini에서 첫 장면+화풍을 한 번에 생성할 복사용 영어 프롬프트"
  }},
  "youtube": {{
    "overlayTitle": "영상 상단·썸네일에 넣을 짧은 영문 타이틀 (소문자 2~4단어, 예: cute happy music)",
    "titleCandidates": ["유튜브 제목 후보 1", "유튜브 제목 후보 2", "유튜브 제목 후보 3"],
    "descriptionIntroKo": "유튜브 설명 첫 문단 (한국어 2~3문장, 해요체, 만 2세 아이와 부모 대상)",
    "tags": ["태그1", "태그2", "태그3"],
    "pinnedCommentKo": "고정 댓글 문구 (한국어 한 문장)"
  }}
}}

규칙:
- music.tracks 는 정확히 {track_count}곡. 곡마다 악기 조합과 리듬 변주를 다르게 해서 45분 내내 지루하지 않게 해라.
- music.tracks[*].promptEn 은 반드시 영어만. 길이 40~120 단어, "instrumental", "no vocals" 포함, bpm과 악기, 리듬감, 분위기, 아이 친화적 안전 수칙 포함.
- images.scenes 는 정확히 {scene_count}장. 장면마다 다른 구도·소재(등장 동물/배경/행동).
- images.scenes[*].promptEn 은 반드시 영어만. 장면 설명 + 화풍 앵커("flat vector, pastel, cute, 16:9, no text") 포함.
- isThumbnailCandidate 는 가장 대표성 있는 1~2장만 true.
- youtube.overlayTitle 은 영어 소문자만, 2~4단어.
- youtube.titleCandidates 는 한국어 제목 3개 (만 2세 키즈 감성, 검색 키워드 포함, 각 40자 이하).
- youtube.tags 는 한국어/영어 믹스 8~12개.
- 모든 필드는 비우지 마라.

공통 음악 가이드(참고): {MUSIC_SAFETY_GUIDE}
공통 그림체 가이드(참고): {MASTER_ART_ANCHOR}"#
    )
}

/// LLM 텍스트에서 JSON 객체를 추출한다. 코드블록/앞뒤 설명/후행 쉼표를 관대하게 처리.
pub fn extract_json_object(raw: &str) -> Option<serde_json::Map<String, Value>> {
    let mut text = raw.trim().to_string();
    if let Some(start) = text.find("```") {
        let after = &text[start + 3..];
        let after = after.strip_prefix("json").unwrap_or(after);
        let after = after.trim_start_matches(['\n', '\r']);
        if let Some(end) = after.find("```") {
            text = after[..end].trim().to_string();
        }
    }
    let first = text.find('{')?;
    let last = text.rfind('}')?;
    if last <= first {
        return None;
    }
    let candidate = &text[first..=last];
    if let Ok(Value::Object(map)) = serde_json::from_str::<Value>(candidate) {
        return Some(map);
    }
    // 후행 쉼표 보정 재시도
    let cleaned = remove_trailing_commas(candidate);
    if let Ok(Value::Object(map)) = serde_json::from_str::<Value>(&cleaned) {
        return Some(map);
    }
    None
}

fn remove_trailing_commas(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let chars: Vec<char> = input.chars().collect();
    let mut i = 0;
    while i < chars.len() {
        if chars[i] == ',' {
            let mut j = i + 1;
            while j < chars.len() && chars[j].is_whitespace() {
                j += 1;
            }
            if j < chars.len() && (chars[j] == '}' || chars[j] == ']') {
                i += 1;
                continue;
            }
        }
        out.push(chars[i]);
        i += 1;
    }
    out
}

fn as_record(value: Option<&Value>) -> &serde_json::Map<String, Value> {
    static EMPTY: std::sync::OnceLock<serde_json::Map<String, Value>> = std::sync::OnceLock::new();
    match value {
        Some(Value::Object(map)) => map,
        _ => EMPTY.get_or_init(serde_json::Map::new),
    }
}

fn as_string(value: Option<&Value>) -> String {
    value
        .and_then(|v| v.as_str())
        .map(|s| s.trim().to_string())
        .unwrap_or_default()
}

fn as_string_recursive(value: Option<&Value>) -> String {
    match value {
        Some(Value::String(s)) => s.trim().to_string(),
        Some(Value::Number(n)) => n.to_string(),
        Some(Value::Array(items)) => {
            let parts: Vec<String> = items
                .iter()
                .map(|item| as_string_recursive(Some(item)))
                .filter(|s| !s.is_empty())
                .collect();
            parts.join(", ")
        }
        Some(Value::Object(map)) => {
            for key in ["text", "title", "name", "prompt"] {
                let candidate = as_string(map.get(key));
                if !candidate.is_empty() {
                    return candidate;
                }
            }
            String::new()
        }
        _ => String::new(),
    }
}

fn as_string_array(value: Option<&Value>) -> Vec<String> {
    match value {
        Some(Value::Array(items)) => items
            .iter()
            .map(|item| as_string_recursive(Some(item)))
            .filter(|s| !s.is_empty())
            .collect(),
        _ => Vec::new(),
    }
}

fn is_korean_char(ch: char) -> bool {
    ('\u{AC00}'..='\u{D7A3}').contains(&ch)
}

fn has_korean(text: &str) -> bool {
    text.chars().any(is_korean_char)
}

fn has_latin(text: &str) -> bool {
    let mut run = 0;
    for ch in text.chars() {
        if ch.is_ascii_alphabetic() {
            run += 1;
            if run >= 3 {
                return true;
            }
        } else {
            run = 0;
        }
    }
    false
}

fn strip_korean(text: &str) -> String {
    let stripped: String = text
        .chars()
        .map(|ch| if is_korean_char(ch) { ' ' } else { ch })
        .collect();
    stripped.split_whitespace().collect::<Vec<_>>().join(" ")
}

fn theme_keywords(theme_ko: &str) -> String {
    let stripped: String = theme_ko
        .chars()
        .map(|ch| if ch.is_alphanumeric() || ch.is_whitespace() { ch } else { ' ' })
        .collect();
    let words: Vec<&str> = stripped.split_whitespace().take(4).collect();
    if words.is_empty() {
        "키즈 음악".to_string()
    } else {
        words.join(" ")
    }
}

fn clamp_count(value: Option<i64>, fallback: i64, min: i64, max: i64) -> i64 {
    match value {
        Some(v) => v.clamp(min, max),
        None => fallback.clamp(min, max),
    }
}

fn fallback_tracks(_theme_ko: &str, count: i64) -> Vec<TrackPlan> {
    let keyword = theme_keywords(_theme_ko);
    let instruments: [&[&str]; 10] = [
        &["xylophone", "ukulele", "shaker", "soft bass"],
        &["marimba", "glockenspiel", "hand drum", "pizzicato strings"],
        &["celesta", "acoustic guitar", "tambourine", "soft bass"],
        &["kalimba", "ukulele", "woodblock", "pizzicato strings"],
        &["glockenspiel", "marimba", "bongo drum", "shaker"],
        &["soft piano", "xylophone", "hand drum", "soft bass"],
        &["melodica", "ukulele", "tambourine", "pizzicato strings"],
        &["music box", "glockenspiel", "shaker", "soft bass"],
        &["celesta", "marimba", "woodblock", "soft bass"],
        &["kalimba", "glockenspiel", "bongo drum", "pizzicato strings"],
    ];
    let tempos = [112, 120, 104, 118, 124, 108, 126, 114, 110, 122];
    let moods = [
        "bright and bouncy",
        "playful and cheerful",
        "happy and gentle",
        "lively and silly",
        "warm and sunny",
        "merry and skipping",
        "sweet and twinkling",
        "joyful and dancing",
        "cozy and smiling",
        "sprightly and fun",
    ];
    let titles = [
        "신나는 아침 인사",
        "리듬악기 놀이",
        "폴짝폴짝 행진곡",
        "반짝반짝 음표 춤",
        "동글동글 북 소리",
        "즐거운 숲속 음악회",
        "딸랑딸랑 탬버린",
        "통통통 작은 북",
        "아장아장 댄스",
        "행복한 멜로디",
    ];
    (0..count)
        .map(|index| {
            let i = index as usize;
            let set = instruments[i % instruments.len()];
            let title_ko = if index == 0 {
                format!("{keyword} 음악회")
            } else {
                titles[i % titles.len()].to_string()
            };
            TrackPlan {
                title_ko,
                title_en: format!("Kids Rhythm Song {}", index + 1),
                prompt_en: format!(
                    "{MUSIC_SAFETY_GUIDE} Mood: {}. Tempo: {} bpm. Instruments: {}. Curious perky melody that suits a 2-year-old and stays interesting for the whole track.",
                    moods[i % moods.len()],
                    tempos[i % tempos.len()],
                    set.join(", ")
                ),
            }
        })
        .collect()
}

fn fallback_scenes(theme_ko: &str, count: i64) -> Vec<ScenePlan> {
    let keyword = theme_keywords(theme_ko);
    let subjects = [
        "cute animal friends playing xylophone and ukulele together in a sunny meadow",
        "happy animals marching with small drums and shakers along a winding path",
        "little rabbit and bear dancing with floating music notes under a rainbow",
        "playful birds and squirrels having a tiny concert on a tree stump stage",
        "cute elephant and chick clapping with tambourines near a flower garden",
        "smiling fox and hedgehog playing marimba beside a cozy mushroom house",
        "cheerful ducklings and frog hopping with bongo drums by a calm pond",
        "cute cat and dog shaking maracas in a gentle balloon-filled sky",
        "friendly turtle and mouse ringing bells in a starry night meadow",
        "sweet owl and deer playing glockenspiel around a warm campfire circle",
    ];
    (0..count)
        .map(|index| {
            let i = index as usize;
            ScenePlan {
                label_ko: format!("{}. {} 장면", index + 1, keyword),
                prompt_en: format!("{MASTER_ART_ANCHOR} Scene: {}.", subjects[i % subjects.len()]),
                is_thumbnail_candidate: if index == 0 { Some(true) } else { None },
            }
        })
        .collect()
}

pub fn build_fallback_plan(theme_ko: &str, track_count: i64, scene_count: i64) -> AlbumPlan {
    let keyword = theme_keywords(theme_ko);
    let tracks = fallback_tracks(theme_ko, track_count);
    let scenes = fallback_scenes(theme_ko, scene_count);
    let first_scene_prompt = scenes
        .first()
        .map(|scene| scene.prompt_en.clone())
        .unwrap_or_default();
    let guide = first_scene_prompt
        .replace(MASTER_ART_ANCHOR, "")
        .trim()
        .trim_start_matches("Scene:")
        .trim()
        .to_string();
    let youtube = YoutubePlan {
        overlay_title: DEFAULT_OVERLAY_TITLE.to_string(),
        title_candidates: vec![
            format!("{keyword} | 만 2세 키즈 음악 · 45분 연속 재생"),
            format!("신나는 {keyword} 🎵 만 2세 아기 음악"),
            format!("우리 아기 첫 음악회 | {keyword} BGM"),
        ],
        description_intro_ko: "만 2세 아기와 함께 듣기 좋은 신나고 경쾌한 키즈 음악이에요. 밝고 귀여운 일러스트와 함께 리듬악기 소리가 가득해요. 재생 버튼만 누르면 아기와 즐거운 음악 시간이 시작돼요.".to_string(),
        tags: vec![
            "만2세".into(),
            "키즈음악".into(),
            "아기음악".into(),
            "유아동요".into(),
            "키즈BGM".into(),
            "동요".into(),
            "kids music".into(),
            "baby music".into(),
            "toddler".into(),
            "nursery rhyme".into(),
        ],
        pinned_comment_ko: "오늘도 아기와 함께 즐거운 음악 시간을 보내요 💙 좋아하는 장면을 댓글로 알려 주세요!".to_string(),
    };
    AlbumPlan {
        music: MusicPlan {
            master_style_en: MUSIC_SAFETY_GUIDE.to_string(),
            tracks,
        },
        images: ImagesPlan {
            master_art_style_en: MASTER_ART_ANCHOR.to_string(),
            scenes,
            gemini_guide_prompt: format!("{MASTER_ART_ANCHOR} Scene: {guide}"),
        },
        youtube,
        source: "fallback".into(),
        model: None,
        generated_at: now_iso(),
    }
}

pub fn now_iso() -> String {
    chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true)
}

/// LLM JSON을 AlbumPlan으로 정규화하고 부족한 곡/장면은 템플릿으로 채운다.
pub fn normalize_plan(
    raw: &serde_json::Map<String, Value>,
    theme_ko: &str,
    track_count: i64,
    scene_count: i64,
    model: Option<&str>,
) -> AlbumPlan {
    let fallback = build_fallback_plan(theme_ko, track_count, scene_count);
    let music_raw = as_record(raw.get("music"));
    let images_raw = as_record(raw.get("images"));
    let youtube_raw = as_record(raw.get("youtube"));

    let master_style_en = {
        let value = as_string(music_raw.get("masterStyleEn"));
        if value.is_empty() {
            fallback.music.master_style_en.clone()
        } else {
            value
        }
    };

    let raw_tracks: Vec<TrackPlan> = music_raw
        .get("tracks")
        .and_then(|v| v.as_array())
        .map(|items| {
            items
                .iter()
                .filter_map(|entry| {
                    let record = as_record(Some(entry));
                    let prompt_en = as_string_recursive(record.get("promptEn").or_else(|| record.get("prompt")));
                    if prompt_en.chars().count() < 12 {
                        return None;
                    }
                    let title_ko = as_string_recursive(record.get("titleKo").or_else(|| record.get("title")));
                    let title_en = as_string_recursive(record.get("titleEn"));
                    Some(TrackPlan { title_ko, title_en, prompt_en })
                })
                .collect()
        })
        .unwrap_or_default();

    let mut tracks: Vec<TrackPlan> = Vec::new();
    for i in 0..track_count {
        let fallback_track = &fallback.music.tracks[i as usize];
        let Some(llm) = raw_tracks.get(i as usize) else {
            tracks.push(fallback_track.clone());
            continue;
        };
        let stripped_korean = strip_korean(&llm.prompt_en);
        let prompt_en = if has_latin(&llm.prompt_en) && !has_korean(&llm.prompt_en) {
            llm.prompt_en.clone()
        } else {
            format!("{MUSIC_SAFETY_GUIDE} {stripped_korean}")
        };
        tracks.push(TrackPlan {
            title_ko: if llm.title_ko.is_empty() { fallback_track.title_ko.clone() } else { llm.title_ko.clone() },
            title_en: if llm.title_en.is_empty() { fallback_track.title_en.clone() } else { llm.title_en.clone() },
            prompt_en: if prompt_en.chars().count() >= 24 { prompt_en } else { fallback_track.prompt_en.clone() },
        });
    }

    let master_art_style_en = {
        let value = as_string(images_raw.get("masterArtStyleEn"));
        if value.is_empty() {
            MASTER_ART_ANCHOR.to_string()
        } else {
            value
        }
    };

    let raw_scenes: Vec<ScenePlan> = images_raw
        .get("scenes")
        .and_then(|v| v.as_array())
        .map(|items| {
            items
                .iter()
                .filter_map(|entry| {
                    let record = as_record(Some(entry));
                    let prompt_en = as_string_recursive(record.get("promptEn").or_else(|| record.get("prompt")));
                    if prompt_en.chars().count() < 12 {
                        return None;
                    }
                    let label_ko = as_string_recursive(record.get("labelKo").or_else(|| record.get("label")));
                    let candidate = record.get("isThumbnailCandidate");
                    let is_candidate = matches!(candidate, Some(Value::Bool(true)))
                        || candidate.and_then(|v| v.as_str()) == Some("true");
                    Some(ScenePlan {
                        label_ko,
                        prompt_en,
                        is_thumbnail_candidate: if is_candidate { Some(true) } else { None },
                    })
                })
                .collect()
        })
        .unwrap_or_default();

    let mut scenes: Vec<ScenePlan> = Vec::new();
    for i in 0..scene_count {
        let fallback_scene = &fallback.images.scenes[i as usize];
        let Some(llm) = raw_scenes.get(i as usize) else {
            scenes.push(fallback_scene.clone());
            continue;
        };
        let lower = llm.prompt_en.to_lowercase();
        let has_anchor = ["vector", "pastel", "illustration", "cartoon", "flat"]
            .iter()
            .any(|word| lower.contains(word));
        let prompt_en = if has_korean(&llm.prompt_en) {
            format!("{MASTER_ART_ANCHOR} Scene: {}", strip_korean(&llm.prompt_en))
        } else if has_anchor {
            llm.prompt_en.clone()
        } else {
            format!("{MASTER_ART_ANCHOR} Scene: {}.", llm.prompt_en.trim_end_matches('.'))
        };
        scenes.push(ScenePlan {
            label_ko: if llm.label_ko.is_empty() { fallback_scene.label_ko.clone() } else { llm.label_ko.clone() },
            prompt_en,
            is_thumbnail_candidate: llm.is_thumbnail_candidate,
        });
    }
    if !scenes.is_empty() && !scenes.iter().any(|scene| scene.is_thumbnail_candidate == Some(true)) {
        scenes[0].is_thumbnail_candidate = Some(true);
    }

    let guide = as_string(images_raw.get("geminiGuidePrompt"));
    let gemini_guide_prompt = if !guide.is_empty() && has_latin(&guide) && !has_korean(&guide) {
        guide
    } else {
        let first_prompt = scenes.first().map(|s| s.prompt_en.clone()).unwrap_or_default();
        let cleaned = first_prompt
            .replace(&master_art_style_en, "")
            .trim()
            .trim_start_matches("Scene:")
            .trim()
            .to_string();
        format!("{master_art_style_en} Scene: {cleaned}")
    };

    let overlay_raw = as_string(youtube_raw.get("overlayTitle"));
    let overlay_title = if !overlay_raw.is_empty() && has_latin(&overlay_raw) && !has_korean(&overlay_raw) {
        overlay_raw.chars().take(40).collect()
    } else {
        fallback.youtube.overlay_title.clone()
    };
    let title_candidates = as_string_array(youtube_raw.get("titleCandidates"));
    let titles = if title_candidates.len() == 3 {
        title_candidates
    } else {
        let mut merged = title_candidates;
        for fallback_title in &fallback.youtube.title_candidates {
            if merged.len() >= 3 {
                break;
            }
            merged.push(fallback_title.clone());
        }
        merged.truncate(3);
        merged
    };
    let tags = {
        let parsed = as_string_array(youtube_raw.get("tags"));
        if parsed.len() >= 3 {
            parsed.into_iter().take(16).collect()
        } else {
            fallback.youtube.tags.clone()
        }
    };
    let description_intro_ko = {
        let value = as_string_recursive(youtube_raw.get("descriptionIntroKo"));
        if value.is_empty() { fallback.youtube.description_intro_ko.clone() } else { value }
    };
    let pinned_comment_ko = {
        let value = as_string_recursive(youtube_raw.get("pinnedCommentKo"));
        if value.is_empty() { fallback.youtube.pinned_comment_ko.clone() } else { value }
    };

    AlbumPlan {
        music: MusicPlan { master_style_en, tracks },
        images: ImagesPlan { master_art_style_en, scenes, gemini_guide_prompt },
        youtube: YoutubePlan {
            overlay_title,
            title_candidates: titles,
            description_intro_ko,
            tags,
            pinned_comment_ko,
        },
        source: "llm".into(),
        model: model.map(|m| m.to_string()),
        generated_at: now_iso(),
    }
}

pub struct PlannerService;

impl PlannerService {
    pub async fn plan(
        gateway: &GatewayClient,
        theme_ko: &str,
        track_count: Option<i64>,
        scene_count: Option<i64>,
    ) -> AlbumPlan {
        let theme = normalize_theme(theme_ko);
        let tracks = clamp_count(track_count, TRACK_COUNT_DEFAULT, TRACK_COUNT_MIN, TRACK_COUNT_MAX);
        let scenes = clamp_count(scene_count, SCENE_COUNT_DEFAULT, SCENE_COUNT_MIN, SCENE_COUNT_MAX);
        if !gateway.is_configured() {
            return build_fallback_plan(&theme, tracks, scenes);
        }
        let result = gateway
            .chat(ChatCallOptions {
                messages: vec![
                    ChatMessage { role: "system".into(), content: SYSTEM_PROMPT.to_string() },
                    ChatMessage { role: "user".into(), content: build_planner_prompt(&theme, tracks, scenes) },
                ],
                max_tokens: Some(8000),
                temperature: Some(0.75),
                routing_role: Some("deep-judge".into()),
                stream: true,
                timeout_ms: None,
            })
            .await;
        let Ok(chat) = result else {
            return build_fallback_plan(&theme, tracks, scenes);
        };
        let Some(parsed) = extract_json_object(&chat.content) else {
            return build_fallback_plan(&theme, tracks, scenes);
        };
        let llm_track_count = parsed
            .get("music")
            .and_then(|m| m.get("tracks"))
            .and_then(|t| t.as_array())
            .map(|a| a.len())
            .unwrap_or(0);
        if llm_track_count == 0 {
            let mut fallback = build_fallback_plan(&theme, tracks, scenes);
            fallback.model = Some(chat.model);
            return fallback;
        }
        normalize_plan(&parsed, &theme, tracks, scenes, Some(&chat.model))
    }
}
