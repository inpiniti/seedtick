// RenderPipeline — 1사이클 오디오 마스터 + 1사이클 영상(박자 싱크 슬라이드)을 FFmpeg로 만들고
// 요청한 루프 모드(x1 / N회 반복 / 목표 시간)에 맞춰 최종 MP4로 조립한다 (RenderPipeline.ts 이식).
//
//  1) 오디오 마스터: 곡을 순서대로 이어 붙이며 인접 곡을 crossfadeSec만큼 크로스페이드,
//     loudnorm으로 -14 LUFS / -1 dBTP 정규화한 1사이클 WAV.
//  2) 영상 1사이클: 합성한 프레임 PNG들을 슬라이드 경계마다 페이드 전환으로 이은 H.264 무음 영상.
//  3) 최종 조립: 1사이클 영상/오디오를 반복 결합 + 목표 시간 모드는 페이드아웃.

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;

use crate::ffmpeg::FfmpegRunner;
use crate::imaging::compose_frame;
use crate::presets::{resolution_size, END_FADE_OUT_SEC};
use crate::store::ProjectStore;
use crate::timeline::{build_timeline, effective_track_duration};
use crate::types::{BuiltTimeline, OutputConfig, Project};

const AUDIO_SAMPLE_RATE: u32 = 48_000;
const AUDIO_CHANNELS: u32 = 2;
const AUDIO_BITRATE: &str = "192k";
const TARGET_LUFS: f64 = -14.0;
const TARGET_TRUE_PEAK: f64 = -1.0;

pub struct RenderOptions {
    pub resolution: Option<String>,
    pub encoder: Option<String>,
    pub crf: Option<i64>,
    pub bitrate_kbps: Option<i64>,
    pub fps: Option<i64>,
    pub cancel: Arc<AtomicBool>,
}

impl Default for RenderOptions {
    fn default() -> Self {
        RenderOptions {
            resolution: None,
            encoder: None,
            crf: None,
            bitrate_kbps: None,
            fps: None,
            cancel: Arc::new(AtomicBool::new(false)),
        }
    }
}

pub struct RenderResult {
    pub output_path: PathBuf,
    pub duration_sec: f64,
    pub size_bytes: u64,
    /// 실제로 최종 영상을 인코딩한 인코더
    pub encoder_used: String,
    /// 사용자가 요청한 인코더 설정(auto/libx264/h264_nvenc …)
    pub encoder_requested: String,
}

/// 하드웨어 인코더 이름인지 판단한다.
pub fn is_hardware_encoder(name: &str) -> bool {
    matches!(name, "h264_nvenc" | "h264_qsv" | "h264_amf" | "h264_videotoolbox")
}

/// 요청한 하드웨어 인코더를 쓸 수 없어 다른 인코더로 대체됐는지 판단한다.
pub fn encoder_fallback_used(requested: &str, used: &str) -> bool {
    is_hardware_encoder(requested) && requested != used
}

pub struct RenderCancelled;

