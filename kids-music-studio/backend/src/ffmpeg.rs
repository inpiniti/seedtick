// FFmpeg 실행 래퍼 — 번들 바이너리(리소스 폴더의 ffmpeg 또는 PATH)를 사용한다.
// Windows·macOS 모두 shell 없이 spawn하며, -progress pipe:1 출력으로 진행률을 읽는다.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::Arc;
use std::time::Duration;

use futures_util::future::join_all;
use serde::{Deserialize, Serialize};
use tokio::io::{AsyncBufReadExt, AsyncReadExt, BufReader};
use tokio::process::Command;
use tokio::sync::Mutex;

/// 하드웨어 인코더 후보. ffmpeg 빌드 목록(-encoders)에 있어도 드라이버/GPU가 없으면 실행에 실패한다.
pub const HARDWARE_ENCODERS: [&str; 4] = ["h264_nvenc", "h264_qsv", "h264_amf", "h264_videotoolbox"];

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FfmpegInfo {
    pub available: bool,
    pub path: String,
    pub version: Option<String>,
    pub encoders: Vec<String>,
    /// 짧은 테스트 인코딩을 실제로 통과한 하드웨어 인코더 목록
    #[serde(default)]
    pub usable_hardware_encoders: Vec<String>,
}

impl Default for FfmpegInfo {
    fn default() -> Self {
        FfmpegInfo {
            available: false,
            path: String::new(),
            version: None,
            encoders: Vec::new(),
            usable_hardware_encoders: Vec::new(),
        }
    }
}

pub struct FfmpegRunner {
    configured: String,
    resolved: Mutex<Option<PathBuf>>,
    cached_encoders: Mutex<Option<Vec<String>>>,
    /// 하드웨어 인코더별 실제 실행 가능 여부 캐시 (true/false)
    probed_hardware: Mutex<HashMap<String, bool>>,
}

impl FfmpegRunner {
    pub fn new(configured: String) -> Self {
        FfmpegRunner {
            configured: configured.trim().to_string(),
            resolved: Mutex::new(None),
            cached_encoders: Mutex::new(None),
            probed_hardware: Mutex::new(HashMap::new()),
        }
    }

    /// 우선순위: FFMPEG_PATH 설정 → 앱 리소스 폴더(exe 옆 resources) → PATH의 ffmpeg
    pub async fn resolve_path(&self) -> PathBuf {
        let mut guard = self.resolved.lock().await;
        if let Some(path) = guard.as_ref() {
            return path.clone();
        }
        let mut candidates: Vec<PathBuf> = Vec::new();
        if !self.configured.is_empty() {
            candidates.push(PathBuf::from(&self.configured));
        }
        if let Ok(exe) = std::env::current_exe() {
            if let Some(dir) = exe.parent() {
                let exe_name = if cfg!(windows) { "ffmpeg.exe" } else { "ffmpeg" };
                // Tauri 번들 리소스 위치: <resource_dir>/ffmpeg(.exe) (resources/* 로 번들)
                candidates.push(dir.join("resources").join(exe_name));
                candidates.push(dir.join("resources").join("resources").join(exe_name));
                candidates.push(dir.join(exe_name));
                candidates.push(dir.join("bin").join(exe_name));
            }
        }
        // macOS 앱 번들: Contents/Resources
        if cfg!(target_os = "macos") {
            if let Ok(exe) = std::env::current_exe() {
                if let Some(contents) = exe.parent().and_then(|p| p.parent()) {
                    candidates.push(contents.join("Resources").join("ffmpeg"));
                }
            }
        }
        for candidate in candidates {
            if candidate.is_file() {
                *guard = Some(candidate.clone());
                return candidate;
            }
        }
        let fallback = PathBuf::from(if cfg!(windows) { "ffmpeg.exe" } else { "ffmpeg" });
        *guard = Some(fallback.clone());
        fallback
    }

    pub async fn run(&self, args: Vec<String>, total_duration_sec: Option<f64>) -> FfmpegRunResult {
        self.run_with_progress(args, total_duration_sec, None, None).await
    }

