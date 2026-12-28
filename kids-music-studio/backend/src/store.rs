// 로컬 저장소: data/projects/<id>/project.json + audio/ images/ clips/ renders/ outputs/,
// data/settings.json, 그리고 프로젝트별 SSE 이벤트 버스.

use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, RwLock};

use rand::Rng;

use crate::types::{
    AlbumPlan, ImageAsset, OutputConfig, Project, ProjectSummary, RenderJob, TimelineConfig,
    TrackState, TrackStatus,
};

const ACTIVE_RENDER_STATUSES: [&str; 5] = ["queued", "preparing", "audio", "video", "muxing"];

pub fn is_valid_project_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 64
        && id
            .bytes()
            .next()
            .map(|b| b.is_ascii_lowercase() || b.is_ascii_digit())
            .unwrap_or(false)
        && id
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
}

pub fn random_hex(bytes: usize) -> String {
    let mut rng = rand::thread_rng();
    (0..bytes).map(|_| format!("{:02x}", rng.gen::<u8>())).collect()
}

pub fn now_iso() -> String {
    chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true)
}

fn module_timestamp() -> String {
    chrono::Local::now().format("%Y%m%d-%H%M%S").to_string()
}

pub fn create_track_state(index: usize, title_ko: &str, title_en: &str, prompt_en: &str, seconds: f64) -> TrackState {
    TrackState {
        id: format!("track-{}-{}", index + 1, random_hex(3)),
        index: index as i64,
        title_ko: title_ko.to_string(),
        title_en: title_en.to_string(),
        prompt_en: prompt_en.to_string(),
        seconds,
        status: TrackStatus::Queued,
        error: None,
        seed: None,
        actual_seconds: None,
        gpu_used_seconds: None,
        file_name: None,
        bpm: None,
        bpm_source: None,
        first_beat_sec: None,
        created_at: None,
    }
}

pub struct ProjectStore {
    pub data_root: PathBuf,
    /// 프로젝트별 직렬화 락(같은 프로젝트의 동시 저장 경합 방지)
    locks: Mutex<HashMap<String, Arc<Mutex<()>>>>,
}

impl ProjectStore {
    pub fn new(data_root: &Path) -> Self {
        let _ = fs::create_dir_all(data_root.join("projects"));
        ProjectStore {
            data_root: data_root.to_path_buf(),
            locks: Mutex::new(HashMap::new()),
        }
    }

    pub fn projects_dir(&self) -> PathBuf {
        self.data_root.join("projects")
    }

    pub fn project_lock(&self, id: &str) -> Arc<Mutex<()>> {
        let mut map = self.locks.lock().unwrap();
        map.entry(id.to_string())
            .or_insert_with(|| Arc::new(Mutex::new(())))
            .clone()
    }

    pub fn project_dir(&self, id: &str) -> Result<PathBuf, String> {
        if !is_valid_project_id(id) {
            return Err("프로젝트 ID가 올바르지 않아요.".to_string());
        }
        Ok(self.projects_dir().join(id))
    }

    fn ensure_dir(&self, id: &str, sub: &str) -> Result<PathBuf, String> {
        let dir = self.project_dir(id)?.join(sub);
        let _ = fs::create_dir_all(&dir);
        Ok(dir)
    }

    pub fn audio_dir(&self, id: &str) -> Result<PathBuf, String> {
        self.ensure_dir(id, "audio")
    }
    pub fn images_dir(&self, id: &str) -> Result<PathBuf, String> {
        self.ensure_dir(id, "images")
    }
    pub fn clips_dir(&self, id: &str) -> Result<PathBuf, String> {
        self.ensure_dir(id, "clips")
    }
    pub fn renders_dir(&self, id: &str) -> Result<PathBuf, String> {
        self.ensure_dir(id, "renders")
    }
    pub fn outputs_dir(&self, id: &str) -> Result<PathBuf, String> {
        self.ensure_dir(id, "outputs")
    }

    pub fn project_file(&self, id: &str) -> Result<PathBuf, String> {
        Ok(self.project_dir(id)?.join("project.json"))
    }

    pub fn exists(&self, id: &str) -> bool {
        is_valid_project_id(id)
            && self.project_file(id).map(|p| p.is_file()).unwrap_or(false)
    }

    pub fn create(&self, name: Option<&str>) -> Result<Project, String> {
        let now = now_iso();
        let id = format!("{}-{}", module_timestamp(), random_hex(3));
        let project = Project {
            id: id.clone(),
            name: name
                .map(|n| n.trim().to_string())
                .filter(|n| !n.is_empty())
                .unwrap_or_else(|| "새 키즈 음악 프로젝트".to_string()),
            created_at: now.clone(),
            updated_at: now,
            theme_ko: String::new(),
            plan: None,
            tracks: Vec::new(),
            images: Vec::new(),
            timeline: TimelineConfig::default(),
            output: OutputConfig::default(),
            renders: Vec::new(),
        };
        fs::create_dir_all(self.project_dir(&id)?).map_err(|e| e.to_string())?;
        self.save(&project)?;
        Ok(project)
    }