/// 인코더 설정을 FFmpeg 인자로 바꾼다 (RenderPipeline.ts의 encoderArgsFor와 동일).
pub fn encoder_args_for(encoder: &str, available: &[String], crf: i64, bitrate_kbps: i64) -> Vec<String> {
    let has = |name: &str| available.iter().any(|item| item == name);
    let software = || {
        vec![
            "-c:v".to_string(),
            "libx264".to_string(),
            "-preset".to_string(),
            "veryfast".to_string(),
            "-crf".to_string(),
            crf.clamp(14, 30).to_string(),
            "-pix_fmt".to_string(),
            "yuv420p".to_string(),
        ]
    };
    let hardware = |name: &str, extra: &[&str]| -> Option<Vec<String>> {
        if !has(name) {
            return None;
        }
        let mut args = vec!["-c:v".to_string(), name.to_string()];
        for item in extra {
            args.push(item.to_string());
        }
        args.push("-b:v".to_string());
        args.push(format!("{}k", bitrate_kbps.max(1500)));
        args.push("-pix_fmt".to_string());
        args.push("yuv420p".to_string());
        Some(args)
    };

    match encoder {
        "libx264" => software(),
        "h264_nvenc" => hardware("h264_nvenc", &["-preset", "p4", "-rc", "vbr", "-cq", "23"]).unwrap_or_else(software),
        "h264_qsv" => hardware("h264_qsv", &["-preset", "veryfast", "-global_quality", "23"]).unwrap_or_else(software),
        "h264_amf" => hardware("h264_amf", &["-quality", "speed", "-rc", "cqp", "-qp_i", "23", "-qp_p", "23"]).unwrap_or_else(software),
        "h264_videotoolbox" => hardware("h264_videotoolbox", &["-q:v", "60"]).unwrap_or_else(software),
        // auto: 드라이버 없는 하드웨어 인코더를 고르지 않도록 CPU(libx264)를 우선한다.
        // libx264가 컴파일 목록에 없을 때만 하드웨어를 시도하고, 그것도 없으면 기존처럼 software로 폴백한다.
        _ => {
            if has("libx264") {
                software()
            } else {
                hardware("h264_nvenc", &["-preset", "p4", "-rc", "vbr", "-cq", "23"])
                    .or_else(|| hardware("h264_qsv", &["-preset", "veryfast", "-global_quality", "23"]))
                    .or_else(|| hardware("h264_amf", &["-quality", "speed", "-rc", "cqp", "-qp_i", "23", "-qp_p", "23"]))
                    .or_else(|| hardware("h264_videotoolbox", &["-q:v", "60"]))
                    .unwrap_or_else(software)
            }
        }
    }
}

/// 하드웨어 인코더로 인코딩하다 취소가 아닌 오류로 실패하면 CPU(libx264)로 1회 재시도할 인자를 돌려준다.
/// 이미 libx264이거나 취소된 경우에는 None.
pub fn fallback_encoder_args(
    encoder_args: &[String],
    error: &RenderError,
    crf: i64,
    bitrate_kbps: i64,
) -> Option<Vec<String>> {
    if matches!(error, RenderError::Cancelled) {
        return None;
    }
    if encoder_name_from_args(encoder_args) == "libx264" {
        return None;
    }
    Some(encoder_args_for("libx264", &[], crf, bitrate_kbps))
}

pub fn encoder_name_from_args(args: &[String]) -> String {
    if let Some(index) = args.iter().position(|a| a == "-c:v") {
        if let Some(name) = args.get(index + 1) {
            return name.clone();
        }
    }
    "libx264".to_string()
}

pub struct RenderPipeline<'a> {
    store: &'a ProjectStore,
    ffmpeg: &'a FfmpegRunner,
}

impl<'a> RenderPipeline<'a> {
    pub fn new(store: &'a ProjectStore, ffmpeg: &'a FfmpegRunner) -> Self {
        RenderPipeline { store, ffmpeg }
    }

    pub async fn render<F: FnMut(&str, u32, &str) + Send>(
        &self,
        project_id: &str,
        job_id: &str,
        options: &RenderOptions,
        mut report: F,
    ) -> Result<RenderResult, RenderError> {
        let _ = job_id;
        let project = self
            .store
            .load(project_id)
            .map_err(|e| RenderError::Message(e.to_string()))?;
        let timeline = build_timeline(&project.tracks, &project.images, &project.timeline);
        if timeline.cycle_duration_sec <= 0.0 {
            return Err(RenderError::Message("렌더링할 곡이 없어요. 먼저 음악을 만들어 주세요.".into()));
        }
        if timeline.cycle_slides.is_empty() {
            return Err(RenderError::Message("렌더링할 이미지가 없어요. 먼저 이미지를 올려 주세요.".into()));
        }

        let output_config = merge_output_config(&project.output, options);
        let (width, height) = resolution_size(&output_config.resolution);
        let fps = output_config.fps.clamp(15, 60);
        let work_dir = self
            .store
            .renders_dir(project_id)
            .map_err(RenderError::Message)?
            .join(job_id);
        std::fs::create_dir_all(&work_dir).map_err(|e| RenderError::Message(e.to_string()))?;

        let result = self
            .render_inner(project_id, job_id, &project, &timeline, options, &output_config, width, height, fps, &work_dir, &mut report)
            .await;
        if result.is_err() {
            let _ = std::fs::remove_dir_all(&work_dir);
        }
        result
    }

