// axum HTTP 서버 — kids-music-studio 로컬 API + 내장 웹 UI 서빙.
// TS의 src/server/app.ts 라우팅과 동일한 엔드포인트를 제공한다.

use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;

use axum::body::Body;
use axum::extract::{DefaultBodyLimit, FromRequest, Multipart, Request, State};
use axum::http::{header, HeaderMap, Method, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::any;
use axum::Router;
use base64::Engine;
use serde_json::{json, Value};

use crate::format::format_gpu_seconds;
use crate::gateway::GatewayError;
use crate::presets::{
    DEFAULT_THEME_KO, MAX_IMAGE_UPLOAD_BYTES, MUSIC_SECONDS_DEFAULT, SCENE_COUNT_DEFAULT,
    SCENE_COUNT_MAX, SCENE_COUNT_MIN, THEME_SUGGESTIONS, TRACK_COUNT_DEFAULT, TRACK_COUNT_MAX,
    TRACK_COUNT_MIN,
};
use crate::services::{
    add_image, apply_plan, build_thumbnail, content_type_for, delete_render, reorder_images,
    reorder_tracks, start_loop_clip, start_music_batch, start_render, update_image, update_track,
    youtube_pack_response, MusicGenerateOptions, SaveImageInput,
};
use crate::store::{is_valid_project_id, AppState};
use crate::timeline::build_timeline;
use crate::types::{AlbumPlan, OutputConfig, Project, TimelineConfig};

pub type SharedState = Arc<AppState>;

/// 멀티파트 한 번에 올릴 수 있는 이미지 최대 장수(프론트 안내 기준 5~10장 + 여유).
const IMAGE_UPLOAD_BATCH_MAX: usize = 12;
/// 이미지 멀티파트 본문 최대 크기 — 파일당 20MB × 12장 + 멀티파트 헤더/필드 여유.
/// axum Multipart 기본 한도(2MB)에 걸려 큰 이미지 업로드가 연결 끊김으로 실패하던 문제를 막는다.
const IMAGE_UPLOAD_BODY_LIMIT_BYTES: usize = MAX_IMAGE_UPLOAD_BYTES * IMAGE_UPLOAD_BATCH_MAX + 1024 * 1024;
/// JSON(dataUrl/bytesBase64) 이미지 업로드 본문 최대 크기 — base64(약 1.33배) + JSON 여유 포함.
const IMAGE_UPLOAD_JSON_LIMIT_BYTES: usize = MAX_IMAGE_UPLOAD_BYTES * 2;
/// 일반 JSON 요청 본문 한도.
const DEFAULT_JSON_BODY_LIMIT_BYTES: usize = 2 * 1024 * 1024;

pub fn build_router(state: SharedState) -> Router {
    Router::new()
        .fallback(any(handle_request))
        // 파일별 20MB 제한은 add_image가 검증하므로, 라우터 본문 한도는 배치 업로드 전체를 받도록 넓힌다.
        .layer(DefaultBodyLimit::max(IMAGE_UPLOAD_BODY_LIMIT_BYTES))
        .with_state(state)
}

// ---------------------------------------------------------------------------
// 응답 헬퍼
// ---------------------------------------------------------------------------

fn json_response(status: StatusCode, body: Value) -> Response {
    (
        status,
        [
            (header::CONTENT_TYPE, "application/json; charset=utf-8"),
            (header::CACHE_CONTROL, "no-store"),
        ],
        body.to_string(),
    )
        .into_response()
}

fn ok_json(body: Value) -> Response {
    json_response(StatusCode::OK, body)
}

fn error_json(status: StatusCode, message: &str, code: Option<&str>) -> Response {
    let mut body = json!({ "error": message });
    if let Some(code) = code {
        body["code"] = json!(code);
    }
    json_response(status, body)
}

fn gateway_error_response(error: &GatewayError) -> Response {
    let status = if (400..600).contains(&error.status) {
        StatusCode::from_u16(error.status).unwrap_or(StatusCode::BAD_GATEWAY)
    } else {
        StatusCode::BAD_GATEWAY
    };
    error_json(status, &error.message, Some(&error.code))
}

// ---------------------------------------------------------------------------
// 요청 라우팅
// ---------------------------------------------------------------------------

async fn handle_request(State(state): State<SharedState>, request: Request) -> Response {
    let method = request.method().clone();
    let uri = request.uri().clone();
    let path = uri.path().trim_end_matches('/').to_string();
    let path = if path.is_empty() { "/".to_string() } else { path };
    let query = parse_query(uri.query().unwrap_or(""));

    if method == Method::OPTIONS {
        return Response::builder()
            .status(StatusCode::NO_CONTENT)
            .header("Access-Control-Allow-Origin", "*")
            .header("Access-Control-Allow-Methods", "GET, POST, PATCH, DELETE, OPTIONS")
            .header("Access-Control-Allow-Headers", "Content-Type")
            .body(Body::empty())
            .unwrap();
    }

    let segments: Vec<&str> = path.trim_start_matches('/').split('/').filter(|s| !s.is_empty()).collect();

    // API 라우트
    if segments.first() == Some(&"api") {
        return handle_api(state, method, &path, &segments, &query, request).await;
    }

    // 정적 웹 UI (내장 자산)
    serve_static(&path).await
}

async fn handle_api(
    state: SharedState,
    method: Method,
    path: &str,
    segments: &[&str],
    query: &HashMap<String, String>,
    request: Request,
) -> Response {
    if path == "/api/health" && method == Method::GET {
        return ok_json(json!({ "ok": true, "at": crate::store::now_iso() }));
    }

    if path == "/api/system" && method == Method::GET {
        let ffmpeg_info = state.ffmpeg.get_info().await;
        let settings = state.public_settings();
        let effective = state
            .settings
            .resolve(&state.env_gateway_url, &state.env_gateway_secret);
        return ok_json(json!({
            "gatewayConfigured": state.gateway.is_configured(),
            "gatewayUrl": effective.base_url,
            "dataDir": state.store.data_root.to_string_lossy(),
            "ffmpeg": ffmpeg_info,
            "platform": std::env::consts::OS,
            "settings": settings,
        }));
    }

    if path == "/api/presets" && method == Method::GET {
        return ok_json(json!({ "themeSuggestions": THEME_SUGGESTIONS }));
    }

    // 설정
    if path == "/api/settings" && method == Method::GET {
        return ok_json(json!({ "settings": state.public_settings() }));
    }
    if path == "/api/settings" && method == Method::PATCH {
        let Ok(body) = read_json_body(request).await else {
            return error_json(StatusCode::BAD_REQUEST, "JSON 본문을 해석할 수 없어요.", None);
        };
        let url_patch: Option<Option<String>> = match body.get("gatewayUrl") {
            None => None,
            Some(Value::Null) => Some(None),
            Some(Value::String(s)) => {
                let trimmed = s.trim();
                if trimmed.is_empty() {
                    Some(None)
                } else {
                    match reqwest::Url::parse(trimmed) {
                        Ok(parsed) if matches!(parsed.scheme(), "http" | "https") => Some(Some(trimmed.to_string())),
                        _ => {
                            return error_json(
                                StatusCode::BAD_REQUEST,
                                "게이트웨이 주소는 http:// 또는 https:// 로 시작해야 해요.",
                                None,
                            )
                        }
                    }
                }
            }
            _ => {
                return error_json(StatusCode::BAD_REQUEST, "게이트웨이 주소는 문자열이어야 해요.", None);
            }
        };
        let secret_patch: Option<Option<String>> = match body.get("gatewaySecret") {
            None => None,
            Some(Value::Null) => Some(None),
            Some(Value::String(s)) => {
                if s.trim().len() > 512 {
                    return error_json(StatusCode::BAD_REQUEST, "시크릿이 너무 길어요.", None);
                }
                Some(if s.trim().is_empty() { None } else { Some(s.trim().to_string()) })
            }
            _ => {
                return error_json(StatusCode::BAD_REQUEST, "시크릿은 문자열이어야 해요.", None);
            }
        };
        state.settings.update(url_patch, secret_patch);
        state.sync_gateway_from_settings();
        return ok_json(json!({
            "ok": true,
            "settings": state.public_settings(),
            "gatewayConfigured": state.gateway.is_configured(),
        }));
    }
    if path == "/api/settings/test" && method == Method::POST {
        if !state.gateway.is_configured() {
            return error_json(
                StatusCode::BAD_REQUEST,
                "게이트웨이 시크릿이 설정되지 않았어요. 시크릿을 먼저 입력해 주세요.",
                Some("GATEWAY_NOT_CONFIGURED"),
            );
        }
        return match state.gateway.get_music_quota(true).await {
            Ok(quota) => ok_json(json!({
                "ok": true,
                "message": "게이트웨이에 연결됐어요.",
                "quota": {
                    "total_remaining_seconds": quota.total_remaining_seconds,
                    "available_key_count": quota.available_key_count,
                    "key_count": quota.key_count,
                },
            })),
            Err(error) => gateway_error_response(&error),
        };
    }

    if path == "/api/music/quota" && method == Method::GET {
        let refresh = query.get("refresh").map(|v| v == "1" || v == "true").unwrap_or(false);
        return match state.gateway.get_music_quota(refresh).await {
            Ok(quota) => ok_json(serde_json::to_value(quota).unwrap_or(json!({}))),
            Err(error) => gateway_error_response(&error),
        };
    }

    if path == "/api/projects" && method == Method::GET {
        let projects = state.store.list();
        return ok_json(json!({ "projects": projects }));
    }

    if path == "/api/projects" && method == Method::POST {
        let body = read_json_body(request).await.unwrap_or(json!({}));
        let name = body.get("name").and_then(|v| v.as_str());
        return match state.store.create(name) {
            Ok(project) => json_response(StatusCode::CREATED, json!({ "project": project })),
            Err(message) => error_json(StatusCode::INTERNAL_SERVER_ERROR, &message, None),
        };
    }

    if segments.len() >= 3 && segments[1] == "projects" {
        let project_id = segments[2];
        if !is_valid_project_id(project_id) {
            return error_json(StatusCode::BAD_REQUEST, "프로젝트 ID가 올바르지 않아요.", None);
        }
        let rest = &segments[3..];
        return handle_project_route(state, method, project_id, rest, query, request).await;
    }

    error_json(StatusCode::NOT_FOUND, "요청한 API를 찾을 수 없어요.", None)
}

fn require_project(state: &AppState, project_id: &str) -> Result<Project, Response> {
    if !state.store.exists(project_id) {
        return Err(error_json(
            StatusCode::NOT_FOUND,
            &format!("프로젝트를 찾을 수 없어요: {project_id}"),
            None,
        ));
    }
    state
        .store
        .load(project_id)
        .map_err(|e| error_json(StatusCode::INTERNAL_SERVER_ERROR, &e.to_string(), None))
}

async fn handle_project_route(
    state: SharedState,
    method: Method,
    project_id: &str,
    rest: &[&str],
    query: &HashMap<String, String>,
    request: Request,
) -> Response {
    // SSE 이벤트 스트림
    if method == Method::GET && rest == ["events"] {
        if let Err(response) = require_project(&state, project_id) {
            return response;
        }
        return sse_response(state, project_id.to_string());
    }

    if method == Method::GET && rest == ["timeline"] {
        return match require_project(&state, project_id) {
            Ok(project) => {
                let timeline = build_timeline(&project.tracks, &project.images, &project.timeline);
                ok_json(json!({ "timeline": timeline }))
            }
            Err(response) => response,
        };
    }

    if method == Method::GET && rest == ["youtube-pack"] {
        if let Err(response) = require_project(&state, project_id) {
            return response;
        }
        return match youtube_pack_response(&state, project_id) {
            Ok((json_text, text)) => {
                if query.get("format").map(|v| v == "text").unwrap_or(false) {
                    Response::builder()
                        .status(StatusCode::OK)
                        .header(header::CONTENT_TYPE, "text/plain; charset=utf-8")
                        .header(
                            header::CONTENT_DISPOSITION,
                            "attachment; filename=\"youtube-upload-pack.txt\"; filename*=UTF-8''youtube-upload-pack.txt",
                        )
                        .body(Body::from(text))
                        .unwrap()
                } else {
                    Response::builder()
                        .status(StatusCode::OK)
                        .header(header::CONTENT_TYPE, "application/json; charset=utf-8")
                        .body(Body::from(json_text))
                        .unwrap()
                }
            }
            Err(message) => error_json(StatusCode::INTERNAL_SERVER_ERROR, &message, None),
        };
    }

    if method == Method::POST && rest == ["plan"] {
        let project = match require_project(&state, project_id) {
            Ok(project) => project,
            Err(response) => return response,
        };
        let body = read_json_body(request).await.unwrap_or(json!({}));
        let theme_ko = body
            .get("themeKo")
            .and_then(|v| v.as_str())
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .or_else(|| {
                let t = project.theme_ko.trim();
                if t.is_empty() { None } else { Some(t.to_string()) }
            })
            .unwrap_or_else(|| DEFAULT_THEME_KO.to_string());
        let track_count = body.get("trackCount").and_then(|v| v.as_i64());
        let scene_count = body.get("sceneCount").and_then(|v| v.as_i64());
        let _ = (TRACK_COUNT_DEFAULT, TRACK_COUNT_MIN, TRACK_COUNT_MAX, SCENE_COUNT_DEFAULT, SCENE_COUNT_MIN, SCENE_COUNT_MAX);
        let plan: AlbumPlan = crate::planner::PlannerService::plan(&state.gateway, &theme_ko, track_count, scene_count).await;
        return match apply_plan(&state, project_id, &theme_ko, &plan) {
            Ok(updated) => ok_json(json!({ "project": updated, "plan": plan })),
            Err(message) => error_json(StatusCode::INTERNAL_SERVER_ERROR, &message, None),
        };
    }

    if method == Method::POST && rest == ["music"] {
        if let Err(response) = require_project(&state, project_id) {
            return response;
        }
        let body = read_json_body(request).await.unwrap_or(json!({}));
        let track_ids = body
            .get("trackIds")
            .and_then(|v| v.as_array())
            .map(|items| items.iter().filter_map(|v| v.as_str().map(|s| s.to_string())).collect::<Vec<_>>());
        let options = MusicGenerateOptions {
            track_ids,
            seconds: body.get("seconds").and_then(|v| v.as_f64()),
            concurrency: body
                .get("concurrency")
                .and_then(|v| v.as_u64())
                .map(|v| v as usize)
                .or(Some(state.music_concurrency)),
            regenerate: body.get("regenerate").and_then(|v| v.as_bool()).unwrap_or(false),
        };
        return match start_music_batch(state.clone(), project_id, options) {
            Ok(result) if result.started => ok_json(json!({ "ok": true, "trackIds": result.track_ids })),
            Ok(result) => error_json(
                StatusCode::CONFLICT,
                result.message.as_deref().unwrap_or("음악 생성을 시작할 수 없어요."),
                None,
            ),
            Err(message) => error_json(StatusCode::INTERNAL_SERVER_ERROR, &message, None),
        };
    }

    if method == Method::POST && rest == ["music", "cancel"] {
        if let Err(response) = require_project(&state, project_id) {
            return response;
        }
        let cancelled = state
            .music_running
            .lock()
            .unwrap()
            .get(project_id)
            .map(|flag| {
                flag.store(true, Ordering::Relaxed);
                true
            })
            .unwrap_or(false);
        return ok_json(json!({ "ok": true, "cancelled": cancelled }));
    }

    if method == Method::POST && rest == ["music", "reorder"] {
        if let Err(response) = require_project(&state, project_id) {
            return response;
        }
        let body = read_json_body(request).await.unwrap_or(json!({}));
        let Some(order) = body.get("order").and_then(|v| v.as_array()) else {
            return error_json(StatusCode::BAD_REQUEST, "order 배열이 필요해요.", None);
        };
        let order: Vec<String> = order.iter().filter_map(|v| v.as_str().map(|s| s.to_string())).collect();
        return match reorder_tracks(&state, project_id, &order) {
            Ok(()) => ok_json(json!({ "ok": true })),
            Err(message) => error_json(StatusCode::INTERNAL_SERVER_ERROR, &message, None),
        };
    }

    if rest.len() == 2 && rest[0] == "music" {
        if let Err(response) = require_project(&state, project_id) {
            return response;
        }
        let track_id = rest[1];
        if method == Method::PATCH {
            let body = read_json_body(request).await.unwrap_or(json!({}));
            return match update_track(&state, project_id, track_id, &body) {
                Ok(Some(track)) => ok_json(json!({ "track": track })),
                Ok(None) => error_json(StatusCode::NOT_FOUND, "곡을 찾을 수 없어요.", None),
                Err(message) => error_json(StatusCode::INTERNAL_SERVER_ERROR, &message, None),
            };
        }
        if method == Method::DELETE {
            return match crate::services::remove_track(&state, project_id, track_id) {
                Ok(true) => ok_json(json!({ "ok": true })),
                Ok(false) => error_json(StatusCode::NOT_FOUND, "곡을 찾을 수 없어요.", None),
                Err(message) => error_json(StatusCode::INTERNAL_SERVER_ERROR, &message, None),
            };
        }
    }

    if method == Method::POST && rest == ["images"] {
        if let Err(response) = require_project(&state, project_id) {
            return response;
        }
        let content_type = request
            .headers()
            .get(header::CONTENT_TYPE)
            .and_then(|v| v.to_str().ok())
            .unwrap_or("")
            .to_string();
        if content_type.contains("multipart/form-data") {
            return handle_multipart_images(state, project_id, request).await;
        }
        // JSON dataUrl/bytesBase64는 base64 팽창을 감안해 이미지 한도만큼 본문을 허용한다.
        let body = match read_json_body_with_limit(request, IMAGE_UPLOAD_JSON_LIMIT_BYTES).await {
            Ok(body) => body,
            Err(_) => return error_json(StatusCode::BAD_REQUEST, "JSON 본문을 해석할 수 없어요.", None),
        };
        let (bytes, mime_type) = if let Some(data_url) = body.get("dataUrl").and_then(|v| v.as_str()) {
            let Some(rest) = data_url.strip_prefix("data:") else {
                return error_json(StatusCode::BAD_REQUEST, "dataUrl 형식이 올바르지 않아요.", None);
            };
            let Some((meta, payload)) = rest.split_once(',') else {
                return error_json(StatusCode::BAD_REQUEST, "dataUrl 형식이 올바르지 않아요.", None);
            };
            let mime = meta.split(';').next().unwrap_or("image/png").to_string();
            let Ok(decoded) = base64::engine::general_purpose::STANDARD.decode(payload.trim()) else {
                return error_json(StatusCode::BAD_REQUEST, "dataUrl 형식이 올바르지 않아요.", None);
            };
            (decoded, Some(mime))
        } else if let Some(b64) = body.get("bytesBase64").and_then(|v| v.as_str()).filter(|s| !s.is_empty()) {
            let Ok(decoded) = base64::engine::general_purpose::STANDARD.decode(b64) else {
                return error_json(StatusCode::BAD_REQUEST, "dataUrl 형식이 올바르지 않아요.", None);
            };
            (decoded, body.get("mimeType").and_then(|v| v.as_str()).map(|s| s.to_string()))
        } else {
            return error_json(StatusCode::BAD_REQUEST, "dataUrl 또는 bytesBase64가 필요해요.", None);
        };
        let input = SaveImageInput {
            bytes,
            original_name: body.get("fileName").and_then(|v| v.as_str()).map(|s| s.to_string()),
            label_ko: body.get("labelKo").and_then(|v| v.as_str()).map(|s| s.to_string()),
            prompt_en: body.get("promptEn").and_then(|v| v.as_str()).map(|s| s.to_string()),
            mime_type,
        };
        return match add_image(&state, project_id, input) {
            Ok(result) if !result.skipped => {
                let project = state.store.load(project_id).ok();
                ok_json(json!({ "image": result.image, "project": project }))
            }
            Ok(result) => error_json(
                StatusCode::BAD_REQUEST,
                result.reason.as_deref().unwrap_or("이미지를 추가하지 못했어요."),
                None,
            ),
            Err(message) => error_json(StatusCode::INTERNAL_SERVER_ERROR, &message, None),
        };
    }

    if method == Method::POST && rest == ["images", "reorder"] {
        if let Err(response) = require_project(&state, project_id) {
            return response;
        }
        let body = read_json_body(request).await.unwrap_or(json!({}));
        let Some(order) = body.get("order").and_then(|v| v.as_array()) else {
            return error_json(StatusCode::BAD_REQUEST, "order 배열이 필요해요.", None);
        };
        let order: Vec<String> = order.iter().filter_map(|v| v.as_str().map(|s| s.to_string())).collect();
        return match reorder_images(&state, project_id, &order) {
            Ok(()) => ok_json(json!({ "ok": true })),
            Err(message) => error_json(StatusCode::INTERNAL_SERVER_ERROR, &message, None),
        };
    }

    if rest.len() == 2 && rest[0] == "images" {
        if let Err(response) = require_project(&state, project_id) {
            return response;
        }
        let image_id = rest[1];
        if method == Method::PATCH {
            let body = read_json_body(request).await.unwrap_or(json!({}));
            return match update_image(
                &state,
                project_id,
                image_id,
                body.get("labelKo").and_then(|v| v.as_str()),
                body.get("promptEn").and_then(|v| v.as_str()),
                body.get("isThumbnail").and_then(|v| v.as_bool()),
            ) {
                Ok(Some(image)) => ok_json(json!({ "image": image })),
                Ok(None) => error_json(StatusCode::NOT_FOUND, "이미지를 찾을 수 없어요.", None),
                Err(message) => error_json(StatusCode::INTERNAL_SERVER_ERROR, &message, None),
            };
        }
        if method == Method::DELETE {
            return match crate::services::remove_image(&state, project_id, image_id) {
                Ok(true) => ok_json(json!({ "ok": true })),
                Ok(false) => error_json(StatusCode::NOT_FOUND, "이미지를 찾을 수 없어요.", None),
                Err(message) => error_json(StatusCode::INTERNAL_SERVER_ERROR, &message, None),
            };
        }
    }

    if method == Method::POST && rest.len() == 3 && rest[0] == "images" && rest[2] == "clip" {
        if let Err(response) = require_project(&state, project_id) {
            return response;
        }
        let body = read_json_body(request).await.unwrap_or(json!({}));
        return match start_loop_clip(
            &state,
            project_id,
            rest[1],
            body.get("promptEn").and_then(|v| v.as_str()),
            body.get("seconds").and_then(|v| v.as_f64()),
            body.get("seed").and_then(|v| v.as_f64()),
        ) {
            Ok(Ok(())) => ok_json(json!({ "ok": true })),
            Ok(Err(message)) => error_json(StatusCode::CONFLICT, &message, None),
            Err(message) => error_json(StatusCode::INTERNAL_SERVER_ERROR, &message, None),
        };
    }

    if method == Method::POST && rest.len() == 4 && rest[0] == "images" && rest[2] == "clip" && rest[3] == "cancel" {
        if let Err(response) = require_project(&state, project_id) {
            return response;
        }
        let key = format!("{project_id}:{}", rest[1]);
        let cancelled = state
            .clips_running
            .lock()
            .unwrap()
            .get(&key)
            .map(|flag| {
                flag.store(true, Ordering::Relaxed);
                true
            })
            .unwrap_or(false);
        return ok_json(json!({ "ok": true, "cancelled": cancelled }));
    }

    if method == Method::POST && rest.len() == 2 && rest[0] == "clips" {
        if let Err(response) = require_project(&state, project_id) {
            return response;
        }
        return match start_loop_clip(&state, project_id, rest[1], None, None, None) {
            Ok(Ok(())) => ok_json(json!({ "ok": true })),
            Ok(Err(message)) => error_json(StatusCode::CONFLICT, &message, None),
            Err(message) => error_json(StatusCode::INTERNAL_SERVER_ERROR, &message, None),
        };
    }

    if rest.is_empty() {
        if method == Method::GET {
            return match require_project(&state, project_id) {
                Ok(project) => ok_json(json!({ "project": project })),
                Err(response) => response,
            };
        }
        if method == Method::PATCH {
            let project = match require_project(&state, project_id) {
                Ok(project) => project,
                Err(response) => return response,
            };
            let body = read_json_body(request).await.unwrap_or(json!({}));
            let updated = apply_project_patch(&state, project_id, &project, &body);
            return match updated {
                Ok(updated) => {
                    state.emit_project(project_id);
                    ok_json(json!({ "project": updated }))
                }
                Err(message) => error_json(StatusCode::INTERNAL_SERVER_ERROR, &message, None),
            };
        }
        if method == Method::DELETE {
            if let Err(response) = require_project(&state, project_id) {
                return response;
            }
            return match state.store.delete(project_id) {
                Ok(()) => ok_json(json!({ "ok": true })),
                Err(e) => error_json(StatusCode::INTERNAL_SERVER_ERROR, &e.to_string(), None),
            };
        }
    }

    if method == Method::POST && rest == ["thumbnail"] {
        let project = match require_project(&state, project_id) {
            Ok(project) => project,
            Err(response) => return response,
        };
        let body = read_json_body(request).await.unwrap_or(json!({}));
        let image_id = body.get("imageId").and_then(|v| v.as_str());
        let title = body.get("title").and_then(|v| v.as_str());
        let duration_label = body.get("durationLabel").and_then(|v| v.as_str());
        let _ = project;
        return match build_thumbnail(&state, project_id, image_id, title, duration_label) {
            Ok(url) => ok_json(json!({ "ok": true, "fileName": "thumbnail.png", "url": url })),
            Err(message) => error_json(StatusCode::BAD_REQUEST, &message, None),
        };
    }

    if method == Method::POST && rest == ["renders"] {
        if let Err(response) = require_project(&state, project_id) {
            return response;
        }
        let body = read_json_body(request).await.unwrap_or(json!({}));
        let options = crate::render::RenderOptions {
            resolution: body.get("resolution").and_then(|v| v.as_str()).map(|s| s.to_string()),
            encoder: body.get("encoder").and_then(|v| v.as_str()).map(|s| s.to_string()),
            crf: body.get("crf").and_then(|v| v.as_i64()),
            bitrate_kbps: body.get("bitrateKbps").and_then(|v| v.as_i64()),
            fps: body.get("fps").and_then(|v| v.as_i64()),
            cancel: Arc::new(AtomicBool::new(false)),
        };
        return match start_render(&state, project_id, options) {
            Ok(result) if result.job.is_some() => {
                let project = state.store.load(project_id).ok();
                ok_json(json!({ "job": result.job, "project": project }))
            }
            Ok(result) => error_json(
                StatusCode::CONFLICT,
                result.message.as_deref().unwrap_or("렌더링을 시작할 수 없어요."),
                None,
            ),
            Err(message) => error_json(StatusCode::INTERNAL_SERVER_ERROR, &message, None),
        };
    }

    if method == Method::POST && rest == ["renders", "cancel"] {
        if let Err(response) = require_project(&state, project_id) {
            return response;
        }
        let cancelled = state
            .render_running
            .lock()
            .unwrap()
            .get(project_id)
            .map(|flag| {
                flag.store(true, Ordering::Relaxed);
                true
            })
            .unwrap_or(false);
        return ok_json(json!({ "ok": true, "cancelled": cancelled }));
    }

    if method == Method::DELETE && rest.len() == 2 && rest[0] == "renders" {
        if let Err(response) = require_project(&state, project_id) {
            return response;
        }
        return match delete_render(&state, project_id, rest[1]) {
            Ok(true) => ok_json(json!({ "ok": true })),
            Ok(false) => error_json(StatusCode::NOT_FOUND, "렌더 기록을 찾을 수 없어요.", None),
            Err(message) => error_json(StatusCode::CONFLICT, &message, None),
        };
    }

    if method == Method::GET && rest.len() >= 2 && rest[0] == "files" {
        if let Err(response) = require_project(&state, project_id) {
            return response;
        }
        let subdir = rest[1];
        let file_name = percent_decode(&rest[2..].join("/"));
        return serve_project_file(&state, project_id, subdir, &file_name, query, request.headers()).await;
    }

    error_json(StatusCode::NOT_FOUND, "요청한 API를 찾을 수 없어요.", None)
}

// ---------------------------------------------------------------------------
// 프로젝트 PATCH
// ---------------------------------------------------------------------------

fn apply_project_patch(state: &AppState, project_id: &str, project: &Project, body: &Value) -> Result<Project, String> {
    let mut next_timeline: TimelineConfig = project.timeline.clone();
    let mut next_output: OutputConfig = project.output.clone();
    let mut name = project.name.clone();
    let mut theme_ko = project.theme_ko.clone();

    if let Some(value) = body.get("name").and_then(|v| v.as_str()) {
        if !value.trim().is_empty() {
            name = value.trim().chars().take(80).collect();
        }
    }
    if let Some(value) = body.get("themeKo").and_then(|v| v.as_str()) {
        theme_ko = value.trim().chars().take(200).collect();
    }
    if let Some(t) = body.get("timeline").and_then(|v| v.as_object()) {
        if let Some(mode) = t.get("loopMode").and_then(|v| v.as_str()) {
            if ["x1", "repeat", "target"].contains(&mode) {
                next_timeline.loop_mode = mode.to_string();
            }
        }
        if let Some(v) = t.get("repeatCount").and_then(|v| v.as_i64()) {
            next_timeline.repeat_count = v.clamp(1, 30);
        }
        if let Some(v) = t.get("targetMinutes").and_then(|v| v.as_i64()) {
            next_timeline.target_minutes = v.clamp(1, 180);
        }
        if let Some(v) = t.get("beatsPerSlide").and_then(|v| v.as_i64()) {
            next_timeline.beats_per_slide = v.clamp(1, 64);
        }
        if let Some(v) = t.get("crossfadeSec").and_then(|v| v.as_f64()) {
            next_timeline.crossfade_sec = ((v * 10.0).round() / 10.0).clamp(0.0, 5.0);
        }
        if let Some(ids) = t.get("selectedTrackIds").and_then(|v| v.as_array()) {
            next_timeline.selected_track_ids = ids.iter().filter_map(|v| v.as_str().map(|s| s.to_string())).collect();
        }
        if let Some(v) = t.get("showOverlay").and_then(|v| v.as_bool()) {
            next_timeline.show_overlay = v;
        }
        if let Some(v) = t.get("overlayTitle").and_then(|v| v.as_str()) {
            next_timeline.overlay_title = v.chars().take(60).collect();
        }
        if let Some(v) = t.get("transition").and_then(|v| v.as_str()) {
            if v == "cut" || v == "fade" {
                next_timeline.transition = v.to_string();
            }
        }
    }
    if let Some(o) = body.get("output").and_then(|v| v.as_object()) {
        if let Some(v) = o.get("resolution").and_then(|v| v.as_str()) {
            if v == "1080p" || v == "720p" {
                next_output.resolution = v.to_string();
            }
        }
        if let Some(v) = o.get("fps").and_then(|v| v.as_i64()) {
            next_output.fps = v.clamp(15, 60);
        }
        if let Some(v) = o.get("crf").and_then(|v| v.as_i64()) {
            next_output.crf = v.clamp(14, 30);
        }
        if let Some(v) = o.get("bitrateKbps").and_then(|v| v.as_i64()) {
            next_output.bitrate_kbps = v.clamp(1500, 30000);
        }
        if let Some(v) = o.get("encoder").and_then(|v| v.as_str()) {
            if ["auto", "libx264", "h264_nvenc", "h264_qsv", "h264_amf", "h264_videotoolbox"].contains(&v) {
                next_output.encoder = v.to_string();
            }
        }
    }

    state
        .store
        .update(project_id, |draft| {
            draft.name = name;
            draft.theme_ko = theme_ko;
            draft.timeline = next_timeline;
            draft.output = next_output;
        })
        .map_err(|e| e.to_string())
}

// ---------------------------------------------------------------------------
// 이미지 멀티파트 업로드
// ---------------------------------------------------------------------------

async fn handle_multipart_images(state: SharedState, project_id: &str, request: Request) -> Response {
    let Ok(mut multipart) = Multipart::from_request(request, &()).await else {
        return error_json(StatusCode::BAD_REQUEST, "multipart 본문을 읽지 못했어요.", None);
    };
    let mut added: Vec<crate::types::ImageAsset> = Vec::new();
    let mut skipped: Vec<Value> = Vec::new();
    let mut label_ko: Option<String> = None;
    let mut prompt_en: Option<String> = None;
    loop {
        let field = match multipart.next_field().await {
            Ok(Some(field)) => field,
            Ok(None) => break,
            Err(error) => {
                return error_json(StatusCode::BAD_REQUEST, &format!("업로드 본문이 올바르지 않아요: {error}"), None);
            }
        };
        let name = field.name().unwrap_or("").to_string();
        if name == "labelKo" || name == "promptEn" {
            let value = field.text().await.unwrap_or_default();
            if name == "labelKo" {
                label_ko = Some(value);
            } else {
                prompt_en = Some(value);
            }
            continue;
        }
        if name != "files" && name != "file" {
            continue;
        }
        let file_name = field.file_name().map(|s| s.to_string());
        let mime_type = field.content_type().map(|s| s.to_string());
        let bytes = match field.bytes().await {
            Ok(bytes) => bytes.to_vec(),
            Err(error) => {
                return error_json(StatusCode::BAD_REQUEST, &format!("파일을 읽지 못했어요: {error}"), None);
            }
        };
        let input = SaveImageInput {
            bytes,
            original_name: file_name.clone(),
            mime_type,
            label_ko: if added.is_empty() { label_ko.clone() } else { None },
            prompt_en: if added.is_empty() { prompt_en.clone() } else { None },
        };
        match add_image(&state, project_id, input) {
            Ok(result) if result.skipped => {
                skipped.push(json!({ "name": file_name.unwrap_or_default(), "reason": result.reason }));
            }
            Ok(result) => {
                if let Some(image) = result.image {
                    added.push(image);
                }
            }
            Err(message) => return error_json(StatusCode::INTERNAL_SERVER_ERROR, &message, None),
        }
    }
    if added.is_empty() && !skipped.is_empty() {
        let reason = skipped[0]["reason"].as_str().unwrap_or("이미지를 추가하지 못했어요.");
        return error_json(StatusCode::BAD_REQUEST, reason, None);
    }
    let project = state.store.load(project_id).ok();
    ok_json(json!({ "images": added, "skipped": skipped, "project": project }))
}

// ---------------------------------------------------------------------------
// 파일 서빙 (Range 요청 + 다운로드)
// ---------------------------------------------------------------------------

async fn serve_project_file(
    state: &SharedState,
    project_id: &str,
    subdir: &str,
    file_name: &str,
    query: &HashMap<String, String>,
    headers: &HeaderMap,
) -> Response {
    let Ok(path) = state.store.resolve_file(project_id, subdir, file_name) else {
        return error_json(StatusCode::BAD_REQUEST, "잘못된 파일 경로예요.", None);
    };
    let Ok(bytes) = tokio::fs::read(&path).await else {
        return error_json(StatusCode::NOT_FOUND, "파일을 찾을 수 없어요.", None);
    };
    let total = bytes.len();
    let content_type = content_type_for(file_name);
    let download = query.get("download").map(|v| v == "1").unwrap_or(false);
    let download_name = query.get("name").cloned().unwrap_or_else(|| file_name.to_string());

    let mut builder = Response::builder()
        .header(header::CONTENT_TYPE, content_type)
        .header(header::CACHE_CONTROL, "no-store")
        .header(header::ACCEPT_RANGES, "bytes");
    if download {
        builder = builder.header(
            header::CONTENT_DISPOSITION,
            format!(
                "attachment; filename=\"{}\"; filename*=UTF-8''{}",
                percent_encode(&download_name),
                percent_encode(&download_name)
            ),
        );
    }
    // Range 요청 지원
    if let Some(range) = headers.get(header::RANGE).and_then(|v| v.to_str().ok()) {
        if let Some(rest) = range.strip_prefix("bytes=") {
            let mut parts = rest.split('-');
            let start: usize = parts.next().and_then(|v| v.parse().ok()).unwrap_or(0);
            let end: Option<usize> = parts.next().and_then(|v| v.parse().ok());
            let end = end.unwrap_or(total.saturating_sub(1)).min(total.saturating_sub(1));
            if start <= end && total > 0 {
                let slice = bytes[start..=end].to_vec();
                return builder
                    .status(StatusCode::PARTIAL_CONTENT)
                    .header(header::CONTENT_RANGE, format!("bytes {start}-{end}/{total}"))
                    .header(header::CONTENT_LENGTH, slice.len().to_string())
                    .body(Body::from(slice))
                    .unwrap();
            }
        }
    }
    builder
        .status(StatusCode::OK)
        .header(header::CONTENT_LENGTH, total.to_string())
        .body(Body::from(bytes))
        .unwrap()
}

// ---------------------------------------------------------------------------
// SSE
// ---------------------------------------------------------------------------

fn sse_response(state: SharedState, project_id: String) -> Response {
    use tokio::sync::mpsc;
    let (tx, mut rx) = mpsc::unbounded_channel::<String>();
    let pid = project_id.clone();
    let tx_clone = tx.clone();
    let listener = state.bus.subscribe(&project_id, move |chunk| {
        let _ = tx_clone.send(chunk);
    });
    let _ = tx.send(format!(
        "event: connected\ndata: {}\n\n",
        json!({ "projectId": project_id, "at": crate::store::now_iso() })
    ));

    let state_clone = state.clone();
    let stream = async_stream::stream! {
        let mut heartbeat = tokio::time::interval(std::time::Duration::from_secs(15));
        heartbeat.tick().await;
        loop {
            tokio::select! {
                msg = rx.recv() => {
                    match msg {
                        Some(chunk) => yield Ok::<bytes::Bytes, std::io::Error>(bytes::Bytes::from(chunk)),
                        None => break,
                    }
                }
                _ = heartbeat.tick() => {
                    yield Ok(bytes::Bytes::from(format!(": ping {}\n\n", chrono::Utc::now().timestamp_millis())));
                }
            }
        }
        state_clone.bus.unsubscribe(&pid, &listener);
    };

    Response::builder()
        .status(StatusCode::OK)
        .header(header::CONTENT_TYPE, "text/event-stream; charset=utf-8")
        .header(header::CACHE_CONTROL, "no-cache, no-transform")
        .header(header::CONNECTION, "keep-alive")
        .header("X-Accel-Buffering", "no")
        .body(Body::from_stream(stream))
        .unwrap()
}

// ---------------------------------------------------------------------------
// 내장 정적 자산 서빙
// ---------------------------------------------------------------------------

#[derive(rust_embed::RustEmbed)]
#[folder = "../dist"]
struct Assets;

async fn serve_static(path: &str) -> Response {
    let clean = path.trim_start_matches('/');
    let candidate = if clean.is_empty() { "index.html" } else { clean };
    if let Some(content) = Assets::get(candidate) {
        let mime = mime_guess::from_path(candidate).first_or_octet_stream();
        return Response::builder()
            .status(StatusCode::OK)
            .header(header::CONTENT_TYPE, mime.as_ref())
            .body(Body::from(content.data.into_owned()))
            .unwrap();
    }
    // SPA 폴백
    if !candidate.starts_with("api/") {
        if let Some(index) = Assets::get("index.html") {
            return Response::builder()
                .status(StatusCode::OK)
                .header(header::CONTENT_TYPE, "text/html; charset=utf-8")
                .body(Body::from(index.data.into_owned()))
                .unwrap();
        }
    }
    Response::builder()
        .status(StatusCode::NOT_FOUND)
        .header(header::CONTENT_TYPE, "text/plain; charset=utf-8")
        .body(Body::from("찾을 수 없어요"))
        .unwrap()
}

// ---------------------------------------------------------------------------
// 유틸
// ---------------------------------------------------------------------------

async fn read_json_body(request: Request) -> Result<Value, ()> {
    read_json_body_with_limit(request, DEFAULT_JSON_BODY_LIMIT_BYTES).await
}

async fn read_json_body_with_limit(request: Request, limit: usize) -> Result<Value, ()> {
    let bytes = axum::body::to_bytes(request.into_body(), limit)
        .await
        .map_err(|_| ())?;
    if bytes.is_empty() {
        return Ok(json!({}));
    }
    let text = String::from_utf8_lossy(&bytes);
    if text.trim().is_empty() {
        return Ok(json!({}));
    }
    serde_json::from_str::<Value>(&text).map_err(|_| ())
}

fn parse_query(query: &str) -> HashMap<String, String> {
    let mut map = HashMap::new();
    for pair in query.split('&') {
        if pair.is_empty() {
            continue;
        }
        let (key, value) = pair.split_once('=').unwrap_or((pair, ""));
        map.insert(percent_decode(key), percent_decode(value));
    }
    map
}

fn percent_decode(input: &str) -> String {
    percent_encoding::percent_decode_str(input).decode_utf8_lossy().to_string()
}

fn percent_encode(input: &str) -> String {
    percent_encoding::utf8_percent_encode(input, percent_encoding::NON_ALPHANUMERIC).to_string()
}


// suppress unused import warnings for helpers referenced only in some cfg
#[allow(dead_code)]
fn _unused_format_helper(seconds: f64) -> String {
    format_gpu_seconds(seconds)
}

#[allow(dead_code)]
fn _unused_seconds_default() -> f64 {
    MUSIC_SECONDS_DEFAULT
}