    /// FFmpeg를 실행한다. on_progress는 0..1 진행률, on_line은 stdout 라인.
    pub async fn run_with_progress(
        &self,
        args: Vec<String>,
        total_duration_sec: Option<f64>,
        mut on_progress: Option<Box<dyn FnMut(f64) + Send + '_>>,
        cancel: Option<Arc<std::sync::atomic::AtomicBool>>,
    ) -> FfmpegRunResult {
        let binary = self.resolve_path().await;
        let mut cmd = Command::new(&binary);
        cmd.args(&args)
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .kill_on_drop(true);
        #[cfg(windows)]
        {
            cmd.creation_flags(0x0800_0000);
        }

        let mut child = match cmd.spawn() {
            Ok(child) => child,
            Err(error) => {
                return FfmpegRunResult {
                    ok: false,
                    code: -1,
                    stderr: error.to_string(),
                    stdout: String::new(),
                    cancelled: false,
                };
            }
        };

        let stdout = child.stdout.take();
        let stderr = child.stderr.take();
        let stderr_task = tokio::spawn(async move {
            let mut text = String::new();
            if let Some(stderr) = stderr {
                let mut reader = BufReader::new(stderr);
                let mut line = String::new();
                loop {
                    line.clear();
                    match reader.read_line(&mut line).await {
                        Ok(0) => break,
                        Ok(_) => {
                            text.push_str(&line);
                            if text.len() > 200_000 {
                                let keep_from = text.len().saturating_sub(100_000);
                                text = text[keep_from..].to_string();
                            }
                        }
                        Err(_) => break,
                    }
                }
            }
            text
        });

        // 진행률은 채널로 넘겨 콜백의 수명 제약('static)을 피한다.
        let (progress_tx, mut progress_rx) = tokio::sync::mpsc::unbounded_channel::<f64>();
        let stdout_task = tokio::spawn(async move {
            let mut text = String::new();
            if let Some(stdout) = stdout {
                let mut reader = BufReader::new(stdout);
                let mut line = String::new();
                loop {
                    line.clear();
                    match reader.read_line(&mut line).await {
                        Ok(0) => break,
                        Ok(_) => {
                            let trimmed = line.trim();
                            if let Some(us) = parse_progress_line(trimmed) {
                                if let Some(total) = total_duration_sec {
                                    if total > 0.0 {
                                        let _ = progress_tx.send((us / total).clamp(0.0, 1.0));
                                    }
                                }
                            }
                            text.push_str(&line);
                        }
                        Err(_) => break,
                    }
                }
            }
            text
        });

        // 취소 감시 + 진행률 콜백을 메인 루프에서 처리
        let cancelled_flag = cancel.clone();
        let mut cancelled = false;
        #[allow(unused_assignments)]
        let mut exit_status: Option<std::process::ExitStatus> = None;
        loop {
            if let Some(flag) = cancelled_flag.as_ref() {
                if flag.load(std::sync::atomic::Ordering::Relaxed) {
                    cancelled = true;
                    let _ = child.kill().await;
                    exit_status = child.wait().await.ok();
                    break;
                }
            }
            tokio::select! {
                result = child.wait() => {
                    exit_status = result.ok();
                    break;
                }
                Some(pct) = progress_rx.recv() => {
                    if let Some(cb) = on_progress.as_mut() {
                        cb(pct);
                    }
                }
                _ = tokio::time::sleep(Duration::from_millis(120)) => {}
            }
        }
        // 남은 진행률 소진
        while let Ok(pct) = progress_rx.try_recv() {
            if let Some(cb) = on_progress.as_mut() {
                cb(pct);
            }
        }

        let stderr_text = stderr_task.await.unwrap_or_default();
        let stdout_text = stdout_task.await.unwrap_or_default();
        let code = exit_status.and_then(|s| s.code()).unwrap_or(-1);
        FfmpegRunResult {
            ok: code == 0 && !cancelled,
            code,
            stderr: stderr_text,
            stdout: stdout_text,
            cancelled,
        }
    }

    pub async fn get_info(&self) -> FfmpegInfo {
        let path = self.resolve_path().await;
        let version_result = self
            .run(vec!["-hide_banner".into(), "-version".into()], None)
            .await;
        if !version_result.ok {
            return FfmpegInfo {
                available: false,
                path: path.to_string_lossy().to_string(),
                version: None,
                encoders: Vec::new(),
                usable_hardware_encoders: Vec::new(),
            };
        }
        let version_text = if !version_result.stdout.trim().is_empty() {
            version_result.stdout
        } else {
            version_result.stderr
        };
        let first_line = version_text.lines().next().unwrap_or("");
        let version = first_line
            .split_whitespace()
            .nth(2)
            .map(|s| s.to_string())
            .filter(|_| first_line.to_lowercase().contains("ffmpeg version"));
        let encoders_result = self
            .run(vec!["-hide_banner".into(), "-encoders".into()], None)
            .await;
        let encoders_text = if !encoders_result.stdout.trim().is_empty() {
            encoders_result.stdout
        } else {
            encoders_result.stderr
        };
        let encoders = parse_encoder_list(&encoders_text);
        let usable_hardware_encoders = self.probe_usable_hardware(&encoders).await;
        let info = FfmpegInfo {
            available: true,
            path: path.to_string_lossy().to_string(),
            version,
            encoders,
            usable_hardware_encoders,
        };
        *self.cached_encoders.lock().await = Some(info.encoders.clone());
        info
    }

