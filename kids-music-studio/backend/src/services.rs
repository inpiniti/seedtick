// 백그라운드 작업 서비스 — 음악 배치 생성, 이미지 관리, 루프 클립, 렌더 매니저.
// TS의 MusicService / ImageService / LoopClipService / RenderManager를 Rust로 옮긴 것.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;

use base64::Engine;

use crate::gateway::{GatewayError, MusicCallRequest, MusicCallResult, VideoLoopRequest};
use crate::imaging::render_thumbnail_png;
use crate::presets::{
    LOOP_CLIP_DEFAULT_PROMPT, LOOP_CLIP_MAX_SECONDS, LOOP_CLIP_MIN_SECONDS, LOOP_CLIP_SECONDS,
    MAX_IMAGE_UPLOAD_BYTES, MUSIC_SECONDS_DEFAULT, MUSIC_SECONDS_MAX, MUSIC_SECONDS_MIN,
};
use crate::render::{RenderOptions, RenderPipeline};
use crate::store::{now_iso, random_hex, AppState, StoreError};
use crate::tempo::detect_tempo_from_file;
use crate::timeline::build_timeline;
use crate::types::{
    AlbumPlan, ImageAsset, LoopClip, Project, RenderJob, TrackState, TrackStatus,
};

use crate::youtube::{build_upload_pack_text, build_youtube_pack};

// ---------------------------------------------------------------------------
// 음악 배치 생성
// ---------------------------------------------------------------------------

pub struct MusicGenerateOptions {
    pub track_ids: Option<Vec<String>>,
    pub seconds: Option<f64>,
    pub concurrency: Option<usize>,
    pub regenerate: bool,
}

pub struct MusicStartResult {
    pub started: bool,
    pub track_ids: Vec<String>,
    pub message: Option<String>,
}

pub fn clamp_seconds(seconds: f64) -> f64 {
    if seconds.is_finite() {
        seconds.round().clamp(MUSIC_SECONDS_MIN, MUSIC_SECONDS_MAX)
    } else {
        MUSIC_SECONDS_DEFAULT
    }
}

fn extension_for(content_type: &str) -> &'static str {
    let lower = content_type.to_lowercase();
    if lower.contains("wav") {
        "wav"
    } else if lower.contains("ogg") || lower.contains("opus") {
        "ogg"
    } else if lower.contains("flac") {
        "flac"
    } else if lower.contains("mp4") || lower.contains("m4a") {
        "m4a"
    } else {
        "mp3"
    }
}

pub fn start_music_batch(
    state: Arc<AppState>,
    project_id: &str,
    options: MusicGenerateOptions,
) -> Result<MusicStartResult, String> {
    {
        let running = state.music_running.lock().unwrap();
        if running.contains_key(project_id) {
            return Ok(MusicStartResult {
                started: false,
                track_ids: vec![],
                message: Some("이미 음악을 만들고 있어요. 끝나면 다시 시도해 주세요.".into()),
            });
        }
    }
    let project = state
        .store
        .load(project_id)
        .map_err(|e| e.to_string())?;
    if project.tracks.is_empty() {
        return Ok(MusicStartResult {
            started: false,
            track_ids: vec![],
            message: Some("먼저 기획을 만들어 곡 목록을 준비해 주세요.".into()),
        });
    }

    let seconds = clamp_seconds(
        options
            .seconds
            .or_else(|| project.tracks.first().map(|t| t.seconds))
            .unwrap_or(MUSIC_SECONDS_DEFAULT),
    );
    let requested_ids: Option<std::collections::HashSet<String>> = options
        .track_ids
        .as_ref()
        .filter(|ids| !ids.is_empty())
        .map(|ids| ids.iter().cloned().collect());
    let concurrency = options.concurrency.unwrap_or(1).clamp(1, 3);

    let targets: Vec<String> = project
        .tracks
        .iter()
        .filter(|track| {
            if let Some(ids) = &requested_ids {
                if !ids.contains(&track.id) {
                    return false;
                }
            }
            if options.regenerate {
                return true;
            }
            track.status != TrackStatus::Done
        })
        .map(|track| track.id.clone())
        .collect();

    if targets.is_empty() {
        return Ok(MusicStartResult {
            started: false,
            track_ids: vec![],
            message: Some("새로 만들 곡이 없어요. 완료된 곡은 다시 만들기로 새로 생성할 수 있어요.".into()),
        });
    }

    let cancel = Arc::new(AtomicBool::new(false));
    state
        .music_running
        .lock()
        .unwrap()
        .insert(project_id.to_string(), cancel.clone());

    // 대상 곡 상태를 queued로 초기화
    let target_set: std::collections::HashSet<String> = targets.iter().cloned().collect();
    {
        let lock = state.store.project_lock(project_id);
        let _guard = lock.lock().unwrap();
        if let Ok(mut project) = state.store.load(project_id) {
            for track in project.tracks.iter_mut() {
                if !target_set.contains(&track.id) {
                    continue;
                }
                track.status = TrackStatus::Queued;
                track.error = None;
                track.seconds = seconds;
                if options.regenerate {
                    track.seed = None;
                    track.actual_seconds = None;
                    track.bpm = None;
                    track.bpm_source = None;
                    track.first_beat_sec = None;
                    track.gpu_used_seconds = None;
                    track.file_name = None;
                }
            }
            let _ = state.store.save(&project);
        }
    }
    state.emit_project(project_id);

    // 백그라운드 실행
    let state_clone = state.clone();
    let project_id_owned = project_id.to_string();
    let track_ids = targets.clone();
    tokio::spawn(async move {
        let state = state_clone;
        let pid = project_id_owned;
        let queue = Arc::new(std::sync::Mutex::new(std::collections::VecDeque::from(track_ids.clone())));
        let worker_count = concurrency.min(track_ids.len()).max(1);
        let mut handles = Vec::new();
        for _ in 0..worker_count {
            let state = state.clone();
            let pid = pid.clone();
            let cancel = cancel.clone();
            let queue = queue.clone();
            handles.push(tokio::spawn(async move {
                loop {
                    if cancel.load(Ordering::Relaxed) {
                        return;
                    }
                    let next = queue.lock().unwrap().pop_front();
                    let Some(track_id) = next else { return };
                    generate_one_track(&state, &pid, &track_id, seconds, &cancel).await;
                }
            }));
        }
        for handle in handles {
            let _ = handle.await;
        }
        state.music_running.lock().unwrap().remove(&pid);
        state.emit_project(&pid);
    });

    Ok(MusicStartResult {
        started: true,
        track_ids: targets,
        message: None,
    })
}