    #[allow(clippy::too_many_arguments)]
    async fn render_inner<F: FnMut(&str, u32, &str) + Send>(
        &self,
        project_id: &str,
        job_id: &str,
        project: &Project,
        timeline: &BuiltTimeline,
        options: &RenderOptions,
        output_config: &OutputConfig,
        width: u32,
        height: u32,
        fps: i64,
        work_dir: &Path,
        report: &mut F,
    ) -> Result<RenderResult, RenderError> {
        let requested_encoder = output_config.encoder.clone();
        let throw_if_cancelled = || {
            if options.cancel.load(Ordering::Relaxed) {
                Err(RenderError::Cancelled)
            } else {
                Ok(())
            }
        };

        // 0. 프레임 합성 (이미지별 16:9 cover + 타이틀 오버레이)
        report("preparing", 2, "이미지를 영상 프레임으로 준비하고 있어요");
        let with_title = project.timeline.show_overlay;
        let title = if with_title {
            timeline_title(project)
        } else {
            String::new()
        };
        let mut frame_paths: std::collections::HashMap<String, PathBuf> = std::collections::HashMap::new();
        let mut used_image_ids: Vec<String> = Vec::new();
        for slide in &timeline.cycle_slides {
            if !used_image_ids.contains(&slide.image_id) {
                used_image_ids.push(slide.image_id.clone());
            }
        }
        for (i, image_id) in used_image_ids.iter().enumerate() {
            throw_if_cancelled()?;
            let Some(image) = project.images.iter().find(|item| &item.id == image_id) else {
                continue;
            };
            let image_path = self
                .store
                .resolve_file(project_id, "images", &image.file_name)
                .map_err(RenderError::Message)?;
            let frame_path = work_dir.join(format!(
                "frame-{}-{}x{}{}.png",
                image_id,
                width,
                height,
                if with_title { "-title" } else { "" }
            ));
            let title_clone = title.clone();
            let out_clone = frame_path.clone();
            tokio::task::spawn_blocking(move || compose_frame(&image_path, &out_clone, width, height, &title_clone))
                .await
                .map_err(|e| RenderError::Message(e.to_string()))?
                .map_err(RenderError::Message)?;
            frame_paths.insert(image_id.clone(), frame_path);
            let pct = 2 + (((i + 1) as f64 / used_image_ids.len() as f64) * 6.0) as u32;
            report(
                "preparing",
                pct,
                &format!("이미지 {}/{} 준비 중", i + 1, used_image_ids.len()),
            );
        }

        // 1. 오디오 마스터 (1사이클)
        throw_if_cancelled()?;
        report("audio", 10, "음악을 이어 붙이고 음량을 맞추고 있어요");
        let audio_path = work_dir.join("cycle-audio.wav");
        self.build_cycle_audio(project_id, project, timeline, &audio_path, options, |pct| {
            report(
                "audio",
                (10.0 + pct * 25.0) as u32,
                "음악 마스터를 만들고 있어요",
            );
        })
        .await?;

        // 2. 영상 1사이클
        throw_if_cancelled()?;
        let video_path = work_dir.join("cycle-video.mp4");
        let encoders = self.ffmpeg.usable_encoders().await;
        let initial_encoder_args = encoder_args_for(
            &output_config.encoder,
            &encoders,
            output_config.crf,
            output_config.bitrate_kbps,
        );
        report("video", 38, "박자에 맞춰 이미지 슬라이드를 만들고 있어요");
        let first_attempt = self
            .build_cycle_video(timeline, &frame_paths, &video_path, width, height, fps, &initial_encoder_args, options, |pct| {
                report(
                    "video",
                    (38.0 + pct * 45.0) as u32,
                    "영상을 인코딩하고 있어요",
                );
            })
            .await;
        // 드라이버·GPU가 없어 하드웨어 인코더가 실패하면 CPU(libx264)로 1회 자동 재시도한다.
        let encoder_args = match first_attempt {
            Ok(()) => initial_encoder_args,
            Err(error) => match fallback_encoder_args(
                &initial_encoder_args,
                &error,
                output_config.crf,
                output_config.bitrate_kbps,
            ) {
                Some(fallback_args) => {
                    report(
                        "video",
                        38,
                        "하드웨어 인코더를 쓸 수 없어 CPU 인코더로 다시 시도하고 있어요",
                    );
                    let retry = self
                        .build_cycle_video(timeline, &frame_paths, &video_path, width, height, fps, &fallback_args, options, |pct| {
                            report(
                                "video",
                                (38.0 + pct * 45.0) as u32,
                                "영상을 인코딩하고 있어요",
                            );
                        })
                        .await;
                    match retry {
                        Ok(()) => fallback_args,
                        // 소프트웨어 재시도도 실패하면 원래(하드웨어) 오류 메시지를 반환한다.
                        Err(RenderError::Cancelled) => return Err(RenderError::Cancelled),
                        Err(RenderError::Message(_)) => return Err(error),
                    }
                }
                None => return Err(error),
            },
        };

        // 3. 최종 조립
        throw_if_cancelled()?;
        report("muxing", 85, "최종 영상으로 조립하고 있어요");
        let outputs_dir = self.store.outputs_dir(project_id).map_err(RenderError::Message)?;
        let output_name = format!("kids-music-{project_id}-{job_id}.mp4");
        let output_path = outputs_dir.join(&output_name);
        let fade_out = if timeline.mode == "target" { END_FADE_OUT_SEC } else { 0.0 };
        self.mux_final(
            &video_path,
            &audio_path,
            &output_path,
            timeline,
            fade_out,
            &encoder_args,
            options,
            |pct| report("muxing", (85.0 + pct * 14.0) as u32, "최종 영상을 저장하고 있어요"),
        )
        .await?;
        let size = std::fs::metadata(&output_path).map(|m| m.len()).unwrap_or(0);
        let encoder_used = encoder_name_from_args(&encoder_args);
        let done_message = if encoder_fallback_used(&requested_encoder, &encoder_used) {
            "하드웨어 인코더를 쓸 수 없어 CPU 인코더로 완성됐어요"
        } else {
            "영상이 완성됐어요"
        };
        report("done", 100, done_message);
        Ok(RenderResult {
            output_path,
            duration_sec: timeline.total_duration_sec,
            size_bytes: size,
            encoder_used,
            encoder_requested: requested_encoder,
        })
    }

