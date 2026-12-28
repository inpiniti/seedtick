// Rust 백엔드 렌더 파이프라인 E2E — 실제 FFmpeg로 x1 / repeat / target 모드를 만든다.
use std::path::PathBuf;
use std::sync::Arc;

use kids_music_backend::render::{RenderOptions, RenderPipeline};
use kids_music_backend::store::{AppState, ProjectStore, SettingsStore};
use kids_music_backend::ffmpeg::FfmpegRunner;
use kids_music_backend::gateway::GatewayClient;
use kids_music_backend::types::{ImageAsset, TrackState, TrackStatus};
use std::collections::HashMap;
use std::process::Command;

fn ffmpeg_path() -> Option<PathBuf> {
    let candidate = PathBuf::from("../node_modules/ffmpeg-static/ffmpeg.exe");
    if candidate.is_file() { Some(candidate) } else { None }
}

fn make_tone(ffmpeg: &PathBuf, out: &std::path::Path, freq: u32, seconds: u32) {
    let status = Command::new(ffmpeg)
        .args(["-y", "-hide_banner", "-loglevel", "error", "-f", "lavfi", "-i", &format!("sine=frequency={freq}:duration={seconds}"), "-c:a", "libmp3lame", "-q:a", "6"])
        .arg(out)
        .status()
        .expect("ffmpeg tone");
    assert!(status.success());
}

fn make_png(path: &std::path::Path, color: [u8; 4]) {
    let img = image::RgbaImage::from_pixel(1280, 720, image::Rgba(color));
    img.save(path).unwrap();
}

#[tokio::test]
async fn renders_x1_repeat_and_target() {
    let Some(ffmpeg_bin) = ffmpeg_path() else {
        eprintln!("ffmpeg-static을 찾을 수 없어 건너뜁니다");
        return;
    };
    let tmp = tempfile::tempdir().unwrap();
    let data_dir = tmp.path().join("data");
    let store = ProjectStore::new(&data_dir);
    let project = store.create(Some("렌더 E2E")).unwrap();
    let audio_dir = store.audio_dir(&project.id).unwrap();
    let images_dir = store.images_dir(&project.id).unwrap();
    make_tone(&ffmpeg_bin, &audio_dir.join("a.mp3"), 440, 4);
    make_tone(&ffmpeg_bin, &audio_dir.join("b.mp3"), 550, 4);
    make_png(&images_dir.join("i1.png"), [191, 227, 255, 255]);
    make_png(&images_dir.join("i2.png"), [255, 179, 199, 255]);
    let now = kids_music_backend::store::now_iso();
    store.update(&project.id, |draft| {
        draft.tracks = vec![
            TrackState { id: "t1".into(), index: 0, title_ko: "곡 1".into(), title_en: "A".into(), prompt_en: "p".into(), seconds: 4.0, status: TrackStatus::Done, error: None, seed: None, actual_seconds: Some(4.0), gpu_used_seconds: None, file_name: Some("a.mp3".into()), bpm: Some(120.0), bpm_source: None, first_beat_sec: Some(0.0), created_at: None },
            TrackState { id: "t2".into(), index: 1, title_ko: "곡 2".into(), title_en: "B".into(), prompt_en: "p".into(), seconds: 4.0, status: TrackStatus::Done, error: None, seed: None, actual_seconds: Some(4.0), gpu_used_seconds: None, file_name: Some("b.mp3".into()), bpm: Some(120.0), bpm_source: None, first_beat_sec: Some(0.0), created_at: None },
        ];
        draft.images = vec![
            ImageAsset { id: "i1".into(), file_name: "i1.png".into(), original_name: None, label_ko: "장면 1".into(), prompt_en: String::new(), width: 1280, height: 720, is_thumbnail: true, created_at: now.clone(), clip: None },
            ImageAsset { id: "i2".into(), file_name: "i2.png".into(), original_name: None, label_ko: "장면 2".into(), prompt_en: String::new(), width: 1280, height: 720, is_thumbnail: false, created_at: now.clone(), clip: None },
        ];
        draft.timeline.loop_mode = "repeat".into();
        draft.timeline.repeat_count = 2;
        draft.timeline.beats_per_slide = 4;
        draft.timeline.crossfade_sec = 1.0;
        draft.timeline.overlay_title = "test title".into();
        draft.output.resolution = "720p".into();
        draft.output.encoder = "libx264".into();
        draft.output.crf = 30;
        draft.output.fps = 15;
    });
    let ffmpeg = FfmpegRunner::new(ffmpeg_bin.to_string_lossy().to_string());
    let pipeline = RenderPipeline::new(&store, &ffmpeg);
    let options = RenderOptions { resolution: Some("720p".into()), encoder: Some("libx264".into()), crf: Some(30), bitrate_kbps: None, fps: Some(15), cancel: Arc::new(std::sync::atomic::AtomicBool::new(false)) };
    let result = pipeline.render(&project.id, "render-test", &options, |_s, _p, _m| {}).await.expect("render x1");
    let dur = ffmpeg.probe_duration_sec(&result.output_path).await.unwrap_or(0.0);
    eprintln!("repeat output={:?} size={} dur={:.2}", result.output_path, result.size_bytes, dur);
    assert!(result.size_bytes > 10_000);
    assert!((dur - 14.0).abs() < 0.6, "expected ~14s, got {dur}");

    // target 1분
    store.update(&project.id, |draft| {
        draft.timeline.loop_mode = "target".into();
        draft.timeline.target_minutes = 1;
    });
    let result2 = pipeline.render(&project.id, "render-test-2", &options, |_s, _p, _m| {}).await.expect("render target");
    let dur2 = ffmpeg.probe_duration_sec(&result2.output_path).await.unwrap_or(0.0);
    eprintln!("target output={:?} dur={:.2}", result2.output_path, dur2);
    assert!((dur2 - 60.0).abs() < 0.6, "expected ~60s, got {dur2}");

    // 상태 생성(참조용)
    let _state = AppState { store, settings: SettingsStore::new(&data_dir), bus: Default::default(), gateway: GatewayClient::new("", ""), ffmpeg, env_gateway_url: String::new(), env_gateway_secret: String::new(), music_concurrency: 1, music_running: std::sync::Mutex::new(HashMap::new()), clips_running: std::sync::Mutex::new(HashMap::new()), render_running: std::sync::Mutex::new(HashMap::new()) };
}