async fn generate_one_track(
    state: &Arc<AppState>,
    project_id: &str,
    track_id: &str,
    seconds: f64,
    cancel: &Arc<AtomicBool>,
) {
    let Ok(project) = state.store.load(project_id) else {
        return;
    };
    let Some(track) = project.tracks.iter().find(|t| t.id == track_id) else {
        return;
    };
    let prompt_en = track.prompt_en.clone();
    let seed = track.seed;
    let index = track.index;

    if let Err(error) = state.store.update(project_id, |draft| {
        if let Some(target) = draft.tracks.iter_mut().find(|t| t.id == track_id) {
            target.status = TrackStatus::Generating;
            target.error = None;
        }
    }) {
        log_line(&format!("track update failed: {error}"));
        return;
    }
    state.emit_project(project_id);

    let result = generate_music_with_retry(
        state,
        MusicCallRequest {
            prompt: prompt_en,
            seconds,
            seed,
        },
        cancel,
    )
    .await;

    match result {
        Ok(music) => {
            let extension = extension_for(&music.content_type);
            let file_name = format!("track-{:02}-{}.{}", index + 1, random_hex(3), extension);
            let Ok(audio_dir) = state.store.audio_dir(project_id) else {
                return;
            };
            let file_path = audio_dir.join(&file_name);
            if let Err(error) = tokio::fs::write(&file_path, &music.audio).await {
                log_line(&format!("audio save failed: {error}"));
                return;
            }
            let tempo = detect_tempo_from_file(&state.ffmpeg, &file_path).await;
            let _ = state.store.update(project_id, |draft| {
                if let Some(target) = draft.tracks.iter_mut().find(|t| t.id == track_id) {
                    target.status = TrackStatus::Done;
                    target.error = None;
                    target.file_name = Some(file_name);
                    target.actual_seconds = Some(music.actual_seconds.unwrap_or(seconds));
                    target.seed = music.seed;
                    target.gpu_used_seconds = music.gpu_used_seconds;
                    if let Some(t) = tempo {
                        if target.bpm_source.as_deref() != Some("manual") {
                            target.bpm = Some(t.bpm);
                            target.bpm_source = Some("auto".into());
                            target.first_beat_sec = Some(t.first_beat_sec);
                        }
                    }
                    target.created_at = Some(now_iso());
                }
            });
            state.emit_project(project_id);
        }
        Err(error) => {
            let message = if cancel.load(Ordering::Relaxed) {
                "생성을 취소했어요.".to_string()
            } else {
                error.message
            };
            let _ = state.store.update(project_id, |draft| {
                if let Some(target) = draft.tracks.iter_mut().find(|t| t.id == track_id) {
                    target.status = TrackStatus::Error;
                    target.error = Some(message);
                }
            });
            state.emit_project(project_id);
        }
    }
}

/// 게이트웨이 앞단 프록시의 일시적 502/503/504·네트워크 오류 시 곡을 바로 실패 처리하지 않고
/// 짧은 백오프로 다시 시도한다(첫 대기 2초, 두 번째 6초 → 최대 3회 시도).
const MUSIC_RETRY_DELAYS_MS: [u64; 2] = [2_000, 6_000];

