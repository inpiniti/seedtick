import { describe, expect, test } from 'bun:test';
import { buildTimeline, findSlideAt, findTrackSpanAt, slideProgressAt } from '../src/shared/timeline.ts';
import type { ImageAsset, TrackState } from '../src/shared/types.ts';

function track(id: string, seconds: number, bpm: number, overrides: Partial<TrackState> = {}): TrackState {
  return {
    id,
    index: 0,
    titleKo: id,
    titleEn: id,
    promptEn: 'prompt',
    seconds,
    status: 'done',
    actualSeconds: seconds,
    fileName: `${id}.mp3`,
    bpm,
    firstBeatSec: 0,
    ...overrides,
  };
}

function image(id: string): ImageAsset {
  return {
    id,
    fileName: `${id}.png`,
    labelKo: id,
    promptEn: '',
    width: 1920,
    height: 1080,
    isThumbnail: false,
    createdAt: new Date().toISOString(),
    clip: null,
  };
}

const baseTimeline = {
  loopMode: 'x1' as const,
  repeatCount: 3,
  targetMinutes: 45,
  beatsPerSlide: 4,
  crossfadeSec: 1.5,
  selectedTrackIds: [],
  showOverlay: true,
  overlayTitle: 'cute happy music',
  transition: 'fade' as const,
};

describe('buildTimeline', () => {
  test('places tracks sequentially with crossfade overlap', () => {
    const built = buildTimeline({
      tracks: [track('a', 10, 120), track('b', 12, 120)],
      images: [image('i1'), image('i2')],
      timeline: baseTimeline,
    });
    expect(built.cycleTracks).toHaveLength(2);
    expect(built.cycleTracks[0].startSec).toBe(0);
    expect(built.cycleTracks[1].startSec).toBeCloseTo(8.5, 3);
    expect(built.cycleDurationSec).toBeCloseTo(20.5, 3);
    expect(built.cycles).toBe(1);
    expect(built.totalDurationSec).toBeCloseTo(20.5, 3);
  });

  test('computes repeat and target loop counts', () => {
    const tracks = [track('a', 10, 120), track('b', 12, 120)];
    const images = [image('i1'), image('i2')];
    const repeat = buildTimeline({ tracks, images, timeline: { ...baseTimeline, loopMode: 'repeat', repeatCount: 3 } });
    expect(repeat.cycles).toBe(3);
    expect(repeat.totalDurationSec).toBeCloseTo(61.5, 3);

    const target = buildTimeline({ tracks, images, timeline: { ...baseTimeline, loopMode: 'target', targetMinutes: 1 } });
    expect(target.totalDurationSec).toBe(60);
    expect(target.cycles).toBe(Math.ceil(60 / 20.5));
  });

  test('switches slides on beat grid and cycles images infinitely', () => {
    const built = buildTimeline({
      tracks: [track('a', 10, 120)],
      images: [image('i1'), image('i2')],
      timeline: { ...baseTimeline, beatsPerSlide: 4 },
    });
    // 120bpm → 0.5초 박, 4박마다 전환 → 0, 2, 4, 6, 8초 경계
    expect(built.cycleSlides.length).toBe(5);
    expect(built.cycleSlides[0].imageIndex).toBe(0);
    expect(built.cycleSlides[1].imageIndex).toBe(1);
    expect(built.cycleSlides[2].imageIndex).toBe(0);
    expect(built.cycleSlides[1].startSec).toBeCloseTo(2, 3);
    expect(built.cycleSlides[2].startSec).toBeCloseTo(4, 3);
    expect(findSlideAt(built, 3)?.imageIndex).toBe(1);
    expect(findSlideAt(built, 7)?.imageIndex).toBe(1);
    expect(findTrackSpanAt(built, 1)?.trackId).toBe('a');
  });

  test('warns when no tracks or images', () => {
    const built = buildTimeline({ tracks: [], images: [], timeline: baseTimeline });
    expect(built.warnings.length).toBeGreaterThanOrEqual(2);
    expect(built.cycleDurationSec).toBe(0);
  });

  test('selectedTrackIds controls order and membership', () => {
    const tracks = [track('a', 10, 120), track('b', 10, 120), track('c', 10, 120)];
    const built = buildTimeline({
      tracks,
      images: [image('i1')],
      timeline: { ...baseTimeline, selectedTrackIds: ['c', 'a'] },
    });
    expect(built.cycleTracks.map((span) => span.trackId)).toEqual(['c', 'a']);
  });

  test('slideProgressAt honors transition mode', () => {
    const built = buildTimeline({
      tracks: [track('a', 10, 120)],
      images: [image('i1'), image('i2')],
      timeline: { ...baseTimeline, beatsPerSlide: 4, transition: 'cut' },
    });
    const progress = slideProgressAt(built, 2.1, 1.5);
    expect(progress.slide?.imageIndex).toBe(1);
    expect(progress.transitionProgress).toBe(1);
  });

  test('chapters list track starts across cycles', () => {
    const built = buildTimeline({
      tracks: [track('a', 10, 120), track('b', 10, 120)],
      images: [image('i1')],
      timeline: { ...baseTimeline, loopMode: 'repeat', repeatCount: 2 },
    });
    expect(built.chapters.length).toBe(4);
    expect(built.chapters[0].timeSec).toBe(0);
    expect(built.chapters[1].timeSec).toBeCloseTo(8.5, 3);
    expect(built.chapters[2].timeSec).toBeCloseTo(18.5, 3);
  });
});
