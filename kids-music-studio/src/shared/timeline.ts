// 타임라인 계산 — 서버(FFmpeg 렌더러)와 브라우저(실시간 미리보기)가 같은 결과를 쓰도록 공용 모듈로 둔다.
//
// 핵심 규칙:
// - 곡은 순서대로 배치되며 인접 곡은 crossfadeSec 만큼 겹친다.
// - 각 곡의 BPM으로 박자 격자를 만들고, beatsPerSlide 박마다 이미지가 다음 장으로 바뀐다(무한 순환).
// - loopMode: 'x1' 1사이클만 / 'repeat' N사이클 / 'target' 목표 시간까지 사이클 반복(끝 페이드아웃).
// - 렌더러는 1사이클 영상/오디오만 만든 뒤 반복하므로, 사이클 타임라인이 단일 진실 원천이다.

import {
  BEATS_PER_SLIDE_OPTIONS,
  DEFAULT_BEATS_PER_SLIDE,
  DEFAULT_CROSSFADE_SEC,
  DEFAULT_REPEAT_COUNT,
  DEFAULT_TARGET_MINUTES,
} from './presets.ts';
import type { TimelineConfig, TrackState, ImageAsset } from './types.ts';

export interface TimelineTrackSpan {
  trackId: string;
  titleKo: string;
  titleEn: string;
  /** 사이클 시작 기준 절대 시각(초) */
  startSec: number;
  /** 사이클 시작 기준 종료 시각(초) */
  endSec: number;
  bpm: number;
  firstBeatSec: number;
}

export interface TimelineCycleSlide {
  /** 사이클 안에서의 슬라이드 순번 */
  index: number;
  /** 이미지 배열 인덱스 */
  imageIndex: number;
  imageId: string;
  startSec: number;
  endSec: number;
}

export interface TimelineBeat {
  timeSec: number;
  trackId: string;
}

export interface BuiltTimeline {
  cycleDurationSec: number;
  totalDurationSec: number;
  /** 반복되는 사이클 수 (x1 = 1) */
  cycles: number;
  mode: TimelineConfig['loopMode'];
  crossfadeSec: number;
  /** 슬라이드 전환 방식 ('cut'이면 전환 겹침 없이 컷) */
  transition: TimelineConfig['transition'];
  beatsPerSlide: number;
  cycleTracks: TimelineTrackSpan[];
  cycleSlides: TimelineCycleSlide[];
  cycleBeats: TimelineBeat[];
  /** 전체 타임라인 기준 챕터(곡 시작 시각) */
  chapters: Array<{ timeSec: number; titleKo: string }>;
  warnings: string[];
}

export interface BuildTimelineInput {
  tracks: TrackState[];
  images: ImageAsset[];
  timeline: TimelineConfig;
}

const FALLBACK_BPM = 120;
const FALLBACK_TRACK_SECONDS = 60;

export function effectiveTrackDuration(track: TrackState): number {
  if (typeof track.actualSeconds === 'number' && track.actualSeconds > 0) return track.actualSeconds;
  if (typeof track.seconds === 'number' && track.seconds > 0) return track.seconds;
  return FALLBACK_TRACK_SECONDS;
}

export function effectiveTrackBpm(track: TrackState): number {
  if (typeof track.bpm === 'number' && Number.isFinite(track.bpm) && track.bpm >= 40 && track.bpm <= 220) {
    return track.bpm;
  }
  return FALLBACK_BPM;
}

export function normalizeBeatsPerSlide(value: number | undefined): number {
  const allowed = BEATS_PER_SLIDE_OPTIONS.map((option) => option.value);
  if (typeof value === 'number' && allowed.includes(value)) return value;
  return DEFAULT_BEATS_PER_SLIDE;
}

/** 선택된 완료 트랙을 타임라인용으로 정렬한다(selectedTrackIds 순서 우선, 비어 있으면 프로젝트 순서). */
export function selectTimelineTracks(tracks: TrackState[], timeline: TimelineConfig): TrackState[] {
  const done = tracks.filter((track) => track.status === 'done');
  const selectedIds = timeline.selectedTrackIds?.filter(Boolean) ?? [];
  if (selectedIds.length === 0) return done;
  const byId = new Map(done.map((track) => [track.id, track]));
  const ordered: TrackState[] = [];
  for (const id of selectedIds) {
    const track = byId.get(id);
    if (track && !ordered.includes(track)) ordered.push(track);
  }
  return ordered;
}

export function selectTimelineImages(images: ImageAsset[]): ImageAsset[] {
  return images.filter((image) => Boolean(image.fileName));
}

