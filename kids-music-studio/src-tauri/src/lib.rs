// Tauri 앱 라이브러리 — Rust 백엔드(axum)를 인프로세스로 띄우고 WebView가 그 주소를 연다.
// 별도 Bun/Node 프로세스가 없고, 단일 실행 파일(+ ffmpeg 번들)로 동작한다.

use std::collections::HashMap;
use std::net::TcpListener;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};

use tauri::{Manager, WebviewUrl, WebviewWindowBuilder};

use kids_music_backend::ffmpeg::FfmpegRunner;
use kids_music_backend::gateway::GatewayClient;
use kids_music_backend::presets::DEFAULT_GATEWAY_URL;
use kids_music_backend::server::build_router;
use kids_music_backend::store::{
    reconcile_interrupted_projects, AppState, ProjectStore, SettingsStore,
};

fn resolve_data_dir(app: &tauri::AppHandle) -> PathBuf {
    // 우선순위: KIDS_DATA_DIR → Tauri app_data_dir/data → 현재 폴더/data
    if let Ok(value) = std::env::var("KIDS_DATA_DIR") {
        let trimmed = value.trim();
        if !trimmed.is_empty() {
            return PathBuf::from(trimmed);
        }
    }
    if let Ok(dir) = app.path().app_data_dir() {
        return dir.join("data");
    }
    PathBuf::from("data")
}

fn pick_port() -> u16 {
    // 기본 4180이 비어 있으면 그 포트, 아니면 OS가 주는 임의 포트
    if let Ok(listener) = TcpListener::bind(("127.0.0.1", 4180)) {
        drop(listener);
        return 4180;
    }
    let listener = TcpListener::bind(("127.0.0.1", 0)).expect("빈 포트를 찾지 못했어요");
    let port = listener.local_addr().map(|a| a.port()).unwrap_or(4180);
    drop(listener);
    port
}

fn build_state(app: &tauri::AppHandle, data_dir: PathBuf) -> Arc<AppState> {
    let store = ProjectStore::new(&data_dir);
    reconcile_interrupted_projects(&store);
    let settings = SettingsStore::new(&data_dir);
    let gateway_url = std::env::var("REPORTIST_AI_GATEWAY_URL")
        .ok()
        .filter(|v| !v.trim().is_empty())
        .unwrap_or_else(|| DEFAULT_GATEWAY_URL.to_string());
    let gateway_secret = std::env::var("REPORTIST_AI_GATEWAY_SECRET").unwrap_or_default();
    let ffmpeg_path = std::env::var("FFMPEG_PATH").unwrap_or_else(|_| {
        let name = if cfg!(windows) { "ffmpeg.exe" } else { "ffmpeg" };
        app.path()
            .resolve(name, tauri::path::BaseDirectory::Resource)
            .map(|p| p.to_string_lossy().to_string())
            .unwrap_or_default()
    });
    let music_concurrency = std::env::var("MUSIC_CONCURRENCY")
        .ok()
        .and_then(|v| v.parse::<usize>().ok())
        .unwrap_or(1)
        .clamp(1, 3);
    let effective = settings.resolve(&gateway_url, &gateway_secret);
    let gateway = GatewayClient::new(&effective.base_url, &effective.secret);
    Arc::new(AppState {
        store,
        settings,
        bus: Default::default(),
        gateway,
        ffmpeg: FfmpegRunner::new(ffmpeg_path),
        env_gateway_url: gateway_url,
        env_gateway_secret: gateway_secret,
        music_concurrency,
        music_running: Mutex::new(HashMap::new()),
        clips_running: Mutex::new(HashMap::new()),
        render_running: Mutex::new(HashMap::new()),
    })
}

#[tauri::command]
fn get_data_dir(state: tauri::State<'_, Arc<AppState>>) -> String {
    state.store.data_root.to_string_lossy().to_string()
}

#[tauri::command]
fn open_data_dir(state: tauri::State<'_, Arc<AppState>>) -> Result<(), String> {
    let dir = state.store.data_root.clone();
    let _ = std::fs::create_dir_all(&dir);
    tauri_plugin_opener::open_path(dir.to_string_lossy().to_string(), None::<&str>).map_err(|e| e.to_string())
}

#[tauri::command]
fn open_outputs_dir(state: tauri::State<'_, Arc<AppState>>, project_id: String) -> Result<(), String> {
    let dir = state
        .store
        .outputs_dir(&project_id)
        .map_err(|e| e.to_string())?;
    tauri_plugin_opener::open_path(dir.to_string_lossy().to_string(), None::<&str>).map_err(|e| e.to_string())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_shell::init())
        .setup(|app| {
            let data_dir = resolve_data_dir(app.handle());
            let state = build_state(app.handle(), data_dir);
            let port = pick_port();
            let router = build_router(state.clone());
            app.manage(state);

            // 백엔드 서버를 Tauri 런타임 위에서 실행
            tauri::async_runtime::spawn(async move {
                let addr = std::net::SocketAddr::from(([127, 0, 0, 1], port));
                match tokio::net::TcpListener::bind(addr).await {
                    Ok(listener) => {
                        if let Err(error) = axum::serve(listener, router).await {
                            eprintln!("[kids-music-studio] 서버 오류: {error}");
                        }
                    }
                    Err(error) => {
                        eprintln!("[kids-music-studio] 포트 {port} 바인딩 실패: {error}");
                    }
                }
            });

            let url = format!("http://127.0.0.1:{port}/");
            let window = WebviewWindowBuilder::new(
                app,
                "main",
                WebviewUrl::External(url.parse().expect("URL 파싱 실패")),
            )
            .title("키즈 뮤직 스튜디오")
            .inner_size(1440.0, 960.0)
            .min_inner_size(1024.0, 680.0)
            .center()
            // Windows WebView2에서 HTML5 drop 이벤트를 쓰려면 Tauri 기본 드래그드롭 핸들러를 꺼야 한다.
            .disable_drag_drop_handler()
            // navigator.clipboard.read()(Ctrl+V 붙여넣기·클립보드 버튼)에 필요한 WebView2 클립보드 권한을 허용한다.
            .enable_clipboard_access()
            .build()?;
            let _ = window;
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            get_data_dir,
            open_data_dir,
            open_outputs_dir
        ])
        .run(tauri::generate_context!())
        .expect("Tauri 앱 실행 오류");
}
