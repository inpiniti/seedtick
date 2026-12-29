// reportist-ai-gateway HTTP 클라이언트 (Rust, reqwest).
// 텍스트 기획(chat SSE 스트리밍), 음악 생성, 쿼터, LTX-2.3 루프 영상.

use std::sync::RwLock;
use std::time::Duration;

use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::types::MusicQuota;

pub const MUSIC_MODEL_ID: &str = "huggingface/ace-music-v1-flash";
pub const VIDEO_MODEL_ID: &str = "huggingface/ltx-2.3-distilled";

const CHAT_TIMEOUT_MS: u64 = 180_000;
const MUSIC_TIMEOUT_MS: u64 = 360_000;
const VIDEO_TIMEOUT_MS: u64 = 300_000;
const QUOTA_TIMEOUT_MS: u64 = 30_000;

#[derive(Debug, Clone)]
pub struct GatewayError {
    pub message: String,
    pub status: u16,
    pub code: String,
}

impl GatewayError {
    pub fn new(message: impl Into<String>, status: u16, code: impl Into<String>) -> Self {
        GatewayError {
            message: message.into(),
            status,
            code: code.into(),
        }
    }

    /// 게이트웨이 앞단 프록시의 일시적 장애(502/503/504), 연결 실패, 짧은 요청 거부처럼
    /// 잠시 후 다시 시도하면 성공할 수 있는 오류인지 판별한다.
    /// 설정 누락·타임아웃·쿼터 초과는 재시도해도 결과가 같으므로 제외한다.
    pub fn is_transient(&self) -> bool {
        if matches!(
            self.code.as_str(),
            "GATEWAY_NOT_CONFIGURED" | "TIMEOUT" | "EMPTY_AUDIO" | "EMPTY_VIDEO"
        ) {
            return false;
        }
        matches!(self.status, 0 | 408 | 425 | 500 | 502 | 503 | 504)
    }
}

/// 프록시가 돌려준 HTML 오류 페이지인지 판별한다(사용자 메시지에 HTML을 노출하지 않기 위함).
fn looks_like_html(text: &str) -> bool {
    let trimmed = text.trim_start();
    if trimmed.starts_with('<') {
        return true;
    }
    let lower = trimmed.to_ascii_lowercase();
    lower.contains("<html") || lower.contains("<!doctype html")
}

impl std::fmt::Display for GatewayError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{}", self.message)
    }
}

impl std::error::Error for GatewayError {}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ChatMessage {
    pub role: String,
    pub content: String,
}

#[derive(Debug, Clone)]
pub struct ChatCallOptions {
    pub messages: Vec<ChatMessage>,
    pub max_tokens: Option<u32>,
    pub temperature: Option<f64>,
    pub routing_role: Option<String>,
    pub stream: bool,
    pub timeout_ms: Option<u64>,
}

#[derive(Debug, Clone)]
pub struct ChatCallResult {
    pub content: String,
    pub model: String,
}

#[derive(Debug, Clone)]
pub struct MusicCallRequest {
    pub prompt: String,
    pub seconds: f64,
    pub seed: Option<f64>,
}

#[derive(Debug, Clone)]
pub struct MusicCallResult {
    pub audio: Vec<u8>,
    pub content_type: String,
    pub requested_seconds: f64,
    pub actual_seconds: Option<f64>,
    pub seed: Option<f64>,
    pub gpu_used_seconds: Option<f64>,
    pub gpu_remaining_seconds: Option<f64>,
    pub key_hash: Option<String>,
    pub generation_id: Option<String>,
}

#[derive(Debug, Clone)]
pub struct VideoLoopRequest {
    pub image: String,
    pub prompt: String,
    pub seconds: f64,
    pub seed: Option<f64>,
}

#[derive(Debug, Clone)]
pub struct VideoLoopResult {
    pub video: Vec<u8>,
    pub content_type: String,
    pub seconds: f64,
    pub width: u32,
    pub height: u32,
    pub seed: Option<f64>,
    pub gpu_used_seconds: Option<f64>,
    pub key_hash: Option<String>,
}

#[derive(Debug, Clone)]
struct Config {
    base_url: String,
    secret: String,
}

pub struct GatewayClient {
    config: RwLock<Config>,
    http: reqwest::Client,
}

impl GatewayClient {
    pub fn new(base_url: &str, secret: &str) -> Self {
        let http = reqwest::Client::builder()
            .connect_timeout(Duration::from_secs(20))
            .build()
            .unwrap_or_else(|_| reqwest::Client::new());
        GatewayClient {
            config: RwLock::new(Config {
                base_url: base_url.trim_end_matches('/').to_string(),
                secret: secret.to_string(),
            }),
            http,
        }
    }