    /// 1사이클 오디오 마스터: 크로스페이드 + 라우드니스 정규화 (-14 LUFS)
    async fn build_cycle_audio<P: FnMut(f64) + Send>(
        &self,
        project_id: &str,
        project: &Project,
        timeline: &BuiltTimeline,
        output_path: &Path,
        options: &RenderOptions,
        mut on_progress: P,
    ) -> Result<(), RenderError> {
        let tracks: Vec<_> = timeline
            .cycle_tracks
            .iter()
            .filter_map(|span| {
                project
                    .tracks
                    .iter()
                    .find(|track| track.id == span.track_id && track.file_name.is_some())
                    .map(|state| (span, state))
            })
            .collect();
        if tracks.is_empty() {
            return Err(RenderError::Message("오디오를 만들 곡 파일이 없어요.".into()));
        }
        let mut args: Vec<String> = vec!["-y".into(), "-hide_banner".into(), "-loglevel".into(), "error".into()];
        for (_, state) in &tracks {
            let path = self
                .store
                .resolve_file(project_id, "audio", state.file_name.as_deref().unwrap_or(""))
                .map_err(RenderError::Message)?;
            args.push("-i".into());
            args.push(path.to_string_lossy().to_string());
        }

        let mut filter_parts: Vec<String> = Vec::new();
        if tracks.len() == 1 {
            filter_parts.push(format!(
                "[0:a]aresample={AUDIO_SAMPLE_RATE},aformat=channel_layouts=stereo,apad=pad_dur=0.05,atrim=0:{:.3},asetpts=PTS-STARTPTS[mixout]",
                timeline.cycle_duration_sec
            ));
        } else {
            let mut current_label = "[0:a]".to_string();
            for (i, (_, state)) in tracks.iter().enumerate() {
                let duration = effective_track_duration(state);
                let fade = timeline.crossfade_sec.min(duration * 0.4);
                filter_parts.push(format!(
                    "[{i}:a]aresample={AUDIO_SAMPLE_RATE},aformat=channel_layouts=stereo,atrim=0:{duration:.3},asetpts=PTS-STARTPTS[t{i}]"
                ));
                if i == 0 {
                    current_label = "[t0]".to_string();
                    continue;
                }
                let out_label = if i == tracks.len() - 1 {
                    "[mix]".to_string()
                } else {
                    format!("[x{i}]")
                };
                filter_parts.push(format!(
                    "{current_label}[t{i}]acrossfade=d={fade:.3}:c1=tri:c2=tri{out_label}"
                ));
                current_label = out_label;
            }
            if current_label != "[mix]" {
                filter_parts.push(format!("{current_label}anull[mix]"));
            }
            filter_parts.push(format!(
                "[mix]apad=pad_dur=0.05,atrim=0:{:.3},asetpts=PTS-STARTPTS[mixout]",
                timeline.cycle_duration_sec
            ));
        }

        args.push("-filter_complex".into());
        args.push(filter_parts.join(";"));
        args.push("-map".into());
        args.push("[mixout]".into());
        args.push("-ar".into());
        args.push(AUDIO_SAMPLE_RATE.to_string());
        args.push("-ac".into());
        args.push(AUDIO_CHANNELS.to_string());
        args.push("-c:a".into());
        args.push("pcm_s16le".into());
        args.push(output_path.to_string_lossy().to_string());

        let total = if timeline.cycle_duration_sec > 0.0 {
            Some(timeline.cycle_duration_sec)
        } else {
            None
        };
        let cancel = options.cancel.clone();
        let result = self
            .ffmpeg
            .run_with_progress(args, total, Some(Box::new(|pct| on_progress(pct))), Some(cancel))
            .await;
        if !result.ok {
            if result.cancelled || options.cancel.load(Ordering::Relaxed) {
                return Err(RenderError::Cancelled);
            }
            return Err(RenderError::Message(format!(
                "오디오 마스터 생성에 실패했어요: {}",
                tail(&result.stderr, 400)
            )));
        }
        on_progress(1.0);

        // 라우드니스 정규화
        let normalized_path = output_path.with_extension("wav.norm.wav");
        let normalize = self
            .ffmpeg
            .run_with_progress(
                vec![
                    "-y".into(),
                    "-hide_banner".into(),
                    "-loglevel".into(),
                    "error".into(),
                    "-i".into(),
                    output_path.to_string_lossy().to_string(),
                    "-af".into(),
                    format!("loudnorm=I={TARGET_LUFS}:TP={TARGET_TRUE_PEAK}:LRA=11"),
                    "-ar".into(),
                    AUDIO_SAMPLE_RATE.to_string(),
                    "-ac".into(),
                    AUDIO_CHANNELS.to_string(),
                    "-c:a".into(),
                    "pcm_s16le".into(),
                    normalized_path.to_string_lossy().to_string(),
                ],
                None,
                None,
                Some(options.cancel.clone()),
            )
            .await;
        if normalize.ok {
            let _ = std::fs::rename(&normalized_path, output_path);
        } else if normalize.cancelled {
            return Err(RenderError::Cancelled);
        }
        Ok(())
    }