    pub async fn encoders(&self) -> Vec<String> {
        let guard = self.cached_encoders.lock().await;
        if let Some(value) = guard.as_ref() {
            return value.clone();
        }
        drop(guard);
        self.get_info().await.encoders
    }

    /// 렌더링에 실제로 쓸 수 있는 인코더 목록을 돌려준다.
    /// 하드웨어 인코더는 짧은 테스트 인코딩을 통과한 것만 남긴다.
    pub async fn usable_encoders(&self) -> Vec<String> {
        let info = self.get_info().await;
        filter_usable_encoders(info.encoders, &info.usable_hardware_encoders)
    }

    /// 빌드 목록에 있는 하드웨어 인코더를 실제로 짧게 인코딩해 보고 쓸 수 있는 것만 돌려준다.
    /// 결과는 인코더별로 캐시한다.
    async fn probe_usable_hardware(&self, build_encoders: &[String]) -> Vec<String> {
        let candidates: Vec<String> = HARDWARE_ENCODERS
            .iter()
            .filter(|name| build_encoders.iter().any(|item| item == *name))
            .map(|name| name.to_string())
            .collect();
        let results = join_all(candidates.iter().map(|name| self.probe_encoder(name))).await;
        candidates
            .into_iter()
            .zip(results)
            .filter_map(|(name, usable)| usable.then_some(name))
            .collect()
    }

    async fn probe_encoder(&self, encoder: &str) -> bool {
        {
            let guard = self.probed_hardware.lock().await;
            if let Some(value) = guard.get(encoder) {
                return *value;
            }
        }
        let result = self.run(probe_args(encoder), None).await;
        let usable = result.ok;
        self.probed_hardware.lock().await.insert(encoder.to_string(), usable);
        usable
    }

    pub async fn probe_duration_sec(&self, file_path: &Path) -> Option<f64> {
        let result = self
            .run(
                vec![
                    "-hide_banner".into(),
                    "-i".into(),
                    file_path.to_string_lossy().to_string(),
                ],
                None,
            )
            .await;
        parse_duration_from_stderr(&result.stderr)
    }
}

/// `ffmpeg -encoders` 출력에서 인코더 이름만 추출한다. (" V..... libx264 ..." 형태)
pub fn parse_encoder_list(text: &str) -> Vec<String> {
    let mut encoders = Vec::new();
    for line in text.lines() {
        let parts: Vec<&str> = line.split_whitespace().collect();
        if parts.len() >= 2 {
            let candidate = parts[1];
            if !candidate.starts_with('-') && candidate.chars().all(|c| c.is_ascii_alphanumeric() || c == '_') {
                encoders.push(candidate.to_string());
            }
        }
    }
    encoders
}

/// 빌드 목록에서 하드웨어 인코더 중 실제로 사용 가능한 것만 남긴 목록을 만든다.
/// 소프트웨어 인코더(예: libx264)는 그대로 유지한다.
pub fn filter_usable_encoders(encoders: Vec<String>, usable_hardware: &[String]) -> Vec<String> {
    encoders
        .into_iter()
        .filter(|name| {
            !HARDWARE_ENCODERS.contains(&name.as_str())
                || usable_hardware.iter().any(|usable| usable == name)
        })
        .collect()
}

/// 하드웨어 인코더가 실제로 동작하는지 확인하는 짧은 테스트 인코딩 인자.
pub fn probe_args(encoder: &str) -> Vec<String> {
    vec![
        "-hide_banner".into(),
        "-loglevel".into(),
        "error".into(),
        "-f".into(),
        "lavfi".into(),
        "-i".into(),
        "color=c=black:s=128x72:r=10".into(),
        "-frames:v".into(),
        "3".into(),
        "-c:v".into(),
        encoder.to_string(),
        "-pix_fmt".into(),
        "yuv420p".into(),
        "-f".into(),
        "null".into(),
        "-".into(),
    ]
}

#[derive(Debug, Clone)]
pub struct FfmpegRunResult {
    pub ok: bool,
    pub code: i32,
    pub stderr: String,
    pub stdout: String,
    pub cancelled: bool,
}