    pub fn set_config(&self, base_url: &str, secret: &str) {
        let mut guard = self.config.write().unwrap();
        guard.base_url = base_url.trim_end_matches('/').to_string();
        guard.secret = secret.to_string();
    }

    pub fn is_configured(&self) -> bool {
        let guard = self.config.read().unwrap();
        !guard.base_url.is_empty() && !guard.secret.is_empty()
    }

    fn base_and_secret(&self) -> (String, String) {
        let guard = self.config.read().unwrap();
        (guard.base_url.clone(), guard.secret.clone())
    }

    fn not_configured() -> GatewayError {
        GatewayError::new(
            "게이트웨이 시크릿이 설정되지 않았어요. 화면 설정에서 시크릿을 입력해 주세요.",
            503,
            "GATEWAY_NOT_CONFIGURED",
        )
    }

    async fn read_error(response: reqwest::Response) -> GatewayError {
        let status = response.status().as_u16();
        let text = response.text().await.unwrap_or_default();
        let mut message = format!("게이트웨이 요청에 실패했어요 (HTTP {status})");
        let mut code = format!("HTTP_{status}");
        if let Ok(parsed) = serde_json::from_str::<Value>(&text) {
            if let Some(err) = parsed.get("error") {
                if let Some(m) = err.get("message").and_then(|v| v.as_str()) {
                    message = m.to_string();
                }
                if let Some(c) = err.get("code").and_then(|v| v.as_str()) {
                    code = c.to_string();
                }
            }
        } else if !text.trim().is_empty() && !looks_like_html(&text) {
            let snippet = text.split_whitespace().collect::<Vec<_>>().join(" ");
            message = format!("{message}: {}", snippet.chars().take(200).collect::<String>());
        } else if matches!(status, 502 | 503 | 504) {
            message = format!(
                "게이트웨이 서버가 잠시 응답하지 않아요 (HTTP {status}). 잠시 후 다시 시도해 주세요."
            );
        }
        GatewayError::new(message, status, code)
    }

    /// 텍스트 LLM 호출 — 기본은 SSE 스트리밍으로 55초 논스트리밍 마감을 우회한다.
    pub async fn chat(&self, options: ChatCallOptions) -> Result<ChatCallResult, GatewayError> {
        if !self.is_configured() {
            return Err(Self::not_configured());
        }
        let (base_url, secret) = self.base_and_secret();
        let mut body = json!({
            "messages": options.messages,
            "max_tokens": options.max_tokens.unwrap_or(6000),
            "temperature": options.temperature.unwrap_or(0.7),
            "reasoning_effort": "none",
        });
        if options.stream {
            body["stream"] = json!(true);
        }
        let mut request = self
            .http
            .post(format!("{base_url}/v1/chat/completions"))
            .header("Content-Type", "application/json")
            .header("X-Text-Only-Models", "true")
            .header("Authorization", format!("Bearer {secret}"))
            .timeout(Duration::from_millis(options.timeout_ms.unwrap_or(CHAT_TIMEOUT_MS)))
            .json(&body);
        if let Some(role) = options.routing_role.as_deref() {
            request = request.header("X-Routing-Role", role);
        }
        let response = request.send().await.map_err(|error| {
            if error.is_timeout() {
                GatewayError::new("게이트웨이 응답 시간이 초과됐어요.", 504, "TIMEOUT")
            } else {
                GatewayError::new(format!("게이트웨이에 연결하지 못했어요: {error}"), 0, "NETWORK_ERROR")
            }
        })?;
        if !response.status().is_success() {
            return Err(Self::read_error(response).await);
        }

        let content_type = response
            .headers()
            .get("content-type")
            .and_then(|v| v.to_str().ok())
            .unwrap_or("")
            .to_string();
        if options.stream && content_type.contains("text/event-stream") {
            return Self::consume_chat_stream(response).await;
        }
        let json: Value = response.json().await.map_err(|e| {
            GatewayError::new(format!("LLM 응답을 해석하지 못했어요: {e}"), 502, "BAD_RESPONSE")
        })?;
        let content = json["choices"][0]["message"]["content"]
            .as_str()
            .unwrap_or("")
            .to_string();
        let model = json["model"].as_str().unwrap_or("unknown").to_string();
        if content.trim().is_empty() {
            return Err(GatewayError::new("LLM이 빈 응답을 돌려줬어요.", 502, "EMPTY_RESPONSE"));
        }
        Ok(ChatCallResult { content, model })
    }