export function buildTimeline(input: BuildTimelineInput): BuiltTimeline {
  const warnings: string[] = [];
  const timeline = input.timeline;
  const tracks = selectTimelineTracks(input.tracks, timeline);
  const images = selectTimelineImages(input.images);
  const beatsPerSlide = normalizeBeatsPerSlide(timeline.beatsPerSlide);
  const crossfadeSec = Math.max(0, Number.isFinite(timeline.crossfadeSec) ? timeline.crossfadeSec : DEFAULT_CROSSFADE_SEC);

  if (tracks.length === 0) warnings.push('타임라인에 사용할 완료된 곡이 없어요.');
  if (images.length === 0) warnings.push('타임라인에 사용할 이미지가 없어요.');

  // 1. 사이클 안 곡 배치 (인접 곡 크로스페이드 겹침)
  const cycleTracks: TimelineTrackSpan[] = [];
  let cursor = 0;
  for (const track of tracks) {
    const duration = effectiveTrackDuration(track);
    const bpm = effectiveTrackBpm(track);
    const firstBeatSec =
      typeof track.firstBeatSec === 'number' && Number.isFinite(track.firstBeatSec)
        ? track.firstBeatSec
        : 0;
    const startSec = Math.max(0, cursor);
    const endSec = startSec + duration;
    cycleTracks.push({
      trackId: track.id,
      titleKo: track.titleKo,
      titleEn: track.titleEn,
      startSec,
      endSec,
      bpm,
      firstBeatSec: Math.min(Math.max(0, firstBeatSec), 60 / bpm),
    });
    cursor = endSec - Math.min(crossfadeSec, duration * 0.4);
  }

  const cycleDurationSec = cycleTracks.length > 0 ? cycleTracks[cycleTracks.length - 1].endSec : 0;

  // 2. 사이클 박자 격자 — 곡별 BPM·위상을 따르되 다음 곡이 시작된 지점 이후의 박자는 버린다(겹침 구간 제외).
  const cycleBeats: TimelineBeat[] = [];
  for (let i = 0; i < cycleTracks.length; i += 1) {
    const span = cycleTracks[i];
    const nextStart = i + 1 < cycleTracks.length ? cycleTracks[i + 1].startSec : cycleDurationSec;
    const beatSec = 60 / span.bpm;
    // 첫 박은 곡의 페이즈(0..beatSec), 그 이후 beatSec 간격. 겹침 구간에 들어가는 박자는 다음 곡에 맡기되
    // 다음 곡 박자 격자와 겹치면 시간 순으로 합친 뒤 중복(±50ms)을 제거한다.
    for (let t = span.startSec + span.firstBeatSec; t < nextStart - 0.02; t += beatSec) {
      if (t <= span.startSec + span.endSec + 0.001) {
        cycleBeats.push({ timeSec: t, trackId: span.trackId });
      }
    }
  }
  cycleBeats.sort((a, b) => a.timeSec - b.timeSec);
  const dedupedBeats: TimelineBeat[] = [];
  for (const beat of cycleBeats) {
    const last = dedupedBeats[dedupedBeats.length - 1];
    if (last && Math.abs(last.timeSec - beat.timeSec) < 0.04) continue;
    dedupedBeats.push(beat);
  }

  // 3. 슬라이드 경계 — 첫 박을 0번 슬라이드로 두고 beatsPerSlide 박마다 다음 이미지로 전환
  const cycleSlides: TimelineCycleSlide[] = [];
  if (images.length > 0 && cycleDurationSec > 0) {
    const boundaries: number[] = [0];
    const firstBeat = dedupedBeats[0]?.timeSec ?? 0;
    for (let beatIndex = beatsPerSlide; beatIndex < dedupedBeats.length; beatIndex += beatsPerSlide) {
      const time = dedupedBeats[beatIndex].timeSec;
      if (time <= 0.05) continue;
      if (time >= cycleDurationSec - 0.6) continue;
      const lastBoundary = boundaries[boundaries.length - 1];
      if (time - lastBoundary < 0.5) continue;
      boundaries.push(time);
    }
    // 첫 이미지는 시작부터 첫 경계까지. 박자가 시작되기 전(리드인)도 첫 이미지가 보인다.
    void firstBeat;
    for (let i = 0; i < boundaries.length; i += 1) {
      const startSec = boundaries[i];
      const endSec = i + 1 < boundaries.length ? boundaries[i + 1] : cycleDurationSec;
      cycleSlides.push({
        index: i,
        imageIndex: i % images.length,
        imageId: images[i % images.length].id,
        startSec,
        endSec,
      });
    }
  }

  // 4. 전체 길이 계산
  const mode = timeline.loopMode;
  const repeatCount = clampInt(timeline.repeatCount, 1, 30, DEFAULT_REPEAT_COUNT);
  const targetMinutes = clampInt(timeline.targetMinutes, 1, 180, DEFAULT_TARGET_MINUTES);
  let cycles = 1;
  let totalDurationSec = cycleDurationSec;
  if (mode === 'repeat') {
    cycles = repeatCount;
    totalDurationSec = cycleDurationSec * cycles;
  } else if (mode === 'target') {
    const targetSec = targetMinutes * 60;
    if (cycleDurationSec > 0) {
      cycles = Math.max(1, Math.ceil(targetSec / cycleDurationSec));
      totalDurationSec = targetSec;
    } else {
      totalDurationSec = targetSec;
    }
  }

  // 5. 챕터 타임스탬프 (곡 시작 시각)
  const chapters: Array<{ timeSec: number; titleKo: string }> = [];
  if (cycleTracks.length > 0) {
    for (let cycle = 0; cycle < cycles; cycle += 1) {
      for (const span of cycleTracks) {
        const start = cycle * cycleDurationSec + span.startSec;
        if (start >= totalDurationSec - 0.5) continue;
        if (chapters.length >= 50) break;
        const suffix = cycles > 1 ? ` (${cycle + 1}회차)` : '';
        chapters.push({ timeSec: start, titleKo: `${span.titleKo}${suffix}` });
      }
      if (chapters.length >= 50) break;
    }
  }

  return {
    cycleDurationSec,
    totalDurationSec,
    cycles,
    mode,
    crossfadeSec,
    transition: timeline.transition === 'cut' ? 'cut' : 'fade',
    beatsPerSlide,
    cycleTracks,
    cycleSlides,
    cycleBeats: dedupedBeats,
    chapters,
    warnings,
  };
}

