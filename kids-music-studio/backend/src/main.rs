// 독립 실행용 백엔드 서버 (개발 시 Tauri 없이 bun run dev 대신 사용).
// Tauri 앱은 이 라이브러리를 직접 링크해 인프로세스로 실행한다.

use std::collections::HashMap;
use std::net::SocketAddr;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};

use kids_music_backend::ffmpeg::FfmpegRunner;
use kids_music_backend::gateway::GatewayClient;
use kids_music_backend::presets::{DEFAULT_GATEWAY_URL, DEFAULT_PORT};
use kids_music_backend::server::build_router;
use kids_music_backend::store::{
    reconcile_interrupted_projects, AppState, ProjectStore, SettingsStore,
};

#[tokio::main]
async fn main() {
    let port: u16 = std::env::var("PORT")
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or(DEFAULT_PORT);
    let data_dir = std::env::var("KIDS_DATA_DIR")
        .map(PathBuf::from)
        .unwrap_or_else(|_| PathBuf::from("data"));
    let gateway_url = std::env::var("REPORTIST_AI_GATEWAY_URL")
        .ok()
        .filter(|v| !v.trim().is_empty())
        .unwrap_or_else(|| DEFAULT_GATEWAY_URL.to_string());
    let gateway_secret = std::env::var("REPORTIST_AI_GATEWAY_SECRET").unwrap_or_default();
    let ffmpeg_path = std::env::var("FFMPEG_PATH").unwrap_or_default();
    let music_concurrency = std::env::var("MUSIC_CONCURRENCY")
        .ok()
        .and_then(|v| v.parse::<usize>().ok())
        .unwrap_or(1)
        .clamp(1, 3);

    let store = ProjectStore::new(&data_dir);
    reconcile_interrupted_projects(&store);
    let settings = SettingsStore::new(&data_dir);
    let effective = settings.resolve(&gateway_url, &gateway_secret);
    let gateway = GatewayClient::new(&effective.base_url, &effective.secret);

    let state = Arc::new(AppState {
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
    });

    let router = build_router(state.clone());
    let addr = SocketAddr::from(([127, 0, 0, 1], port));
    let listener = tokio::net::TcpListener::bind(addr).await.expect("포트를 열지 못했어요");
    println!("[kids-music-studio] API 서버가 http://127.0.0.1:{port} 에서 실행 중이에요.");
    println!("[kids-music-studio] 데이터 폴더: {}", state.store.data_root.display());
    if !state.gateway.is_configured() {
        println!("[kids-music-studio] 게이트웨이 시크릿이 비어 있어요. 화면 ⚙ 설정에서 입력해 주세요.");
    }
    axum::serve(listener, router).await.expect("서버 오류");
}