    #[allow(clippy::too_many_arguments)]
    async fn build_cycle_video<P: FnMut(f64) + Send>(
        &self,
        timeline: &BuiltTimeline,
        frame_paths: &std::collections::HashMap<String, PathBuf>,
        output_path: &Path,
        width: u32,
        height: u32,
        fps: i64,
        encoder_args: &[String],
        options: &RenderOptions,
        mut on_progress: P,
    ) -> Result<(), RenderError> {
        let slides: Vec<_> = timeline
            .cycle_slides
            .iter()
            .filter(|slide| frame_paths.contains_key(&slide.image_id))
            .collect();
        if slides.is_empty() {
            return Err(RenderError::Message("영상에 사용할 프레임이 없어요.".into()));
        }
        let slide_spans: Vec<f64> = slides
            .iter()
            .map(|slide| (slide.end_sec - slide.start_sec).max(1.0 / fps as f64))
            .collect();
        let min_span = slide_spans.iter().cloned().fold(f64::INFINITY, f64::min);
        let transition_sec = if slides.len() > 1 && timeline.transition != "cut" {
            let upper = if timeline.crossfade_sec > 0.0 { 1.0 } else { 0.5 };
            let preferred = (timeline.crossfade_sec * 0.5).max(0.3);
            preferred.min(upper).min(min_span * 0.5)
        } else {
            0.0
        };

        let mut args: Vec<String> = vec!["-y".into(), "-hide_banner".into(), "-loglevel".into(), "error".into()];
        let mut filter_parts: Vec<String> = Vec::new();
        for (i, slide) in slides.iter().enumerate() {
            let frame_path = frame_paths.get(&slide.image_id).unwrap();
            let input_duration = if i == 0 {
                slide_spans[0]
            } else {
                slide_spans[i] + transition_sec
            };
            args.push("-loop".into());
            args.push("1".into());
            args.push("-framerate".into());
            args.push(fps.to_string());
            args.push("-t".into());
            args.push(format!("{input_duration:.3}"));
            args.push("-i".into());
            args.push(frame_path.to_string_lossy().to_string());
            filter_parts.push(format!(
                "[{i}:v]scale={width}:{height},setsar=1,fps={fps},format=yuv420p[v{i}]"
            ));
        }

        if slides.len() == 1 || transition_sec <= 0.0 {
            if slides.len() == 1 {
                filter_parts.push(format!(
                    "[v0]trim=duration={:.3},setpts=PTS-STARTPTS[outv]",
                    timeline.cycle_duration_sec
                ));
            } else {
                let inputs: String = (0..slides.len()).map(|i| format!("[v{i}]")).collect();
                filter_parts.push(format!(
                    "{inputs}concat=n={}:v=1:a=0[outv]",
                    slides.len()
                ));
            }
        } else {
            let mut current = "[v0]".to_string();
            let mut chain_length = slide_spans[0];
            for i in 1..slides.len() {
                let boundary = slides[i].start_sec;
                let offset = (boundary - transition_sec).min(chain_length - transition_sec).max(0.0);
                let label = if i == slides.len() - 1 {
                    "[outv]".to_string()
                } else {
                    format!("[xf{i}]")
                };
                filter_parts.push(format!(
                    "{current}[v{i}]xfade=transition=fade:duration={transition_sec:.3}:offset={offset:.3}{label}"
                ));
                chain_length = offset + slide_spans[i] + transition_sec;
                current = label;
            }
        }
        filter_parts.push(format!(
            "[outv]tpad=stop_mode=clone:stop_duration=1,trim=duration={:.3},setpts=PTS-STARTPTS[finalv]",
            timeline.cycle_duration_sec
        ));

        args.push("-filter_complex".into());
        args.push(filter_parts.join(";"));
        args.push("-map".into());
        args.push("[finalv]".into());
        args.push("-an".into());
        args.extend(encoder_args.iter().cloned());
        args.push("-r".into());
        args.push(fps.to_string());
        args.push("-g".into());
        args.push((fps * 2).to_string());
        args.push("-movflags".into());
        args.push("+faststart".into());
        args.push(output_path.to_string_lossy().to_string());

        let total = Some(timeline.cycle_duration_sec);
        let result = self
            .ffmpeg
            .run_with_progress(args, total, Some(Box::new(|pct| on_progress(pct))), Some(options.cancel.clone()))
            .await;
        if !result.ok {
            if result.cancelled || options.cancel.load(Ordering::Relaxed) {
                return Err(RenderError::Cancelled);
            }
            return Err(RenderError::Message(format!(
                "영상 인코딩에 실패했어요: {}",
                tail(&result.stderr, 400)
            )));
        }
        on_progress(1.0);
        Ok(())
    }

