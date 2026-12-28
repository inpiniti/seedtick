// 오디오 파일에서 BPM과 첫 박(다운비트) 오프셋을 추정한다 (TempoDetector.ts 이식).
// FFmpeg로 22.05kHz 모노 PCM을 디코딩한 뒤 온셋 강도(에너지 증가량)를 만들고
// 80~170 BPM 범위에서 자기상관으로 주기를 찾는다.

use std::path::Path;

use crate::ffmpeg::{decode_pcm_mono, FfmpegRunner};

pub const SAMPLE_RATE: usize = 22_050;
const MIN_BPM: f64 = 80.0;
const MAX_BPM: f64 = 170.0;

#[derive(Debug, Clone, Copy)]
pub struct TempoEstimate {
    pub bpm: f64,
    pub first_beat_sec: f64,
    pub confidence: f64,
}

pub fn analyze_tempo_from_pcm(samples: &[f32], sample_rate: usize) -> Option<TempoEstimate> {
    if samples.len() < sample_rate * 2 {
        return None;
    }
    let hop = (sample_rate as f64 * 0.01).round() as usize;
    let window_size = hop * 2;
    if samples.len() <= window_size {
        return None;
    }
    let frame_count = (samples.len() - window_size) / hop;
    if frame_count < 100 {
        return None;
    }

    // 1. 프레임 에너지 (10ms hop, 20ms window)
    let mut energy = vec![0.0_f64; frame_count];
    for f in 0..frame_count {
        let start = f * hop;
        let mut sum = 0.0_f64;
        for i in 0..window_size {
            let s = samples[start + i] as f64;
            sum += s * s;
        }
        energy[f] = (sum / window_size as f64).sqrt();
    }

    // 2. 온셋 강도 = 반파 정류된 로그 에너지 증가량
    let mut onset = vec![0.0_f64; frame_count];
    for f in 1..frame_count {
        let prev = (energy[f - 1] + 1e-5).ln();
        let curr = (energy[f] + 1e-5).ln();
        onset[f] = (curr - prev).max(0.0);
    }
    // 이동 평균으로 평탄화
    let radius = 2usize;
    let mut smooth = vec![0.0_f64; frame_count];
    for f in 0..frame_count {
        let from = f.saturating_sub(radius);
        let to = (f + radius).min(frame_count - 1);
        let mut sum = 0.0;
        for j in from..=to {
            sum += onset[j];
        }
        smooth[f] = sum / (to - from + 1) as f64;
    }

    let mean = smooth.iter().sum::<f64>() / frame_count as f64;
    for value in smooth.iter_mut() {
        *value -= mean;
    }
    let variance: f64 = smooth.iter().map(|v| v * v).sum();
    if variance <= 1e-9 {
        return None;
    }

    // 3. 자기상관으로 BPM 탐색 (10ms 프레임 기준)
    let frames_per_second = 100.0_f64;
    let min_lag = ((60.0 / MAX_BPM) * frames_per_second).floor() as usize;
    let max_lag = ((60.0 / MIN_BPM) * frames_per_second).ceil() as usize;
    let mut best_lag = 0usize;
    let mut best_score = f64::NEG_INFINITY;
    let mut scores: Vec<f64> = Vec::new();
    for lag in min_lag..=max_lag {
        let limit = (frame_count.saturating_sub(lag)).min(frames_per_second as usize * 60);
        let mut sum = 0.0;
        for f in 0..limit {
            sum += smooth[f] * smooth[f + lag];
        }
        let score = sum / variance;
        scores.push(score);
        if score > best_score {
            best_score = score;
            best_lag = lag;
        }
    }
    if best_lag == 0 || best_score <= 0.0 {
        return None;
    }

    // 4. 인접 lag 보간
    let idx = best_lag - min_lag;
    let prev_score = if idx > 0 { scores[idx - 1] } else { best_score };
    let next_score = if idx < scores.len() - 1 { scores[idx + 1] } else { best_score };
    let denom = prev_score - 2.0 * best_score + next_score;
    let shift = if denom.abs() > 1e-9 {
        0.5 * (prev_score - next_score) / denom
    } else {
        0.0
    };
    let fine_lag = best_lag as f64 + shift.clamp(-0.5, 0.5);
    let bpm = 60.0 / (fine_lag / frames_per_second);
    if !bpm.is_finite() || bpm <= 0.0 {
        return None;
    }

    // 5. 첫 박 위상
    let period_frames = fine_lag;
    let mut best_phase = 0.0_f64;
    let mut best_phase_score = f64::NEG_INFINITY;
    let phase_steps = period_frames.round().max(1.0) as usize;
    for p in 0..phase_steps {
        let mut score = 0.0;
        let mut f = p as f64;
        while f < frame_count as f64 {
            let i = f.round() as usize;
            if i < frame_count {
                score += smooth[i];
            }
            f += period_frames;
        }
        if score > best_phase_score {
            best_phase_score = score;
            best_phase = p as f64 / frames_per_second;
        }
    }

    let confidence = (best_score * 2.0).clamp(0.0, 1.0);
    Some(TempoEstimate {
        bpm: (bpm * 10.0).round() / 10.0,
        first_beat_sec: (best_phase * 1000.0).round() / 1000.0,
        confidence: (confidence * 100.0).round() / 100.0,
    })
}

pub async fn detect_tempo_from_file(ffmpeg: &FfmpegRunner, file_path: &Path) -> Option<TempoEstimate> {
    let samples = decode_pcm_mono(ffmpeg, file_path).await?;
    analyze_tempo_from_pcm(&samples, SAMPLE_RATE)
}