/// 취소 플래그를 확인하며 대기한다. 대기 중 취소되면 true를 돌려준다.
async fn sleep_or_cancel(ms: u64, cancel: &Arc<AtomicBool>) -> bool {
    let deadline = tokio::time::Instant::now() + std::time::Duration::from_millis(ms);
    loop {
        if cancel.load(Ordering::Relaxed) {
            return true;
        }
        let now = tokio::time::Instant::now();
        if now >= deadline {
            return false;
        }
        let step = (deadline - now).min(std::time::Duration::from_millis(200));
        tokio::time::sleep(step).await;
    }
}

async fn generate_music_with_retry(
    state: &Arc<AppState>,
    request: MusicCallRequest,
    cancel: &Arc<AtomicBool>,
) -> Result<MusicCallResult, GatewayError> {
    let mut attempt = 0usize;
    loop {
        match state.gateway.generate_music(request.clone()).await {
            Ok(music) => return Ok(music),
            Err(error) => {
                let can_retry = attempt < MUSIC_RETRY_DELAYS_MS.len()
                    && error.is_transient()
                    && !cancel.load(Ordering::Relaxed);
                if !can_retry {
                    return Err(error);
                }
                let delay = MUSIC_RETRY_DELAYS_MS[attempt];
                attempt += 1;
                log_line(&format!(
                    "music generation transient failure (retry {attempt} in {delay}ms): {error}"
                ));
                if sleep_or_cancel(delay, cancel).await {
                    return Err(GatewayError::new("생성을 취소했어요.", 499, "CANCELLED"));
                }
            }
        }
    }
}

pub fn log_line(message: &str) {
    eprintln!("[kids-music-studio] {message}");
}

#[cfg(test)]
mod retry_tests {
    use super::*;

    #[tokio::test]
    async fn retry_wait_returns_immediately_when_cancelled() {
        let cancel = Arc::new(AtomicBool::new(true));
        let started = std::time::Instant::now();
        assert!(sleep_or_cancel(5_000, &cancel).await);
        assert!(started.elapsed() < std::time::Duration::from_millis(500));
    }

    #[tokio::test]
    async fn retry_wait_finishes_after_delay_without_cancel() {
        let cancel = Arc::new(AtomicBool::new(false));
        let started = std::time::Instant::now();
        assert!(!sleep_or_cancel(20, &cancel).await);
        assert!(started.elapsed() >= std::time::Duration::from_millis(15));
    }
}

pub fn update_track(
    state: &Arc<AppState>,
    project_id: &str,
    track_id: &str,
    patch: &serde_json::Value,
) -> Result<Option<TrackState>, String> {
    let mut updated: Option<TrackState> = None;
    let result = state.store.update(project_id, |draft| {
        let Some(target) = draft.tracks.iter_mut().find(|t| t.id == track_id) else {
            return;
        };
        if let Some(title) = patch.get("titleKo").and_then(|v| v.as_str()) {
            if !title.trim().is_empty() {
                target.title_ko = title.trim().to_string();
            }
        }
        if let Some(title) = patch.get("titleEn").and_then(|v| v.as_str()) {
            target.title_en = title.trim().to_string();
        }
        if let Some(prompt) = patch.get("promptEn").and_then(|v| v.as_str()) {
            if !prompt.trim().is_empty() {
                target.prompt_en = prompt.trim().to_string();
            }
        }
        if let Some(seconds) = patch.get("seconds").and_then(|v| v.as_f64()) {
            target.seconds = clamp_seconds(seconds);
        }
        if let Some(bpm) = patch.get("bpm") {
            if bpm.is_null() {
                target.bpm = None;
                target.bpm_source = None;
            } else if let Some(value) = bpm.as_f64() {
                if value.is_finite() && (40.0..=220.0).contains(&value) {
                    target.bpm = Some((value * 10.0).round() / 10.0);
                    target.bpm_source = Some("manual".into());
                }
            }
        }
        if let Some(first) = patch.get("firstBeatSec").and_then(|v| v.as_f64()) {
            if first.is_finite() {
                target.first_beat_sec = Some(first.max(0.0));
            }
        }
        if let Some(seed) = patch.get("seed").and_then(|v| v.as_f64()) {
            if seed.is_finite() {
                target.seed = Some(seed.floor());
            }
        }
        updated = Some(target.clone());
    });
    result.map_err(|e| e.to_string())?;
    state.emit_project(project_id);
    Ok(updated)
}