    async fn consume_chat_stream(response: reqwest::Response) -> Result<ChatCallResult, GatewayError> {
        let mut stream = response.bytes_stream();
        let mut buffer = String::new();
        let mut content = String::new();
        let mut model = "unknown".to_string();
        while let Some(chunk) = stream.next().await {
            let bytes = chunk.map_err(|error| {
                GatewayError::new(format!("스트림을 읽지 못했어요: {error}"), 502, "STREAM_ERROR")
            })?;
            buffer.push_str(&String::from_utf8_lossy(&bytes));
            while let Some(pos) = buffer.find('\n') {
                let line = buffer[..pos].trim_end_matches('\r').to_string();
                buffer.drain(..=pos);
                let Some(data) = line.strip_prefix("data:") else {
                    continue;
                };
                let data = data.trim();
                if data.is_empty() || data == "[DONE]" {
                    continue;
                }
                let Ok(parsed) = serde_json::from_str::<Value>(data) else {
                    continue;
                };
                if let Some(err) = parsed.get("error") {
                    let message = err["message"].as_str().unwrap_or("LLM 스트림 오류가 발생했어요.");
                    let code = err["code"].as_str().unwrap_or("STREAM_ERROR");
                    return Err(GatewayError::new(message, 502, code));
                }
                if let Some(m) = parsed["model"].as_str() {
                    model = m.to_string();
                }
                if let Some(delta) = parsed["choices"][0]["delta"]["content"].as_str() {
                    content.push_str(delta);
                }
            }
        }
        if content.trim().is_empty() {
            return Err(GatewayError::new("LLM이 빈 응답을 돌려줬어요.", 502, "EMPTY_RESPONSE"));
        }
        Ok(ChatCallResult { content, model })
    }

    pub async fn get_music_quota(&self, force_refresh: bool) -> Result<MusicQuota, GatewayError> {
        if !self.is_configured() {
            return Err(Self::not_configured());
        }
        let (base_url, secret) = self.base_and_secret();
        let url = if force_refresh {
            format!("{base_url}/v1/audio/music/quota?refresh=1")
        } else {
            format!("{base_url}/v1/audio/music/quota")
        };
        let response = self
            .http
            .get(url)
            .header("Authorization", format!("Bearer {secret}"))
            .timeout(Duration::from_millis(QUOTA_TIMEOUT_MS))
            .send()
            .await
            .map_err(|error| GatewayError::new(format!("게이트웨이에 연결하지 못했어요: {error}"), 0, "NETWORK_ERROR"))?;
        if !response.status().is_success() {
            return Err(Self::read_error(response).await);
        }
        response.json::<MusicQuota>().await.map_err(|error| {
            GatewayError::new(format!("쿼터 응답을 해석하지 못했어요: {error}"), 502, "BAD_RESPONSE")
        })
    }

    pub async fn generate_music(&self, request: MusicCallRequest) -> Result<MusicCallResult, GatewayError> {
        if !self.is_configured() {
            return Err(Self::not_configured());
        }
        let (base_url, secret) = self.base_and_secret();
        let mut body = json!({
            "model": MUSIC_MODEL_ID,
            "prompt": request.prompt,
            "seconds": request.seconds,
        });
        if let Some(seed) = request.seed {
            body["seed"] = json!(seed);
        }
        let response = self
            .http
            .post(format!("{base_url}/v1/audio/music"))
            .header("Authorization", format!("Bearer {secret}"))
            .header("Content-Type", "application/json")
            .timeout(Duration::from_millis(MUSIC_TIMEOUT_MS))
            .json(&body)
            .send()
            .await
            .map_err(|error| {
                if error.is_timeout() {
                    GatewayError::new("음악 생성 시간이 초과됐어요.", 504, "TIMEOUT")
                } else {
                    GatewayError::new(format!("게이트웨이에 연결하지 못했어요: {error}"), 0, "NETWORK_ERROR")
                }
            })?;
        if !response.status().is_success() {
            return Err(Self::read_error(response).await);
        }
        let header_num = |name: &str| -> Option<f64> {
            response
                .headers()
                .get(name)
                .and_then(|v| v.to_str().ok())
                .and_then(|v| v.parse::<f64>().ok())
                .filter(|v| v.is_finite())
        };
        let requested_seconds = header_num("x-music-requested-seconds").unwrap_or(request.seconds);
        let actual_seconds = header_num("x-music-actual-seconds");
        let seed = header_num("x-music-seed");
        let gpu_used_seconds = header_num("x-zerogpu-used-seconds");
        let gpu_remaining_seconds = header_num("x-zerogpu-remaining-seconds");
        let key_hash = response
            .headers()
            .get("x-music-key-hash")
            .and_then(|v| v.to_str().ok())
            .map(|v| v.to_string());
        let generation_id = response
            .headers()
            .get("x-generation-id")
            .and_then(|v| v.to_str().ok())
            .map(|v| v.to_string());
        let content_type = response
            .headers()
            .get("content-type")
            .and_then(|v| v.to_str().ok())
            .unwrap_or("audio/mpeg")
            .to_string();
        let audio = response
            .bytes()
            .await
            .map_err(|error| GatewayError::new(format!("음악 데이터를 읽지 못했어요: {error}"), 502, "READ_ERROR"))?
            .to_vec();
        if audio.is_empty() {
            return Err(GatewayError::new("음악 응답이 비어 있어요.", 502, "EMPTY_AUDIO"));
        }
        Ok(MusicCallResult {
            audio,
            content_type,
            requested_seconds,
            actual_seconds,
            seed,
            gpu_used_seconds,
            gpu_remaining_seconds,
            key_hash,
            generation_id,
        })
    }