    pub fn load(&self, id: &str) -> Result<Project, StoreError> {
        let file = self
            .project_file(id)
            .map_err(|_| StoreError::NotFound(id.to_string()))?;
        if !file.is_file() {
            return Err(StoreError::NotFound(id.to_string()));
        }
        let raw = fs::read_to_string(&file).map_err(|e| StoreError::Other(e.to_string()))?;
        let mut parsed: Project = serde_json::from_str(&raw).map_err(|e| StoreError::Other(e.to_string()))?;
        normalize_project(&mut parsed, false);
        Ok(parsed)
    }

    pub fn save(&self, project: &Project) -> Result<(), String> {
        let id = &project.id;
        if !is_valid_project_id(id) {
            return Err("프로젝트 ID가 올바르지 않아요.".to_string());
        }
        let mut to_save = project.clone();
        to_save.updated_at = now_iso();
        fs::create_dir_all(self.project_dir(id)?).map_err(|e| e.to_string())?;
        let file = self.project_file(id)?;
        let tmp = file.with_extension("json.tmp");
        let text = serde_json::to_string_pretty(&to_save).map_err(|e| e.to_string())?;
        fs::write(&tmp, text).map_err(|e| e.to_string())?;
        fs::rename(&tmp, &file).map_err(|e| e.to_string())?;
        Ok(())
    }

    /// 프로젝트를 읽어 변경한 뒤 저장한다. 프로젝트별 락으로 동시 수정을 직렬화한다.
    pub fn update<F: FnOnce(&mut Project)>(&self, id: &str, mutator: F) -> Result<Project, StoreError> {
        let lock = self.project_lock(id);
        let _guard = lock.lock().unwrap();
        let mut project = self.load(id)?;
        mutator(&mut project);
        project.updated_at = now_iso();
        self.save(&project).map_err(StoreError::Other)?;
        self.load(id)
    }

    pub fn list(&self) -> Vec<ProjectSummary> {
        let dir = self.projects_dir();
        let mut summaries = Vec::new();
        let Ok(entries) = fs::read_dir(&dir) else {
            return summaries;
        };
        for entry in entries.flatten() {
            let name = entry.file_name().to_string_lossy().to_string();
            if !entry.path().is_dir() || !is_valid_project_id(&name) {
                continue;
            }
            if let Ok(project) = self.load(&name) {
                summaries.push(ProjectSummary {
                    id: project.id.clone(),
                    name: project.name.clone(),
                    theme_ko: project.theme_ko.clone(),
                    created_at: project.created_at.clone(),
                    updated_at: project.updated_at.clone(),
                    track_count: project.tracks.len(),
                    done_track_count: project.tracks.iter().filter(|t| t.status == TrackStatus::Done).count(),
                    image_count: project.images.len(),
                    has_plan: project.plan.is_some(),
                });
            }
        }
        summaries.sort_by(|a, b| b.updated_at.cmp(&a.updated_at));
        summaries
    }

    pub fn delete(&self, id: &str) -> Result<(), StoreError> {
        let dir = self.project_dir(id).map_err(|_| StoreError::NotFound(id.to_string()))?;
        if !dir.exists() {
            return Err(StoreError::NotFound(id.to_string()));
        }
        fs::remove_dir_all(&dir).map_err(|e| StoreError::Other(e.to_string()))?;
        Ok(())
    }

    /// 프로젝트 폴더 내부의 파일 경로를 안전하게 만든다(경로 탈출 방지).
    pub fn resolve_file(&self, id: &str, subdir: &str, file: &str) -> Result<PathBuf, String> {
        if !["audio", "images", "clips", "outputs"].contains(&subdir) {
            return Err("파일을 찾을 수 없어요.".to_string());
        }
        if file.is_empty() || file.contains("..") || file.contains('\\') || file.starts_with('/') {
            return Err("잘못된 파일 경로예요.".to_string());
        }
        Ok(self.project_dir(id)?.join(subdir).join(file))
    }
}

#[derive(Debug)]
pub enum StoreError {
    NotFound(String),
    Other(String),
}

impl std::fmt::Display for StoreError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            StoreError::NotFound(id) => write!(f, "프로젝트를 찾을 수 없어요: {id}"),
            StoreError::Other(message) => write!(f, "{message}"),
        }
    }
}