pub fn reorder_tracks(state: &Arc<AppState>, project_id: &str, order: &[String]) -> Result<(), String> {
    state
        .store
        .update(project_id, |draft| {
            let mut next: Vec<TrackState> = Vec::new();
            for id in order {
                if let Some(track) = draft.tracks.iter().find(|t| &t.id == id) {
                    if !next.iter().any(|t| t.id == track.id) {
                        next.push(track.clone());
                    }
                }
            }
            for track in &draft.tracks {
                if !next.iter().any(|t| t.id == track.id) {
                    next.push(track.clone());
                }
            }
            draft.tracks = next
                .into_iter()
                .enumerate()
                .map(|(index, mut track)| {
                    track.index = index as i64;
                    track
                })
                .collect();
        })
        .map_err(|e| e.to_string())?;
    state.emit_project(project_id);
    Ok(())
}

pub fn remove_track(state: &Arc<AppState>, project_id: &str, track_id: &str) -> Result<bool, String> {
    let mut removed = false;
    state
        .store
        .update(project_id, |draft| {
            let before = draft.tracks.len();
            draft.tracks.retain(|t| t.id != track_id);
            for (index, track) in draft.tracks.iter_mut().enumerate() {
                track.index = index as i64;
            }
            draft.timeline.selected_track_ids.retain(|id| id != track_id);
            removed = draft.tracks.len() != before;
        })
        .map_err(|e| e.to_string())?;
    if removed {
        state.emit_project(project_id);
    }
    Ok(removed)
}

// ---------------------------------------------------------------------------
// 이미지 관리
// ---------------------------------------------------------------------------

pub struct SaveImageInput {
    pub bytes: Vec<u8>,
    pub original_name: Option<String>,
    pub label_ko: Option<String>,
    pub prompt_en: Option<String>,
    pub mime_type: Option<String>,
}

pub struct SaveImageResult {
    pub image: Option<ImageAsset>,
    pub skipped: bool,
    pub reason: Option<String>,
}

fn detect_extension(bytes: &[u8], mime_type: Option<&str>) -> Option<&'static str> {
    if bytes.len() >= 8 && bytes[0] == 0x89 && bytes[1] == 0x50 && bytes[2] == 0x4e && bytes[3] == 0x47 {
        return Some("png");
    }
    if bytes.len() >= 3 && bytes[0] == 0xff && bytes[1] == 0xd8 && bytes[2] == 0xff {
        return Some("jpg");
    }
    if bytes.len() >= 12
        && &bytes[0..4] == b"RIFF"
        && &bytes[8..12] == b"WEBP"
    {
        return Some("webp");
    }
    if bytes.len() >= 6 && &bytes[0..3] == b"GIF" {
        return Some("gif");
    }
    if bytes.len() >= 2 && bytes[0] == 0x42 && bytes[1] == 0x4d {
        return Some("bmp");
    }
    if let Some(mime) = mime_type {
        let subtype = mime.split('/').nth(1).unwrap_or("").to_lowercase();
        match subtype.as_str() {
            "png" => Some("png"),
            "jpg" | "jpeg" => Some("jpg"),
            "webp" => Some("webp"),
            "gif" => Some("gif"),
            "bmp" => Some("bmp"),
            _ => None,
        }
    } else {
        None
    }
}

pub fn mime_for_extension(ext: &str) -> &'static str {
    match ext.to_lowercase().as_str() {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "webp" => "image/webp",
        "gif" => "image/gif",
        "bmp" => "image/bmp",
        _ => "image/png",
    }
}

pub fn add_image(
    state: &Arc<AppState>,
    project_id: &str,
    input: SaveImageInput,
) -> Result<SaveImageResult, String> {
    if input.bytes.is_empty() {
        return Ok(SaveImageResult { image: None, skipped: true, reason: Some("빈 이미지 파일이에요.".into()) });
    }
    if input.bytes.len() > MAX_IMAGE_UPLOAD_BYTES {
        return Ok(SaveImageResult {
            image: None,
            skipped: true,
            reason: Some("이미지는 20MB 이하만 올릴 수 있어요.".into()),
        });
    }
    let Some(extension) = detect_extension(&input.bytes, input.mime_type.as_deref()) else {
        return Ok(SaveImageResult {
            image: None,
            skipped: true,
            reason: Some("PNG, JPEG, WebP 이미지 파일만 올릴 수 있어요.".into()),
        });
    };
    let Some((width, height)) = crate::imaging::read_image_size(&input.bytes) else {
        return Ok(SaveImageResult {
            image: None,
            skipped: true,
            reason: Some("이미지를 읽을 수 없어요.".into()),
        });
    };
    let project = state.store.load(project_id).map_err(|e| e.to_string())?;
    let index = project.images.len();
    let file_name = format!("scene-{:02}-{}.{extension}", index + 1, random_hex(3));
    let images_dir = state.store.images_dir(project_id)?;
    std::fs::write(images_dir.join(&file_name), &input.bytes).map_err(|e| e.to_string())?;
    let asset = ImageAsset {
        id: format!("image-{}-{}", index + 1, random_hex(3)),
        file_name,
        original_name: input.original_name,
        label_ko: input.label_ko.map(|v| v.trim().to_string()).filter(|v| !v.is_empty()).unwrap_or_else(|| format!("장면 {}", index + 1)),
        prompt_en: input.prompt_en.map(|v| v.trim().to_string()).unwrap_or_default(),
        width,
        height,
        is_thumbnail: index == 0 && !project.images.iter().any(|image| image.is_thumbnail),
        created_at: now_iso(),
        clip: None,
    };
    state
        .store
        .update(project_id, |draft| {
            draft.images.push(asset.clone());
        })
        .map_err(|e| e.to_string())?;
    state.emit_project(project_id);
    Ok(SaveImageResult { image: Some(asset), skipped: false, reason: None })
}

