// 타임라인 계산 — src/shared/timeline.ts와 동일한 규칙을 Rust로 옮긴 것.
// 곡 배치(크로스페이드 겹침), BPM 박자 격자, 슬라이드 경계(무한 순환), 루프/목표 시간 계산.

use crate::presets::{
    BEATS_PER_SLIDE_OPTIONS, DEFAULT_BEATS_PER_SLIDE, DEFAULT_CROSSFADE_SEC, DEFAULT_REPEAT_COUNT,
    DEFAULT_TARGET_MINUTES,
};
use crate::types::{
    BuiltTimeline, Chapter, ImageAsset, TimelineBeat, TimelineConfig, TimelineCycleSlide,
    TimelineTrackSpan, TrackState, TrackStatus,
};

const FALLBACK_BPM: f64 = 120.0;
const FALLBACK_TRACK_SECONDS: f64 = 60.0;

pub fn effective_track_duration(track: &TrackState) -> f64 {
    if let Some(actual) = track.actual_seconds {
        if actual.is_finite() && actual > 0.0 {
            return actual;
        }
    }
    if track.seconds.is_finite() && track.seconds > 0.0 {
        return track.seconds;
    }
    FALLBACK_TRACK_SECONDS
}

pub fn effective_track_bpm(track: &TrackState) -> f64 {
    if let Some(bpm) = track.bpm {
        if bpm.is_finite() && (40.0..=220.0).contains(&bpm) {
            return bpm;
        }
    }
    FALLBACK_BPM
}

pub fn normalize_beats_per_slide(value: i64) -> i64 {
    if BEATS_PER_SLIDE_OPTIONS.contains(&value) {
        value
    } else {
        DEFAULT_BEATS_PER_SLIDE
    }
}

/// 선택된 완료 트랙을 타임라인용으로 정렬한다(selectedTrackIds 순서 우선, 비어 있으면 프로젝트 순서).
pub fn select_timeline_tracks(tracks: &[TrackState], timeline: &TimelineConfig) -> Vec<TrackState> {
    let done: Vec<&TrackState> = tracks
        .iter()
        .filter(|track| track.status == TrackStatus::Done)
        .collect();
    let selected: Vec<&String> = timeline
        .selected_track_ids
        .iter()
        .filter(|id| !id.is_empty())
        .collect();
    if selected.is_empty() {
        return done.into_iter().cloned().collect();
    }
    let mut ordered: Vec<TrackState> = Vec::new();
    for id in selected {
        if let Some(track) = done.iter().find(|track| &track.id == id) {
            if !ordered.iter().any(|existing| existing.id == track.id) {
                ordered.push((*track).clone());
            }
        }
    }
    ordered
}

