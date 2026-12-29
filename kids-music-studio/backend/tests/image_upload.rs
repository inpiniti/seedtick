// 이미지 업로드 라우터 회귀 테스트 — 2MB를 넘는 이미지도 multipart/JSON으로 성공하고,
// 20MB를 넘는 파일은 add_image의 파일별 검증으로 거부되어야 한다.
use std::collections::HashMap;
use std::io::Cursor;
use std::sync::{Arc, Mutex};

use base64::Engine;
use kids_music_backend::ffmpeg::FfmpegRunner;
use kids_music_backend::gateway::GatewayClient;
use kids_music_backend::presets::MAX_IMAGE_UPLOAD_BYTES;
use kids_music_backend::server::build_router;
use kids_music_backend::store::{AppState, ProjectStore, SettingsStore};

struct TestServer {
    base_url: String,
    client: reqwest::Client,
    handle: tokio::task::JoinHandle<()>,
    _tmp: tempfile::TempDir,
}

impl Drop for TestServer {
    fn drop(&mut self) {
        self.handle.abort();
    }
}

async fn start_server() -> TestServer {
    let tmp = tempfile::tempdir().expect("tempdir");
    let data_dir = tmp.path().join("data");
    let store = ProjectStore::new(&data_dir);
    let state = Arc::new(AppState {
        store,
        settings: SettingsStore::new(&data_dir),
        bus: Default::default(),
        gateway: GatewayClient::new("", ""),
        ffmpeg: FfmpegRunner::new(String::new()),
        env_gateway_url: String::new(),
        env_gateway_secret: String::new(),
        music_concurrency: 1,
        music_running: Mutex::new(HashMap::new()),
        clips_running: Mutex::new(HashMap::new()),
        render_running: Mutex::new(HashMap::new()),
    });
    let app = build_router(state);
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0")
        .await
        .expect("listener");
    let addr = listener.local_addr().expect("addr");
    let handle = tokio::spawn(async move {
        let _ = axum::serve(listener, app).await;
    });
    let client = reqwest::Client::builder()
        .no_proxy()
        .build()
        .expect("http client");
    TestServer {
        base_url: format!("http://{addr}"),
        client,
        handle,
        _tmp: tmp,
    }
}

async fn create_project(server: &TestServer) -> String {
    let response = server
        .client
        .post(format!("{}/api/projects", server.base_url))
        .json(&serde_json::json!({ "name": "업로드 테스트" }))
        .send()
        .await
        .expect("프로젝트 생성 요청");
    assert_eq!(response.status(), 201);
    let body: serde_json::Value = response.json().await.expect("프로젝트 생성 응답");
    body["project"]["id"]
        .as_str()
        .expect("project.id")
        .to_string()
}

/// 압축이 잘 되지 않는 난수 픽셀 PNG를 만든다 (2MB 초과 업로드용).
fn noisy_png(width: u32, height: u32) -> Vec<u8> {
    let mut img = image::RgbaImage::new(width, height);
    let mut state: u64 = 0x2545_f491_4f6c_dd1d;
    for pixel in img.pixels_mut() {
        state ^= state << 13;
        state ^= state >> 7;
        state ^= state << 17;
        let bytes = state.to_le_bytes();
        *pixel = image::Rgba([bytes[0], bytes[1], bytes[2], bytes[3]]);
    }
    let mut png = Vec::new();
    image::DynamicImage::ImageRgba8(img)
        .write_to(&mut Cursor::new(&mut png), image::ImageFormat::Png)
        .expect("PNG 인코딩");
    png
}

fn multipart_body(boundary: &str, files: &[(&str, &[u8])]) -> Vec<u8> {
    let mut body = Vec::new();
    for (file_name, bytes) in files {
        body.extend_from_slice(
            format!(
                "--{boundary}\r\nContent-Disposition: form-data; name=\"files\"; filename=\"{file_name}\"\r\nContent-Type: image/png\r\n\r\n"
            )
            .as_bytes(),
        );
        body.extend_from_slice(bytes);
        body.extend_from_slice(b"\r\n");
    }
    body.extend_from_slice(format!("--{boundary}--\r\n").as_bytes());
    body
}

#[tokio::test]
async fn multipart_upload_accepts_images_larger_than_two_megabytes() {
    let server = start_server().await;
    let project_id = create_project(&server).await;
    let png = noisy_png(900, 900);
    assert!(png.len() > 2 * 1024 * 1024, "픽스처가 2MB를 넘어야 해요: {}", png.len());

    let boundary = "kids-music-upload-boundary";
    let body = multipart_body(boundary, &[("scene-a.png", &png), ("scene-b.png", &png)]);
    let response = server
        .client
        .post(format!("{}/api/projects/{project_id}/images", server.base_url))
        .header(
            "content-type",
            format!("multipart/form-data; boundary={boundary}"),
        )
        .body(body)
        .send()
        .await
        .expect("업로드 요청");
    assert_eq!(response.status(), 200, "2MB 초과 multipart 업로드가 성공해야 해요");
    let result: serde_json::Value = response.json().await.expect("업로드 응답");
    assert_eq!(result["images"].as_array().map(|items| items.len()), Some(2));
    assert!(result["skipped"].as_array().map(|items| items.is_empty()).unwrap_or(false));
    assert_eq!(
        result["project"]["images"].as_array().map(|items| items.len()),
        Some(2)
    );
}

#[tokio::test]
async fn multipart_upload_rejects_image_over_twenty_megabytes() {
    let server = start_server().await;
    let project_id = create_project(&server).await;
    let huge = vec![0u8; MAX_IMAGE_UPLOAD_BYTES + 1];

    let boundary = "kids-music-upload-boundary";
    let body = multipart_body(boundary, &[("too-big.png", &huge)]);
    let response = server
        .client
        .post(format!("{}/api/projects/{project_id}/images", server.base_url))
        .header(
            "content-type",
            format!("multipart/form-data; boundary={boundary}"),
        )
        .body(body)
        .send()
        .await
        .expect("업로드 요청");
    assert_eq!(response.status(), 400, "20MB 초과 파일은 거부되어야 해요");
    let result: serde_json::Value = response.json().await.expect("거부 응답");
    let message = result["error"].as_str().unwrap_or("");
    assert!(message.contains("20MB"), "거부 사유에 20MB 안내가 있어야 해요: {message}");
}

#[tokio::test]
async fn json_data_url_upload_accepts_images_larger_than_two_megabytes() {
    let server = start_server().await;
    let project_id = create_project(&server).await;
    let png = noisy_png(900, 900);
    let encoded = base64::engine::general_purpose::STANDARD.encode(&png);

    let response = server
        .client
        .post(format!("{}/api/projects/{project_id}/images", server.base_url))
        .json(&serde_json::json!({
            "dataUrl": format!("data:image/png;base64,{encoded}"),
            "fileName": "json-scene.png",
        }))
        .send()
        .await
        .expect("JSON 업로드 요청");
    assert_eq!(response.status(), 200, "2MB 초과 JSON dataUrl 업로드가 성공해야 해요");
    let result: serde_json::Value = response.json().await.expect("JSON 업로드 응답");
    assert!(result["image"]["fileName"].as_str().is_some());
    assert_eq!(
        result["project"]["images"].as_array().map(|items| items.len()),
        Some(1)
    );
}