    #[allow(clippy::too_many_arguments)]
    async fn mux_final<P: FnMut(f64) + Send>(
        &self,
        cycle_video_path: &Path,
        cycle_audio_path: &Path,
        output_path: &Path,
        timeline: &BuiltTimeline,
        fade_out: f64,
        encoder_args: &[String],
        options: &RenderOptions,
        mut on_progress: P,
    ) -> Result<(), RenderError> {
        let total_duration = timeline.total_duration_sec;
        let cycles = timeline.cycles;
        let work_dir = output_path.parent().unwrap_or_else(|| Path::new(".")).to_path_buf();

        let mut video_source = cycle_video_path.to_path_buf();
        if cycles > 1 {
            let list_path = work_dir.join("concat-list.txt");
            let escaped = cycle_video_path.to_string_lossy().replace('\\', "/").replace('\'', "'\\''");
            let mut lines: Vec<String> = Vec::new();
            for _ in 0..cycles {
                lines.push(format!("file '{escaped}'"));
            }
            std::fs::write(&list_path, lines.join("\n")).map_err(|e| RenderError::Message(e.to_string()))?;
            let repeated_path = work_dir.join("repeated-video.mp4");
            let repeat_result = self
                .ffmpeg
                .run_with_progress(
                    vec![
                        "-y".into(),
                        "-hide_banner".into(),
                        "-loglevel".into(),
                        "error".into(),
                        "-f".into(),
                        "concat".into(),
                        "-safe".into(),
                        "0".into(),
                        "-i".into(),
                        list_path.to_string_lossy().to_string(),
                        "-c".into(),
                        "copy".into(),
                        repeated_path.to_string_lossy().to_string(),
                    ],
                    None,
                    None,
                    Some(options.cancel.clone()),
                )
                .await;
            let _ = std::fs::remove_file(&list_path);
            if !repeat_result.ok {
                if repeat_result.cancelled || options.cancel.load(Ordering::Relaxed) {
                    return Err(RenderError::Cancelled);
                }
                return Err(RenderError::Message(format!(
                    "영상 반복 결합에 실패했어요: {}",
                    tail(&repeat_result.stderr, 400)
                )));
            }
            video_source = repeated_path;
        }

        let mut args: Vec<String> = vec![
            "-y".into(),
            "-hide_banner".into(),
            "-loglevel".into(),
            "error".into(),
            "-i".into(),
            video_source.to_string_lossy().to_string(),
        ];
        if cycles > 1 {
            args.push("-stream_loop".into());
            args.push((cycles - 1).to_string());
            args.push("-i".into());
            args.push(cycle_audio_path.to_string_lossy().to_string());
        } else {
            args.push("-i".into());
            args.push(cycle_audio_path.to_string_lossy().to_string());
        }
        args.push("-map".into());
        args.push("0:v:0".into());
        args.push("-map".into());
        args.push("1:a:0".into());
        args.push("-c:v".into());
        args.push("copy".into());

        let mut audio_filters: Vec<String> = Vec::new();
        if cycles > 1 {
            audio_filters.push(format!("atrim=0:{total_duration:.3}"));
            audio_filters.push("asetpts=PTS-STARTPTS".into());
        }
        if fade_out > 0.0 {
            let fade_start = (total_duration - fade_out).max(0.0);
            audio_filters.push(format!("afade=t=out:st={fade_start:.3}:d={fade_out:.3}"));
        }
        if !audio_filters.is_empty() {
            args.push("-af".into());
            args.push(audio_filters.join(","));
        }
        args.push("-c:a".into());
        args.push("aac".into());
        args.push("-b:a".into());
        args.push(AUDIO_BITRATE.into());
        args.push("-ar".into());
        args.push(AUDIO_SAMPLE_RATE.to_string());
        args.push("-ac".into());
        args.push(AUDIO_CHANNELS.to_string());
        if fade_out > 0.0 {
            let fade_start = (total_duration - fade_out).max(0.0);
            args.push("-vf".into());
            args.push(format!("fade=t=out:st={fade_start:.3}:d={fade_out:.3}"));
            args.extend(encoder_args.iter().cloned());
        }
        args.push("-t".into());
        args.push(format!("{total_duration:.3}"));
        args.push("-movflags".into());
        args.push("+faststart".into());
        args.push(output_path.to_string_lossy().to_string());

        let result = self
            .ffmpeg
            .run_with_progress(
                args,
                Some(total_duration),
                Some(Box::new(|pct| on_progress(pct))),
                Some(options.cancel.clone()),
            )
            .await;
        if !result.ok {
            if result.cancelled || options.cancel.load(Ordering::Relaxed) {
                return Err(RenderError::Cancelled);
            }
            return Err(RenderError::Message(format!(
                "최종 영상 조립에 실패했어요: {}",
                tail(&result.stderr, 400)
            )));
        }
        on_progress(1.0);
        if video_source != cycle_video_path {
            let _ = std::fs::remove_file(&video_source);
        }
        Ok(())
    }
}