pub fn remove_image(state: &Arc<AppState>, project_id: &str, image_id: &str) -> Result<bool, String> {
    let mut removed: Option<ImageAsset> = None;
    state
        .store
        .update(project_id, |draft| {
            if let Some(pos) = draft.images.iter().position(|image| image.id == image_id) {
                let target = draft.images.remove(pos);
                if target.is_thumbnail && !draft.images.is_empty() {
                    draft.images[0].is_thumbnail = true;
                }
                removed = Some(target);
            }
        })
        .map_err(|e| e.to_string())?;
    let Some(asset) = removed else {
        return Ok(false);
    };
    if let Ok(path) = state.store.resolve_file(project_id, "images", &asset.file_name) {
        let _ = std::fs::remove_file(path);
    }
    if let Some(clip) = &asset.clip {
        if !clip.file_name.is_empty() {
            if let Ok(path) = state.store.resolve_file(project_id, "clips", &clip.file_name) {
                let _ = std::fs::remove_file(path);
            }
        }
    }
    state.emit_project(project_id);
    Ok(true)
}

pub fn update_image(
    state: &Arc<AppState>,
    project_id: &str,
    image_id: &str,
    label_ko: Option<&str>,
    prompt_en: Option<&str>,
    is_thumbnail: Option<bool>,
) -> Result<Option<ImageAsset>, String> {
    let mut updated: Option<ImageAsset> = None;
    state
        .store
        .update(project_id, |draft| {
            if is_thumbnail == Some(true) {
                for image in draft.images.iter_mut() {
                    image.is_thumbnail = image.id == image_id;
                }
            }
            if let Some(target) = draft.images.iter_mut().find(|image| image.id == image_id) {
                if let Some(label) = label_ko {
                    let trimmed = label.trim();
                    if !trimmed.is_empty() {
                        target.label_ko = trimmed.to_string();
                    }
                }
                if let Some(prompt) = prompt_en {
                    target.prompt_en = prompt.trim().to_string();
                }
                updated = Some(target.clone());
            }
        })
        .map_err(|e| e.to_string())?;
    state.emit_project(project_id);
    Ok(updated)
}

pub fn reorder_images(state: &Arc<AppState>, project_id: &str, order: &[String]) -> Result<(), String> {
    state
        .store
        .update(project_id, |draft| {
            let mut next: Vec<ImageAsset> = Vec::new();
            for id in order {
                if let Some(image) = draft.images.iter().find(|i| &i.id == id) {
                    if !next.iter().any(|i| i.id == image.id) {
                        next.push(image.clone());
                    }
                }
            }
            for image in &draft.images {
                if !next.iter().any(|i| i.id == image.id) {
                    next.push(image.clone());
                }
            }
            draft.images = next;
        })
        .map_err(|e| e.to_string())?;
    state.emit_project(project_id);
    Ok(())
}

// ---------------------------------------------------------------------------
// Phase 5 루프 클립
// ---------------------------------------------------------------------------

pub fn clamp_clip_seconds(seconds: f64) -> f64 {
    if seconds.is_finite() {
        seconds.round().clamp(LOOP_CLIP_MIN_SECONDS, LOOP_CLIP_MAX_SECONDS)
    } else {
        LOOP_CLIP_SECONDS
    }
}

