// 프론트엔드(src/shared/types.ts)와 JSON으로 주고받는 공용 타입.
// 필드명은 TS 쪽과 1:1로 맞춘다(camelCase는 serde rename_all = "camelCase").

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum TrackStatus {
    Idle,
    Queued,
    Generating,
    Done,
    Error,
}

impl Default for TrackStatus {
    fn default() -> Self {
        TrackStatus::Idle
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TrackPlan {
    pub title_ko: String,
    pub title_en: String,
    pub prompt_en: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScenePlan {
    pub label_ko: String,
    pub prompt_en: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub is_thumbnail_candidate: Option<bool>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct YoutubePlan {
    pub overlay_title: String,
    pub title_candidates: Vec<String>,
    pub description_intro_ko: String,
    pub tags: Vec<String>,
    pub pinned_comment_ko: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MusicPlan {
    pub master_style_en: String,
    pub tracks: Vec<TrackPlan>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImagesPlan {
    pub master_art_style_en: String,
    pub scenes: Vec<ScenePlan>,
    pub gemini_guide_prompt: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AlbumPlan {
    pub music: MusicPlan,
    pub images: ImagesPlan,
    pub youtube: YoutubePlan,
    pub source: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub model: Option<String>,
    pub generated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TrackState {
    pub id: String,
    pub index: i64,
    pub title_ko: String,
    pub title_en: String,
    pub prompt_en: String,
    pub seconds: f64,
    #[serde(default)]
    pub status: TrackStatus,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub seed: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub actual_seconds: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub gpu_used_seconds: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub file_name: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub bpm: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub bpm_source: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub first_beat_sec: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub created_at: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct LoopClip {
    pub file_name: String,
    pub status: String,
    pub seconds: f64,
    pub prompt_en: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub seed: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub width: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub height: Option<u32>,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImageAsset {
    pub id: String,
    pub file_name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub original_name: Option<String>,
    pub label_ko: String,
    pub prompt_en: String,
    pub width: u32,
    pub height: u32,
    pub is_thumbnail: bool,
    pub created_at: String,
    #[serde(default)]
    pub clip: Option<LoopClip>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TimelineConfig {
    pub loop_mode: String,
    pub repeat_count: i64,
    pub target_minutes: i64,
    pub beats_per_slide: i64,
    pub crossfade_sec: f64,
    #[serde(default)]
    pub selected_track_ids: Vec<String>,
    pub show_overlay: bool,
    pub overlay_title: String,
    pub transition: String,
}

impl Default for TimelineConfig {
    fn default() -> Self {
        TimelineConfig {
            loop_mode: "x1".into(),
            repeat_count: 3,
            target_minutes: 45,
            beats_per_slide: 16,
            crossfade_sec: 1.5,
            selected_track_ids: Vec::new(),
            show_overlay: true,
            overlay_title: "cute happy music".into(),
            transition: "fade".into(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OutputConfig {
    pub resolution: String,
    pub fps: i64,
    pub encoder: String,
    pub crf: i64,
    pub bitrate_kbps: i64,
}

impl Default for OutputConfig {
    fn default() -> Self {
        OutputConfig {
            resolution: "1080p".into(),
            fps: 30,
            encoder: "auto".into(),
            crf: 20,
            bitrate_kbps: 8000,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RenderJob {
    pub id: String,
    pub status: String,
    pub progress: u32,
    pub message: String,
    pub started_at: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub finished_at: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub output_file: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub work_dir: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub duration_sec: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub size_bytes: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub logs: Option<Vec<String>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub thumbnail_file: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pack_file: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Project {
    pub id: String,
    pub name: String,
    pub created_at: String,
    pub updated_at: String,
    pub theme_ko: String,
    #[serde(default)]
    pub plan: Option<AlbumPlan>,
    #[serde(default)]
    pub tracks: Vec<TrackState>,
    #[serde(default)]
    pub images: Vec<ImageAsset>,
    #[serde(default)]
    pub timeline: TimelineConfig,
    #[serde(default)]
    pub output: OutputConfig,
    #[serde(default)]
    pub renders: Vec<RenderJob>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectSummary {
    pub id: String,
    pub name: String,
    pub theme_ko: String,
    pub created_at: String,
    pub updated_at: String,
    pub track_count: usize,
    pub done_track_count: usize,
    pub image_count: usize,
    pub has_plan: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct PublicSettings {
    pub gateway_url: String,
    pub url_source: String,
    pub secret_configured: bool,
    pub secret_source: String,
    pub secret_masked: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FfmpegInfo {
    pub available: bool,
    pub path: String,
    pub version: Option<String>,
    pub encoders: Vec<String>,
    #[serde(default)]
    pub usable_hardware_encoders: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SystemInfo {
    pub gateway_configured: bool,
    pub gateway_url: String,
    pub data_dir: String,
    pub ffmpeg: FfmpegInfo,
    pub platform: String,
    pub settings: PublicSettings,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct MusicQuotaKey {
    pub key_hash: String,
    pub key_alias: Option<String>,
    pub masked: String,
    pub ok: bool,
    pub base_seconds: f64,
    pub remaining_seconds: f64,
    pub used_seconds: f64,
    pub resets_at: Option<String>,
    pub error: Option<String>,
    pub locally_blocked: bool,
    pub active_requests: f64,
    pub selected_next: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct MusicQuota {
    pub fetched_at: String,
    pub total_base_seconds: f64,
    pub total_remaining_seconds: f64,
    pub total_used_seconds: f64,
    pub total_overquota_used_seconds: f64,
    pub key_count: usize,
    pub queried_ok_count: usize,
    pub available_key_count: usize,
    pub exhausted_key_count: usize,
    pub best_key_hash: Option<String>,
    pub keys: Vec<MusicQuotaKey>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct TimelineTrackSpan {
    pub track_id: String,
    pub title_ko: String,
    pub title_en: String,
    pub start_sec: f64,
    pub end_sec: f64,
    pub bpm: f64,
    pub first_beat_sec: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct TimelineCycleSlide {
    pub index: usize,
    pub image_index: usize,
    pub image_id: String,
    pub start_sec: f64,
    pub end_sec: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct TimelineBeat {
    pub time_sec: f64,
    pub track_id: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct Chapter {
    pub time_sec: f64,
    pub title_ko: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct BuiltTimeline {
    pub cycle_duration_sec: f64,
    pub total_duration_sec: f64,
    pub cycles: i64,
    pub mode: String,
    pub crossfade_sec: f64,
    pub transition: String,
    pub beats_per_slide: i64,
    pub cycle_tracks: Vec<TimelineTrackSpan>,
    pub cycle_slides: Vec<TimelineCycleSlide>,
    pub cycle_beats: Vec<TimelineBeat>,
    pub chapters: Vec<Chapter>,
    pub warnings: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct YoutubePack {
    pub overlay_title: String,
    pub titles: Vec<String>,
    pub description: String,
    pub tags: Vec<String>,
    pub tags_line: String,
    pub hashtags_line: String,
    pub pinned_comment: String,
    pub chapters: Vec<Chapter>,
    pub duration_sec: f64,
    pub duration_label: String,
    pub duration_text_ko: String,
}