function clampInt(value: number | undefined, min: number, max: number, fallback: number): number {
  const numeric = typeof value === 'number' && Number.isFinite(value) ? Math.round(value) : fallback;
  return Math.min(max, Math.max(min, numeric));
}

/** 전체 타임라인 시각(초)에서 현재 사이클 슬라이드를 찾는다. */
export function findSlideAt(timeline: BuiltTimeline, timeSec: number): TimelineCycleSlide | null {
  if (timeline.cycleSlides.length === 0 || timeline.cycleDurationSec <= 0) return null;
  const cycle = Math.floor(timeSec / timeline.cycleDurationSec);
  const cycleTime = timeSec - cycle * timeline.cycleDurationSec;
  const slides = timeline.cycleSlides;
  let lo = 0;
  let hi = slides.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (slides[mid].startSec <= cycleTime) lo = mid;
    else hi = mid - 1;
  }
  return slides[lo];
}

/** 전체 타임라인 시각(초)에서 현재 곡 스팬을 찾는다. */
export function findTrackSpanAt(timeline: BuiltTimeline, timeSec: number): TimelineTrackSpan | null {
  if (timeline.cycleTracks.length === 0 || timeline.cycleDurationSec <= 0) return null;
  const cycleTime = timeSec - Math.floor(timeSec / timeline.cycleDurationSec) * timeline.cycleDurationSec;
  for (const span of timeline.cycleTracks) {
    if (cycleTime >= span.startSec && cycleTime < span.endSec) return span;
  }
  return timeline.cycleTracks[timeline.cycleTracks.length - 1];
}

/** 현재 슬라이드가 바뀐 뒤 경과 시간(초)과 전환 진행률(0~1)을 돌려준다. */
export function slideProgressAt(
  timeline: BuiltTimeline,
  timeSec: number,
  transitionSec: number
): { slide: TimelineCycleSlide | null; elapsedInSlideSec: number; transitionProgress: number } {
  const slide = findSlideAt(timeline, timeSec);
  if (!slide) return { slide: null, elapsedInSlideSec: 0, transitionProgress: 1 };
  const cycleTime = timeSec - Math.floor(timeSec / timeline.cycleDurationSec) * timeline.cycleDurationSec;
  const elapsed = Math.max(0, cycleTime - slide.startSec);
  const effectiveTransition = timeline.transition === 'cut' ? 0 : transitionSec;
  const transitionProgress =
    slide.index === 0 || effectiveTransition <= 0
      ? 1
      : Math.min(1, Math.max(0, elapsed / effectiveTransition));
  return { slide, elapsedInSlideSec: elapsed, transitionProgress };
}