pub fn start_loop_clip(
    state: &Arc<AppState>,
    project_id: &str,
    image_id: &str,
    prompt_en: Option<&str>,
    seconds: Option<f64>,
    seed: Option<f64>,
) -> Result<Result<(), String>, String> {
    let key = format!("{project_id}:{image_id}");
    {
        let running = state.clips_running.lock().unwrap();
        if running.contains_key(&key) {
            return Ok(Err("이미 이 이미지로 루프 영상을 만들고 있어요.".into()));
        }
    }
    let project = state.store.load(project_id).map_err(|e| e.to_string())?;
    let Some(image) = project.images.iter().find(|i| i.id == image_id) else {
        return Ok(Err("이미지를 찾을 수 없어요.".into()));
    };
    let seconds = clamp_clip_seconds(seconds.unwrap_or(LOOP_CLIP_SECONDS));
    let prompt = prompt_en
        .map(|v| v.trim().to_string())
        .filter(|v| !v.is_empty())
        .unwrap_or_else(|| LOOP_CLIP_DEFAULT_PROMPT.to_string());
    let prompt: String = prompt.chars().take(1800).collect();
    let file_name = image.file_name.clone();

    let cancel = Arc::new(AtomicBool::new(false));
    state.clips_running.lock().unwrap().insert(key.clone(), cancel.clone());

    let _ = set_clip(
        state,
        project_id,
        image_id,
        Some(LoopClip {
            file_name: String::new(),
            status: "generating".into(),
            seconds,
            prompt_en: prompt.clone(),
            seed: None,
            error: None,
            width: None,
            height: None,
            created_at: now_iso(),
        }),
    );

    let state_clone = state.clone();
    let project_id_owned = project_id.to_string();
    let image_id_owned = image_id.to_string();
    tokio::spawn(async move {
        let state = state_clone;
        let result = run_loop_clip(&state, &project_id_owned, &image_id_owned, &file_name, &prompt, seconds, seed, &cancel).await;
        let _ = result;
        state.clips_running.lock().unwrap().remove(&key);
        state.emit_project(&project_id_owned);
    });
    Ok(Ok(()))
}

#[allow(clippy::too_many_arguments)]
async fn run_loop_clip(
    state: &Arc<AppState>,
    project_id: &str,
    image_id: &str,
    file_name: &str,
    prompt_en: &str,
    seconds: f64,
    seed: Option<f64>,
    cancel: &Arc<AtomicBool>,
) -> Result<(), String> {
    let path = state.store.resolve_file(project_id, "images", file_name)?;
    let bytes = std::fs::read(&path).map_err(|e| format!("이미지 파일을 읽을 수 없어요: {e}"))?;
    let ext = file_name.rsplit('.').next().unwrap_or("png").to_lowercase();
    let mime = mime_for_extension(&ext);
    let data_url = format!(
        "data:{mime};base64,{}",
        base64::engine::general_purpose::STANDARD.encode(&bytes)
    );
    let result = state
        .gateway
        .generate_video_loop(VideoLoopRequest {
            image: data_url,
            prompt: prompt_en.to_string(),
            seconds,
            seed,
        })
        .await;
    match result {
        Ok(video) => {
            let clip_name = format!("loop-{}-{}.mp4", image_id, random_hex(3));
            let clips_dir = state.store.clips_dir(project_id)?;
            tokio::fs::write(clips_dir.join(&clip_name), &video.video)
                .await
                .map_err(|e| e.to_string())?;
            let _ = set_clip(
                state,
                project_id,
                image_id,
                Some(LoopClip {
                    file_name: clip_name,
                    status: "done".into(),
                    seconds: video.seconds,
                    prompt_en: prompt_en.to_string(),
                    seed: video.seed,
                    error: None,
                    width: Some(video.width),
                    height: Some(video.height),
                    created_at: now_iso(),
                }),
            );
            Ok(())
        }
        Err(error) => {
            let message = if cancel.load(Ordering::Relaxed) {
                "생성을 취소했어요.".to_string()
            } else {
                error.message
            };
            let _ = set_clip(
                state,
                project_id,
                image_id,
                Some(LoopClip {
                    file_name: String::new(),
                    status: "error".into(),
                    seconds,
                    prompt_en: prompt_en.to_string(),
                    seed: None,
                    error: Some(message),
                    width: None,
                    height: None,
                    created_at: now_iso(),
                }),
            );
            Ok(())
        }
    }
}

fn set_clip(state: &Arc<AppState>, project_id: &str, image_id: &str, clip: Option<LoopClip>) -> Result<(), StoreError> {
    state.store.update(project_id, |draft| {
        if let Some(target) = draft.images.iter_mut().find(|i| i.id == image_id) {
            target.clip = clip;
        }
    })?;
    state.emit_project(project_id);
    Ok(())
}

// ---------------------------------------------------------------------------
// 렌더 매니저
// ---------------------------------------------------------------------------

pub struct RenderStartResult {
    pub job: Option<RenderJob>,
    pub message: Option<String>,
}

