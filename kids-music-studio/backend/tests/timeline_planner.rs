// 타임라인·기획 로직 단위 테스트 (TS 구현과 같은 규칙인지 확인)
use kids_music_backend::planner::{
    build_fallback_plan, build_planner_prompt, extract_json_object, normalize_plan, normalize_theme,
    PlannerService,
};
use kids_music_backend::timeline::build_timeline;
use kids_music_backend::types::{ImageAsset, TimelineConfig, TrackState, TrackStatus};
use kids_music_backend::gateway::GatewayClient;
use std::sync::Arc;

fn track(id: &str, seconds: f64, bpm: f64) -> TrackState {
    TrackState {
        id: id.into(), index: 0, title_ko: id.into(), title_en: id.into(), prompt_en: "prompt".into(),
        seconds, status: TrackStatus::Done, error: None, seed: None, actual_seconds: Some(seconds),
        gpu_used_seconds: None, file_name: Some(format!("{id}.mp3")), bpm: Some(bpm), bpm_source: None,
        first_beat_sec: Some(0.0), created_at: None,
    }
}

fn image(id: &str) -> ImageAsset {
    ImageAsset { id: id.into(), file_name: format!("{id}.png"), original_name: None, label_ko: id.into(), prompt_en: String::new(), width: 1920, height: 1080, is_thumbnail: false, created_at: "2026-01-01T00:00:00Z".into(), clip: None }
}

#[test]
fn timeline_places_tracks_with_crossfade_and_beat_slides() {
    let timeline = TimelineConfig { beats_per_slide: 4, crossfade_sec: 1.5, ..TimelineConfig::default() };
    let built = build_timeline(&[track("a", 10.0, 120.0), track("b", 12.0, 120.0)], &[image("i1"), image("i2")], &timeline);
    assert_eq!(built.cycle_tracks.len(), 2);
    assert!((built.cycle_tracks[1].start_sec - 8.5).abs() < 1e-3);
    assert!((built.cycle_duration_sec - 20.5).abs() < 1e-3);
    assert_eq!(built.cycles, 1);
    // 120bpm → 0.5초 박, 4박마다 전환: 0, 2, 4, 6, 8, 10, 12, 14, 16, 18, 20 경계
    assert!(built.cycle_slides.len() >= 5);
    assert_eq!(built.cycle_slides[0].image_index, 0);
    assert_eq!(built.cycle_slides[1].image_index, 1);
    assert!((built.cycle_slides[1].start_sec - 2.0).abs() < 1e-3);
}

#[test]
fn timeline_loop_modes() {
    let tracks = vec![track("a", 10.0, 120.0), track("b", 12.0, 120.0)];
    let images = vec![image("i1")];
    let repeat = build_timeline(&tracks, &images, &TimelineConfig { loop_mode: "repeat".into(), repeat_count: 3, ..TimelineConfig::default() });
    assert_eq!(repeat.cycles, 3);
    assert!((repeat.total_duration_sec - 61.5).abs() < 1e-3);
    let target = build_timeline(&tracks, &images, &TimelineConfig { loop_mode: "target".into(), target_minutes: 1, ..TimelineConfig::default() });
    assert_eq!(target.total_duration_sec, 60.0);
    assert_eq!(target.cycles, 3);
    assert_eq!(target.chapters.len(), 6);
}

#[test]
fn planner_fallback_and_normalize() {
    let plan = build_fallback_plan("무지개 나라", 5, 7);
    assert_eq!(plan.source, "fallback");
    assert_eq!(plan.music.tracks.len(), 5);
    assert_eq!(plan.images.scenes.len(), 7);
    for track in &plan.music.tracks {
        assert!(track.prompt_en.to_lowercase().contains("no vocals"));
        assert!(!track.prompt_en.chars().any(|c| ('\u{AC00}'..='\u{D7A3}').contains(&c)));
    }
    assert!(build_planner_prompt("숲속 음악회", 7, 8).contains("정확히 7곡"));

    let raw = extract_json_object("설명\n```json\n{\"a\": 1, \"b\": [1,2,],}\n```").unwrap();
    assert_eq!(raw.get("a").and_then(|v| v.as_i64()), Some(1));

    let mut llm = serde_json::Map::new();
    llm.insert("music".into(), serde_json::json!({
        "masterStyleEn": "upbeat",
        "tracks": [{"titleKo":"바다","titleEn":"Sea","promptEn":"cheerful xylophone and ukulele, 120 bpm, no vocals"}]
    }));
    llm.insert("images".into(), serde_json::json!({
        "masterArtStyleEn": "pastel flat vector",
        "scenes": [{"labelKo":"장면","promptEn":"cute whale playing xylophone in pastel flat vector, 16:9, no text","isThumbnailCandidate": true}]
    }));
    llm.insert("youtube".into(), serde_json::json!({
        "overlayTitle": "happy ocean", "titleCandidates": ["제목1","제목2","제목3"],
        "descriptionIntroKo": "설명이에요.", "tags": ["바다","아기","음악"], "pinnedCommentKo": "댓글이에요."
    }));
    let normalized = normalize_plan(&llm, "바닷속 음악", 6, 6, Some("test/model"));
    assert_eq!(normalized.source, "llm");
    assert_eq!(normalized.music.tracks.len(), 6);
    assert_eq!(normalized.images.scenes.len(), 6);
    assert_eq!(normalized.youtube.overlay_title, "happy ocean");
    assert!(normalized.images.scenes.iter().any(|s| s.is_thumbnail_candidate == Some(true)));
    assert_eq!(normalize_theme("  숲속   동물 "), "숲속 동물");
}

#[tokio::test]
async fn planner_service_falls_back_without_gateway() {
    let gateway = GatewayClient::new("http://example.invalid", "");
    let plan = PlannerService::plan(&gateway, "바다", Some(5), Some(5)).await;
    assert_eq!(plan.source, "fallback");
    assert_eq!(plan.music.tracks.len(), 5);
    let _ = Arc::new(());
}