impl std::error::Error for StoreError {}

pub fn normalize_project(project: &mut Project, reconcile_active: bool) {
    project.timeline.repeat_count = project.timeline.repeat_count.clamp(1, 30);
    project.timeline.target_minutes = project.timeline.target_minutes.clamp(1, 180);
    if !["x1", "repeat", "target"].contains(&project.timeline.loop_mode.as_str()) {
        project.timeline.loop_mode = "x1".to_string();
    }
    if !["cut", "fade"].contains(&project.timeline.transition.as_str()) {
        project.timeline.transition = "fade".to_string();
    }
    if project.renders.len() > 30 {
        project.renders.truncate(30);
    }
    if !reconcile_active {
        return;
    }
    for track in project.tracks.iter_mut() {
        if matches!(track.status, TrackStatus::Queued | TrackStatus::Generating) {
            track.status = TrackStatus::Error;
            track.error = Some("작업이 중단됐어요. 다시 생성해 주세요.".to_string());
        }
    }
    for image in project.images.iter_mut() {
        if let Some(clip) = image.clip.as_mut() {
            if clip.status == "generating" {
                clip.status = "error".to_string();
                clip.error = Some("작업이 중단됐어요. 다시 시도해 주세요.".to_string());
            }
        }
    }
    for render in project.renders.iter_mut() {
        if ACTIVE_RENDER_STATUSES.contains(&render.status.as_str()) {
            render.status = "error".to_string();
            render.error = Some("작업이 중단됐어요.".to_string());
        }
    }
}

/// 서버 시작 시 한 번 호출해, 꺼져 있던 사이 남은 '진행 중' 상태를 정리한다.
pub fn reconcile_interrupted_projects(store: &ProjectStore) {
    for summary in store.list() {
        if let Ok(mut project) = store.load(&summary.id) {
            normalize_project(&mut project, true);
            let _ = store.save(&project);
        }
    }
}

// ---------------------------------------------------------------------------
// 설정 저장 (화면에서 입력한 게이트웨이 주소·시크릿)
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Default, serde::Serialize, serde::Deserialize)]
pub struct StoredSettings {
    #[serde(rename = "gatewayUrl", skip_serializing_if = "Option::is_none")]
    pub gateway_url: Option<String>,
    #[serde(rename = "gatewaySecret", skip_serializing_if = "Option::is_none")]
    pub gateway_secret: Option<String>,
}

#[derive(Debug, Clone)]
pub struct EffectiveGateway {
    pub base_url: String,
    pub secret: String,
    pub secret_source: String,
    pub url_source: String,
}

pub fn mask_secret(secret: &str) -> String {
    if secret.is_empty() {
        return String::new();
    }
    let chars: Vec<char> = secret.chars().collect();
    if chars.len() <= 4 {
        return "••••".to_string();
    }
    let tail: String = chars[chars.len() - 4..].iter().collect();
    format!("••••••••{tail}")
}

pub struct SettingsStore {
    file_path: PathBuf,
}

impl SettingsStore {
    pub fn new(data_dir: &Path) -> Self {
        let _ = fs::create_dir_all(data_dir);
        SettingsStore {
            file_path: data_dir.join("settings.json"),
        }
    }

    pub fn load(&self) -> StoredSettings {
        let Ok(raw) = fs::read_to_string(&self.file_path) else {
            return StoredSettings::default();
        };
        let Ok(mut parsed) = serde_json::from_str::<StoredSettings>(&raw) else {
            return StoredSettings::default();
        };
        parsed.gateway_url = parsed.gateway_url.and_then(|v| {
            let trimmed = v.trim().trim_end_matches('/').to_string();
            if trimmed.is_empty() { None } else { Some(trimmed) }
        });
        parsed.gateway_secret = parsed.gateway_secret.and_then(|v| {
            let trimmed = v.trim().to_string();
            if trimmed.is_empty() { None } else { Some(trimmed) }
        });
        parsed
    }

    pub fn update(
        &self,
        gateway_url: Option<Option<String>>,
        gateway_secret: Option<Option<String>>,
    ) -> StoredSettings {
        let mut next = self.load();
        if let Some(url) = gateway_url {
            next.gateway_url = url.and_then(|v| {
                let trimmed = v.trim().trim_end_matches('/').to_string();
                if trimmed.is_empty() { None } else { Some(trimmed) }
            });
        }
        if let Some(secret) = gateway_secret {
            next.gateway_secret = secret.and_then(|v| {
                let trimmed = v.trim().to_string();
                if trimmed.is_empty() { None } else { Some(trimmed) }
            });
        }
        if let Ok(text) = serde_json::to_string_pretty(&next) {
            let tmp = self.file_path.with_extension("json.tmp");
            if fs::write(&tmp, text).is_ok() {
                let _ = fs::rename(&tmp, &self.file_path);
            }
        }
        next
    }