#[derive(Debug)]
pub enum RenderError {
    Cancelled,
    Message(String),
}

impl std::fmt::Display for RenderError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            RenderError::Cancelled => write!(f, "렌더링을 취소했어요."),
            RenderError::Message(message) => write!(f, "{message}"),
        }
    }
}

fn merge_output_config(base: &OutputConfig, options: &RenderOptions) -> OutputConfig {
    OutputConfig {
        resolution: options.resolution.clone().unwrap_or_else(|| base.resolution.clone()),
        fps: options.fps.unwrap_or(base.fps),
        encoder: options.encoder.clone().unwrap_or_else(|| base.encoder.clone()),
        crf: options.crf.unwrap_or(base.crf),
        bitrate_kbps: options.bitrate_kbps.unwrap_or(base.bitrate_kbps),
    }
}

fn timeline_title(project: &Project) -> String {
    let override_title = project.timeline.overlay_title.trim();
    if !override_title.is_empty() {
        return override_title.to_string();
    }
    project
        .plan
        .as_ref()
        .map(|plan| plan.youtube.overlay_title.trim().to_string())
        .unwrap_or_default()
}

fn tail(text: &str, length: usize) -> String {
    let trimmed = text.trim();
    let chars: Vec<char> = trimmed.chars().collect();
    if chars.len() > length {
        chars[chars.len() - length..].iter().collect()
    } else {
        trimmed.to_string()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn available(names: &[&str]) -> Vec<String> {
        names.iter().map(|name| name.to_string()).collect()
    }

    #[test]
    fn auto_prefers_libx264_over_hardware() {
        let args = encoder_args_for("auto", &available(&["libx264", "h264_nvenc"]), 20, 8000);
        assert_eq!(encoder_name_from_args(&args), "libx264");
    }

    #[test]
    fn explicit_hardware_missing_from_available_falls_back_to_libx264() {
        let args = encoder_args_for("h264_nvenc", &available(&["libx264"]), 20, 8000);
        assert_eq!(encoder_name_from_args(&args), "libx264");
    }

    #[test]
    fn explicit_hardware_available_is_used() {
        let args = encoder_args_for("h264_nvenc", &available(&["libx264", "h264_nvenc"]), 20, 8000);
        assert_eq!(encoder_name_from_args(&args), "h264_nvenc");
    }

    #[test]
    fn fallback_retries_with_libx264_after_encoder_error() {
        let hw_args = encoder_args_for("h264_nvenc", &available(&["h264_nvenc"]), 20, 8000);
        let error = RenderError::Message("영상 인코딩에 실패했어요: Cannot load nvcuda.dll".into());
        let fallback = fallback_encoder_args(&hw_args, &error, 20, 8000).expect("fallback args");
        assert_eq!(encoder_name_from_args(&fallback), "libx264");
        assert!(fallback.contains(&"-crf".to_string()));
    }

    #[test]
    fn fallback_is_skipped_when_cancelled_or_already_libx264() {
        let hw_args = encoder_args_for("h264_nvenc", &available(&["h264_nvenc"]), 20, 8000);
        assert!(fallback_encoder_args(&hw_args, &RenderError::Cancelled, 20, 8000).is_none());
        let sw_args = encoder_args_for("libx264", &available(&["libx264"]), 20, 8000);
        let error = RenderError::Message("failed".into());
        assert!(fallback_encoder_args(&sw_args, &error, 20, 8000).is_none());
    }

    #[test]
    fn encoder_fallback_used_only_when_hardware_request_falls_back() {
        assert!(encoder_fallback_used("h264_nvenc", "libx264"));
        assert!(!encoder_fallback_used("h264_nvenc", "h264_nvenc"));
        assert!(!encoder_fallback_used("auto", "libx264"));
        assert!(!encoder_fallback_used("libx264", "libx264"));
    }
}