pub fn parse_duration_from_stderr(stderr: &str) -> Option<f64> {
    let idx = stderr.find("Duration:")?;
    let rest = stderr[idx + "Duration:".len()..].trim_start();
    let token = rest.split(',').next()?.trim();
    let parts: Vec<&str> = token.split(':').collect();
    if parts.len() != 3 {
        return None;
    }
    let hours: f64 = parts[0].parse().ok()?;
    let minutes: f64 = parts[1].parse().ok()?;
    let seconds: f64 = parts[2].parse().ok()?;
    let total = hours * 3600.0 + minutes * 60.0 + seconds;
    if total.is_finite() && total > 0.0 {
        Some(total)
    } else {
        None
    }
}

/// `out_time_us=` / `out_time_ms=` 라인을 초 단위로 변환한다.
pub fn parse_progress_line(line: &str) -> Option<f64> {
    for prefix in ["out_time_us=", "out_time_ms="] {
        if let Some(value) = line.strip_prefix(prefix) {
            let us: f64 = value.trim().parse().ok()?;
            if us.is_finite() {
                return Some(us / 1_000_000.0);
            }
        }
    }
    None
}

/// 오디오 파일을 모노 22.05kHz f32le PCM으로 디코딩한다 (BPM 검출용, 앞 120초).
pub async fn decode_pcm_mono(ffmpeg: &FfmpegRunner, file_path: &Path) -> Option<Vec<f32>> {
    let binary = ffmpeg.resolve_path().await;
    let mut cmd = Command::new(binary);
    cmd.args([
        "-v",
        "error",
        "-i",
        &file_path.to_string_lossy(),
        "-ac",
        "1",
        "-ar",
        "22050",
        "-f",
        "f32le",
        "-t",
        "120",
        "pipe:1",
    ])
    .stdin(Stdio::null())
    .stdout(Stdio::piped())
    .stderr(Stdio::null())
    .kill_on_drop(true);
    #[cfg(windows)]
    {
        cmd.creation_flags(0x0800_0000);
    }
    let mut child = cmd.spawn().ok()?;
    let mut stdout = child.stdout.take()?;
    let mut buffer = Vec::new();
    stdout.read_to_end(&mut buffer).await.ok()?;
    let status = child.wait().await.ok()?;
    if !status.success() || buffer.len() < 4 {
        return None;
    }
    let usable = buffer.len() - (buffer.len() % 4);
    let mut samples = Vec::with_capacity(usable / 4);
    for chunk in buffer[..usable].chunks_exact(4) {
        samples.push(f32::from_le_bytes([chunk[0], chunk[1], chunk[2], chunk[3]]));
    }
    Some(samples)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parse_encoder_list_extracts_names_only() {
        let text = "Encoders:\n V..... = Video\n ------\n V....D libx264              libx264 H.264\n V....D h264_nvenc           NVIDIA NVENC H.264\n";
        let encoders = parse_encoder_list(text);
        assert!(encoders.contains(&"libx264".to_string()));
        assert!(encoders.contains(&"h264_nvenc".to_string()));
        assert!(!encoders.contains(&"Encoders:".to_string()));
        assert!(!encoders.contains(&"------".to_string()));
    }

    #[test]
    fn probe_args_targets_requested_encoder_with_null_output() {
        let args = probe_args("h264_nvenc");
        let codec_index = args.iter().position(|a| a == "-c:v").expect("-c:v");
        assert_eq!(args[codec_index + 1], "h264_nvenc");
        assert_eq!(args[args.len() - 1], "-");
        assert!(args.windows(2).any(|w| w[0] == "-f" && w[1] == "null"));
    }

    #[test]
    fn filter_usable_encoders_drops_unusable_hardware_only() {
        let encoders = vec![
            "libx264".to_string(),
            "h264_nvenc".to_string(),
            "h264_qsv".to_string(),
        ];
        let usable_hw = vec!["h264_nvenc".to_string()];
        let filtered = filter_usable_encoders(encoders, &usable_hw);
        assert!(filtered.contains(&"libx264".to_string()));
        assert!(filtered.contains(&"h264_nvenc".to_string()));
        assert!(!filtered.contains(&"h264_qsv".to_string()));
    }

    #[test]
    fn ffmpeg_info_serializes_usable_hardware_encoders_in_camel_case() {
        let info = FfmpegInfo {
            available: true,
            path: "ffmpeg".into(),
            version: Some("7.0".into()),
            encoders: vec!["libx264".into()],
            usable_hardware_encoders: vec!["h264_nvenc".into()],
        };
        let json = serde_json::to_value(&info).unwrap();
        assert_eq!(json["usableHardwareEncoders"], serde_json::json!(["h264_nvenc"]));
    }
}