pub fn build_timeline(tracks: &[TrackState], images: &[ImageAsset], timeline: &TimelineConfig) -> BuiltTimeline {
    let mut warnings: Vec<String> = Vec::new();
    let selected_tracks = select_timeline_tracks(tracks, timeline);
    let valid_images: Vec<&ImageAsset> = images
        .iter()
        .filter(|image| !image.file_name.is_empty())
        .collect();
    let beats_per_slide = normalize_beats_per_slide(timeline.beats_per_slide);
    let crossfade_sec = if timeline.crossfade_sec.is_finite() {
        timeline.crossfade_sec.max(0.0)
    } else {
        DEFAULT_CROSSFADE_SEC
    };

    if selected_tracks.is_empty() {
        warnings.push("타임라인에 사용할 완료된 곡이 없어요.".to_string());
    }
    if valid_images.is_empty() {
        warnings.push("타임라인에 사용할 이미지가 없어요.".to_string());
    }

    // 1. 사이클 안 곡 배치 (인접 곡 크로스페이드 겹침)
    let mut cycle_tracks: Vec<TimelineTrackSpan> = Vec::new();
    let mut cursor = 0.0_f64;
    for track in &selected_tracks {
        let duration = effective_track_duration(track);
        let bpm = effective_track_bpm(track);
        let first_beat = track
            .first_beat_sec
            .filter(|v| v.is_finite())
            .unwrap_or(0.0);
        let start_sec = cursor.max(0.0);
        let end_sec = start_sec + duration;
        cycle_tracks.push(TimelineTrackSpan {
            track_id: track.id.clone(),
            title_ko: track.title_ko.clone(),
            title_en: track.title_en.clone(),
            start_sec,
            end_sec,
            bpm,
            first_beat_sec: first_beat.max(0.0).min(60.0 / bpm),
        });
        cursor = end_sec - crossfade_sec.min(duration * 0.4);
    }

    let cycle_duration_sec = cycle_tracks.last().map(|span| span.end_sec).unwrap_or(0.0);

    // 2. 사이클 박자 격자
    let mut cycle_beats: Vec<TimelineBeat> = Vec::new();
    for (i, span) in cycle_tracks.iter().enumerate() {
        let next_start = cycle_tracks
            .get(i + 1)
            .map(|next| next.start_sec)
            .unwrap_or(cycle_duration_sec);
        let beat_sec = 60.0 / span.bpm;
        let mut t = span.start_sec + span.first_beat_sec;
        let mut guard = 0;
        while t < next_start - 0.02 && guard < 100_000 {
            if t <= span.start_sec + span.end_sec + 0.001 {
                cycle_beats.push(TimelineBeat {
                    time_sec: t,
                    track_id: span.track_id.clone(),
                });
            }
            t += beat_sec;
            guard += 1;
        }
    }
    cycle_beats.sort_by(|a, b| a.time_sec.partial_cmp(&b.time_sec).unwrap_or(std::cmp::Ordering::Equal));
    let mut deduped_beats: Vec<TimelineBeat> = Vec::new();
    for beat in cycle_beats {
        if let Some(last) = deduped_beats.last() {
            if (last.time_sec - beat.time_sec).abs() < 0.04 {
                continue;
            }
        }
        deduped_beats.push(beat);
    }

    // 3. 슬라이드 경계 — beatsPerSlide 박마다 다음 이미지로 전환(무한 순환)
    let mut cycle_slides: Vec<TimelineCycleSlide> = Vec::new();
    if !valid_images.is_empty() && cycle_duration_sec > 0.0 {
        let mut boundaries: Vec<f64> = vec![0.0];
        let mut beat_index = beats_per_slide;
        while (beat_index as usize) < deduped_beats.len() {
            let time = deduped_beats[beat_index as usize].time_sec;
            let last_boundary = *boundaries.last().unwrap_or(&0.0);
            if time > 0.05 && time < cycle_duration_sec - 0.6 && time - last_boundary >= 0.5 {
                boundaries.push(time);
            }
            beat_index += beats_per_slide;
        }
        let image_count = valid_images.len();
        for (i, start) in boundaries.iter().enumerate() {
            let end = boundaries
                .get(i + 1)
                .copied()
                .unwrap_or(cycle_duration_sec);
            let image_index = i % image_count;
            cycle_slides.push(TimelineCycleSlide {
                index: i,
                image_index,
                image_id: valid_images[image_index].id.clone(),
                start_sec: *start,
                end_sec: end,
            });
        }
    }

    // 4. 전체 길이 계산
    let mode = timeline.loop_mode.clone();
    let repeat_count = clamp_int(timeline.repeat_count, 1, 30, DEFAULT_REPEAT_COUNT);
    let target_minutes = clamp_int(timeline.target_minutes, 1, 180, DEFAULT_TARGET_MINUTES);
    let mut cycles = 1_i64;
    let mut total_duration_sec = cycle_duration_sec;
    if mode == "repeat" {
        cycles = repeat_count;
        total_duration_sec = cycle_duration_sec * cycles as f64;
    } else if mode == "target" {
        let target_sec = target_minutes as f64 * 60.0;
        if cycle_duration_sec > 0.0 {
            cycles = ((target_sec / cycle_duration_sec).ceil() as i64).max(1);
            total_duration_sec = target_sec;
        } else {
            total_duration_sec = target_sec;
        }
    }

    // 5. 챕터 타임스탬프
    let mut chapters: Vec<Chapter> = Vec::new();
    'outer: for cycle in 0..cycles {
        for span in &cycle_tracks {
            let start = cycle as f64 * cycle_duration_sec + span.start_sec;
            if start >= total_duration_sec - 0.5 {
                continue;
            }
            if chapters.len() >= 50 {
                break 'outer;
            }
            let suffix = if cycles > 1 {
                format!(" ({}회차)", cycle + 1)
            } else {
                String::new()
            };
            chapters.push(Chapter {
                time_sec: start,
                title_ko: format!("{}{}", span.title_ko, suffix),
            });
        }
    }

    BuiltTimeline {
        cycle_duration_sec,
        total_duration_sec,
        cycles,
        mode,
        crossfade_sec,
        transition: if timeline.transition == "cut" {
            "cut".to_string()
        } else {
            "fade".to_string()
        },
        beats_per_slide,
        cycle_tracks,
        cycle_slides,
        cycle_beats: deduped_beats,
        chapters,
        warnings,
    }
}

fn clamp_int(value: i64, min: i64, max: i64, _fallback: i64) -> i64 {
    value.clamp(min, max)
}