pub fn start_render(
    state: &Arc<AppState>,
    project_id: &str,
    options: RenderOptions,
) -> Result<RenderStartResult, String> {
    {
        let running = state.render_running.lock().unwrap();
        if running.contains_key(project_id) {
            return Ok(RenderStartResult {
                job: None,
                message: Some("이미 영상을 만들고 있어요. 끝나면 다시 시도해 주세요.".into()),
            });
        }
    }
    let project = state.store.load(project_id).map_err(|e| e.to_string())?;
    let timeline = build_timeline(&project.tracks, &project.images, &project.timeline);
    if timeline.cycle_duration_sec <= 0.0 {
        return Ok(RenderStartResult { job: None, message: Some("먼저 음악을 만들어 주세요.".into()) });
    }
    if timeline.cycle_slides.is_empty() {
        return Ok(RenderStartResult { job: None, message: Some("먼저 이미지를 올려 주세요.".into()) });
    }
    let job = RenderJob {
        id: format!("render-{}", random_hex(4)),
        status: "queued".into(),
        progress: 0,
        message: "렌더링을 준비하고 있어요".into(),
        started_at: now_iso(),
        finished_at: None,
        error: None,
        output_file: None,
        work_dir: None,
        duration_sec: None,
        size_bytes: None,
        logs: None,
        thumbnail_file: None,
        pack_file: None,
    };
    {
        let job_clone = job.clone();
        state
            .store
            .update(project_id, |draft| {
                draft.renders.insert(0, job_clone);
                if draft.renders.len() > 20 {
                    draft.renders.truncate(20);
                }
            })
            .map_err(|e| e.to_string())?;
        state.emit_project(project_id);
    }
    let cancel = Arc::new(AtomicBool::new(false));
    state
        .render_running
        .lock()
        .unwrap()
        .insert(project_id.to_string(), cancel.clone());
    let state_clone = state.clone();
    let pid = project_id.to_string();
    let job_id = job.id.clone();
    tokio::spawn(async move {
        run_render(state_clone, pid, job_id, cancel, options).await;
    });
    Ok(RenderStartResult { job: Some(job), message: None })
}

async fn run_render(
    state: Arc<AppState>,
    project_id: String,
    job_id: String,
    cancel: Arc<AtomicBool>,
    mut options: RenderOptions,
) {
    options.cancel = cancel.clone();
    let mut last_emit = std::time::Instant::now() - std::time::Duration::from_secs(1);
    let mut update = |state: &Arc<AppState>, status: &str, progress: u32, message: &str, force: bool| {
        let now = std::time::Instant::now();
        if !force && now.duration_since(last_emit).as_millis() < 250 {
            return;
        }
        last_emit = now;
        let _ = state.store.update(&project_id, |draft| {
            if let Some(target) = draft.renders.iter_mut().find(|r| r.id == job_id) {
                target.status = status.to_string();
                target.progress = progress.min(100);
                target.message = message.to_string();
            }
        });
        state.emit_project(&project_id);
    };

    update(&state, "preparing", 1, "렌더링을 준비하고 있어요", true);
    let pipeline = RenderPipeline::new(&state.store, &state.ffmpeg);
    let result = pipeline
        .render(&project_id, &job_id, &options, |status, progress, message| {
            update(&state, status, progress, message, false);
        })
        .await;
    let cancelled = cancel.load(Ordering::Relaxed);
    match result {
        Ok(res) => {
            let output_name = res
                .output_path
                .file_name()
                .map(|n| n.to_string_lossy().to_string())
                .unwrap_or_default();
            let _ = state.store.update(&project_id, |draft| {
                if let Some(target) = draft.renders.iter_mut().find(|r| r.id == job_id) {
                    target.status = "done".into();
                    target.progress = 100;
                    target.message = "영상이 완성됐어요".into();
                    target.finished_at = Some(now_iso());
                    target.output_file = Some(output_name);
                    target.duration_sec = Some(res.duration_sec);
                    target.size_bytes = Some(res.size_bytes);
                }
            });
        }
        Err(error) => {
            let is_cancelled = cancelled || matches!(error, crate::render::RenderError::Cancelled);
            let message = if is_cancelled {
                "렌더링을 취소했어요.".to_string()
            } else {
                error.to_string()
            };
            let _ = state.store.update(&project_id, |draft| {
                if let Some(target) = draft.renders.iter_mut().find(|r| r.id == job_id) {
                    target.status = if is_cancelled { "cancelled" } else { "error" }.into();
                    target.finished_at = Some(now_iso());
                    target.error = Some(message.clone());
                    target.message = message;
                }
            });
        }
    }
    state.emit_project(&project_id);
    state.render_running.lock().unwrap().remove(&project_id);
}

pub fn delete_render(state: &Arc<AppState>, project_id: &str, job_id: &str) -> Result<bool, String> {
    let project = state.store.load(project_id).map_err(|e| e.to_string())?;
    let Some(job) = project.renders.iter().find(|r| r.id == job_id) else {
        return Ok(false);
    };
    let active = ["queued", "preparing", "audio", "video", "muxing"].contains(&job.status.as_str());
    if active && state.render_running.lock().unwrap().contains_key(project_id) {
        return Err("진행 중인 렌더링은 먼저 취소해 주세요.".into());
    }
    if let Some(file) = &job.output_file {
        if let Ok(path) = state.store.resolve_file(project_id, "outputs", file) {
            let _ = std::fs::remove_file(path);
        }
    }
    state
        .store
        .update(project_id, |draft| {
            draft.renders.retain(|r| r.id != job_id);
        })
        .map_err(|e| e.to_string())?;
    state.emit_project(project_id);
    Ok(true)
}