    pub fn resolve(&self, env_url: &str, env_secret: &str) -> EffectiveGateway {
        let stored = self.load();
        let (secret, secret_source) = if let Some(value) = stored.gateway_secret.clone() {
            (value, "settings".to_string())
        } else if !env_secret.is_empty() {
            (env_secret.to_string(), "env".to_string())
        } else {
            (String::new(), "none".to_string())
        };
        let (base_url, url_source) = if let Some(value) = stored.gateway_url.clone() {
            (value, "settings".to_string())
        } else {
            (env_url.trim_end_matches('/').to_string(), "env".to_string())
        };
        EffectiveGateway {
            base_url,
            secret,
            secret_source,
            url_source,
        }
    }

    pub fn to_public(&self, env_url: &str, env_secret: &str) -> crate::types::PublicSettings {
        let effective = self.resolve(env_url, env_secret);
        crate::types::PublicSettings {
            gateway_url: effective.base_url,
            url_source: effective.url_source,
            secret_configured: !effective.secret.is_empty(),
            secret_source: effective.secret_source,
            secret_masked: mask_secret(&effective.secret),
        }
    }
}

// ---------------------------------------------------------------------------
// SSE 이벤트 버스
// ---------------------------------------------------------------------------

pub type Listener = Arc<dyn Fn(String) + Send + Sync>;

#[derive(Default)]
pub struct EventBus {
    listeners: RwLock<HashMap<String, Vec<Listener>>>,
}

impl EventBus {
    pub fn subscribe<F: Fn(String) + Send + Sync + 'static>(&self, project_id: &str, listener: F) -> Listener {
        let arc: Listener = Arc::new(listener);
        let mut map = self.listeners.write().unwrap();
        map.entry(project_id.to_string()).or_default().push(arc.clone());
        arc
    }

    pub fn unsubscribe(&self, project_id: &str, listener: &Listener) {
        let mut map = self.listeners.write().unwrap();
        if let Some(list) = map.get_mut(project_id) {
            list.retain(|item| !Arc::ptr_eq(item, listener));
            if list.is_empty() {
                map.remove(project_id);
            }
        }
    }

    pub fn publish(&self, project_id: &str, event: &str, data: &str) {
        let map = self.listeners.read().unwrap();
        if let Some(list) = map.get(project_id) {
            for listener in list {
                listener(format!("event: {event}\ndata: {data}\n\n"));
            }
        }
    }
}

// ---------------------------------------------------------------------------
// 앱 상태
// ---------------------------------------------------------------------------

use std::sync::atomic::AtomicBool;

pub struct AppState {
    pub store: ProjectStore,
    pub settings: SettingsStore,
    pub bus: EventBus,
    pub gateway: crate::gateway::GatewayClient,
    pub ffmpeg: crate::ffmpeg::FfmpegRunner,
    pub env_gateway_url: String,
    pub env_gateway_secret: String,
    pub music_concurrency: usize,
    pub music_running: Mutex<HashMap<String, Arc<AtomicBool>>>,
    pub clips_running: Mutex<HashMap<String, Arc<AtomicBool>>>,
    pub render_running: Mutex<HashMap<String, Arc<AtomicBool>>>,
}

impl AppState {
    pub fn emit_project(&self, project_id: &str) {
        if let Ok(project) = self.store.load(project_id) {
            if let Ok(json) = serde_json::to_string(&project) {
                self.bus.publish(project_id, "project", &json);
            }
        }
    }

    pub fn public_settings(&self) -> crate::types::PublicSettings {
        self.settings
            .to_public(&self.env_gateway_url, &self.env_gateway_secret)
    }

    pub fn sync_gateway_from_settings(&self) {
        let effective = self.settings.resolve(&self.env_gateway_url, &self.env_gateway_secret);
        self.gateway.set_config(&effective.base_url, &effective.secret);
    }
}

pub fn push_unique<T: PartialEq>(list: &mut Vec<T>, value: T) {
    if !list.contains(&value) {
        list.push(value);
    }
}

pub fn remove_file_quiet(path: &Path) {
    let _ = fs::remove_file(path);
}

pub fn album_plan_summary(plan: &AlbumPlan) -> String {
    format!("{}곡 / {}장", plan.music.tracks.len(), plan.images.scenes.len())
}

pub fn clone_image(asset: &ImageAsset) -> ImageAsset {
    asset.clone()
}

pub fn has_active_render(renders: &[RenderJob]) -> bool {
    renders.iter().any(|job| ACTIVE_RENDER_STATUSES.contains(&job.status.as_str()))
}