    pub async fn generate_video_loop(&self, request: VideoLoopRequest) -> Result<VideoLoopResult, GatewayError> {
        if !self.is_configured() {
            return Err(Self::not_configured());
        }
        let (base_url, secret) = self.base_and_secret();
        let mut body = json!({
            "model": VIDEO_MODEL_ID,
            "prompt": request.prompt,
            "image": request.image,
            "seconds": request.seconds,
            "aspect_ratio": "16:9",
            "quality": "standard",
            "loop": true,
        });
        if let Some(seed) = request.seed {
            body["seed"] = json!(seed);
        }
        let response = self
            .http
            .post(format!("{base_url}/v1/videos/generations"))
            .header("Authorization", format!("Bearer {secret}"))
            .header("Content-Type", "application/json")
            .timeout(Duration::from_millis(VIDEO_TIMEOUT_MS))
            .json(&body)
            .send()
            .await
            .map_err(|error| {
                if error.is_timeout() {
                    GatewayError::new("루프 영상 생성 시간이 초과됐어요.", 504, "TIMEOUT")
                } else {
                    GatewayError::new(format!("게이트웨이에 연결하지 못했어요: {error}"), 0, "NETWORK_ERROR")
                }
            })?;
        if !response.status().is_success() {
            return Err(Self::read_error(response).await);
        }
        let header_num = |name: &str| -> Option<f64> {
            response
                .headers()
                .get(name)
                .and_then(|v| v.to_str().ok())
                .and_then(|v| v.parse::<f64>().ok())
        };
        let seconds = header_num("x-video-seconds").unwrap_or(request.seconds);
        let width = header_num("x-video-width").unwrap_or(768.0) as u32;
        let height = header_num("x-video-height").unwrap_or(512.0) as u32;
        let seed = header_num("x-video-seed");
        let gpu_used_seconds = header_num("x-zerogpu-used-seconds");
        let key_hash = response
            .headers()
            .get("x-video-key-hash")
            .and_then(|v| v.to_str().ok())
            .map(|v| v.to_string());
        let content_type = response
            .headers()
            .get("content-type")
            .and_then(|v| v.to_str().ok())
            .unwrap_or("video/mp4")
            .to_string();
        let video = response
            .bytes()
            .await
            .map_err(|error| GatewayError::new(format!("영상 데이터를 읽지 못했어요: {error}"), 502, "READ_ERROR"))?
            .to_vec();
        if video.is_empty() {
            return Err(GatewayError::new("영상 응답이 비어 있어요.", 502, "EMPTY_VIDEO"));
        }
        Ok(VideoLoopResult {
            video,
            content_type,
            seconds,
            width,
            height,
            seed,
            gpu_used_seconds,
            key_hash,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn transient_gateway_errors_are_retryable() {
        for status in [0u16, 408, 425, 500, 502, 503, 504] {
            let error = GatewayError::new("err", status, format!("HTTP_{status}"));
            assert!(error.is_transient(), "status {status} should be transient");
        }
    }

    #[test]
    fn config_timeout_and_quota_errors_are_not_retryable() {
        assert!(!GatewayError::new("no secret", 503, "GATEWAY_NOT_CONFIGURED").is_transient());
        assert!(!GatewayError::new("too slow", 504, "TIMEOUT").is_transient());
        assert!(!GatewayError::new("quota", 429, "HTTP_429").is_transient());
        assert!(!GatewayError::new("bad request", 400, "HTTP_400").is_transient());
        assert!(!GatewayError::new("empty", 502, "EMPTY_AUDIO").is_transient());
    }

    #[test]
    fn html_error_bodies_are_detected() {
        assert!(looks_like_html("<html><body>502 Bad Gateway</body></html>"));
        assert!(looks_like_html("  \n<!DOCTYPE html><p>error</p>"));
        assert!(!looks_like_html("Upstream request timeout"));
        assert!(!looks_like_html("{\"error\":{\"message\":\"fail\"}}"));
    }
}