// ---------------------------------------------------------------------------
// 썸네일 · 유튜브 패키지 · 플래너 결과 반영
// ---------------------------------------------------------------------------

pub fn build_thumbnail(
    state: &Arc<AppState>,
    project_id: &str,
    image_id: Option<&str>,
    title: Option<&str>,
    duration_label: Option<&str>,
) -> Result<String, String> {
    let project = state.store.load(project_id).map_err(|e| e.to_string())?;
    let image = image_id
        .and_then(|id| project.images.iter().find(|i| i.id == id))
        .or_else(|| project.images.iter().find(|i| i.is_thumbnail))
        .or_else(|| project.images.first())
        .ok_or_else(|| "썸네일에 사용할 이미지가 없어요. 먼저 이미지를 올려 주세요.".to_string())?;
    let title = title
        .map(|t| t.trim().to_string())
        .filter(|t| !t.is_empty())
        .or_else(|| {
            let t = project.timeline.overlay_title.trim();
            if !t.is_empty() {
                Some(t.to_string())
            } else {
                project
                    .plan
                    .as_ref()
                    .map(|p| p.youtube.overlay_title.trim().to_string())
                    .filter(|t| !t.is_empty())
            }
        })
        .unwrap_or_else(|| "cute happy music".to_string());
    let timeline = build_timeline(&project.tracks, &project.images, &project.timeline);
    let label = duration_label
        .map(|s| s.to_string())
        .unwrap_or_else(|| crate::format::format_clock(timeline.total_duration_sec));
    let image_path = state.store.resolve_file(project_id, "images", &image.file_name)?;
    let outputs = state.store.outputs_dir(project_id)?;
    let output_path = outputs.join("thumbnail.png");
    render_thumbnail_png(&image_path, &output_path, &title, Some(&label))?;
    Ok(format!(
        "/api/projects/{project_id}/files/outputs/thumbnail.png?v={}",
        chrono::Utc::now().timestamp_millis()
    ))
}

pub fn apply_plan(state: &Arc<AppState>, project_id: &str, theme_ko: &str, plan: &AlbumPlan) -> Result<Project, String> {
    let seconds = state
        .store
        .load(project_id)
        .ok()
        .and_then(|p| p.tracks.first().map(|t| t.seconds))
        .unwrap_or(MUSIC_SECONDS_DEFAULT);
    let tracks: Vec<TrackState> = plan
        .music
        .tracks
        .iter()
        .enumerate()
        .map(|(index, track)| {
            let mut state_track = crate::store::create_track_state(index, &track.title_ko, &track.title_en, &track.prompt_en, seconds);
            state_track.status = TrackStatus::Queued;
            state_track
        })
        .collect();
    let plan_clone = plan.clone();
    let theme = theme_ko.to_string();
    let default_overlay = crate::presets::DEFAULT_OVERLAY_TITLE;
    let updated = state
        .store
        .update(project_id, |draft| {
            draft.theme_ko = theme;
            draft.plan = Some(plan_clone.clone());
            draft.tracks = tracks.clone();
            if draft.timeline.overlay_title.is_empty() || draft.timeline.overlay_title == default_overlay {
                if !plan_clone.youtube.overlay_title.is_empty() {
                    draft.timeline.overlay_title = plan_clone.youtube.overlay_title.clone();
                }
            }
        })
        .map_err(|e| e.to_string())?;
    state.emit_project(project_id);
    Ok(updated)
}

pub fn youtube_pack_response(state: &Arc<AppState>, project_id: &str) -> Result<(String, String), String> {
    let project = state.store.load(project_id).map_err(|e| e.to_string())?;
    let pack = build_youtube_pack(&project);
    let json = serde_json::to_string(&pack).map_err(|e| e.to_string())?;
    let text = build_upload_pack_text(&project, &pack);
    Ok((json, text))
}

/// 파일 서빙에 쓰는 content-type
pub fn content_type_for(file_name: &str) -> &'static str {
    let lower = file_name.to_lowercase();
    if lower.ends_with(".mp3") {
        "audio/mpeg"
    } else if lower.ends_with(".wav") {
        "audio/wav"
    } else if lower.ends_with(".ogg") {
        "audio/ogg"
    } else if lower.ends_with(".m4a") {
        "audio/mp4"
    } else if lower.ends_with(".flac") {
        "audio/flac"
    } else if lower.ends_with(".png") {
        "image/png"
    } else if lower.ends_with(".jpg") || lower.ends_with(".jpeg") {
        "image/jpeg"
    } else if lower.ends_with(".webp") {
        "image/webp"
    } else if lower.ends_with(".gif") {
        "image/gif"
    } else if lower.ends_with(".bmp") {
        "image/bmp"
    } else if lower.ends_with(".mp4") {
        "video/mp4"
    } else if lower.ends_with(".txt") {
        "text/plain; charset=utf-8"
    } else {
        "application/octet-stream"
    }
}
