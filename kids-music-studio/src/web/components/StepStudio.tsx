// 4단계 — 실시간 박자 싱크 미리보기 + 루프/길이/타이틀 설정 + 썸네일·유튜브 패키지

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { formatClock, formatDurationKo } from '../../shared/format.ts';
import {
  BEATS_PER_SLIDE_OPTIONS,
  DEFAULT_BEATS_PER_SLIDE,
  DEFAULT_REPEAT_COUNT,
  DEFAULT_TARGET_MINUTES,
  REPEAT_COUNT_MAX,
  REPEAT_COUNT_MIN,
  TARGET_MINUTE_OPTIONS,
} from '../../shared/presets.ts';
import { buildTimeline } from '../../shared/timeline.ts';
import type { LoopMode, Project, TimelineConfig } from '../../shared/types.ts';
import { api, ApiError, fileUrl } from '../api.ts';
import {
  audioUrlFor,
  computePreviewFrame,
  createPreviewState,
  drawPreviewFrame,
  loadImageElement,
  PreviewAudio,
  type PreviewTrackSource,
} from '../preview.ts';
import { Button, Card, Field, SectionTitle, Segmented } from './ui.tsx';
import { CopyButton } from './CopyButton.tsx';

interface Props {
  project: Project;
  onProject: (project: Project) => void;
  onToast: (message: string) => void;
  onNext: () => void;
}

interface YoutubePack {
  overlayTitle: string;
  titles: string[];
  description: string;
  tagsLine: string;
  hashtagsLine: string;
  pinnedComment: string;
  durationLabel: string;
  durationTextKo: string;
}

export function StepStudio({ project, onProject, onToast, onNext }: Props) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const imagesRef = useRef<Map<string, HTMLImageElement>>(new Map());
  const audioRef = useRef<PreviewAudio | null>(null);
  const rafRef = useRef<number | null>(null);
  const playingRef = useRef(false);

  const [imagesLoaded, setImagesLoaded] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [pack, setPack] = useState<YoutubePack | null>(null);
  const [thumbUrl, setThumbUrl] = useState<string | null>(null);
  const [thumbLoading, setThumbLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [titleDraft, setTitleDraft] = useState(project.timeline.overlayTitle);
  useEffect(() => {
    setTitleDraft(project.timeline.overlayTitle);
  }, [project.timeline.overlayTitle]);

  const timeline = useMemo(
    () => buildTimeline({ tracks: project.tracks, images: project.images, timeline: project.timeline }),
    [project.tracks, project.images, project.timeline]
  );
  const previewState = useMemo(() => createPreviewState(project), [project]);

  const doneTracks = project.tracks.filter((track) => track.status === 'done' && track.fileName);
  const selectedIds = project.timeline.selectedTrackIds;
  const selectedTracks = selectedIds.length > 0
    ? doneTracks.filter((track) => selectedIds.includes(track.id))
    : doneTracks;

  // 이미지 프리로드
  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      const next = new Map<string, HTMLImageElement>();
      let loaded = 0;
      for (const image of project.images) {
        try {
          const element = await loadImageElement(fileUrl(project.id, 'images', image.fileName));
          next.set(image.id, element);
          loaded += 1;
        } catch {
          // 건너뜀
        }
        if (cancelled) return;
        setImagesLoaded(loaded);
      }
      imagesRef.current = next;
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [project.id, project.images]);

  // 유튜브 패키지
  useEffect(() => {
    let cancelled = false;
    api
      .youtubePack(project.id)
      .then((result) => {
        if (!cancelled) setPack(result);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [project.id, project.updatedAt]);

  // 미리보기 그리기
  const drawAt = useCallback(
    (timeSec: number) => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const frame = computePreviewFrame(previewState, timeSec);
      drawPreviewFrame(canvas, frame, imagesRef.current, {
        showOverlay: project.timeline.showOverlay,
        overlayTitle: project.timeline.overlayTitle,
      });
    },
    [previewState, project.timeline.showOverlay, project.timeline.overlayTitle]
  );

  useEffect(() => {
    if (!playing) drawAt(currentTime);
  }, [drawAt, imagesLoaded, playing, currentTime]);

  // 정지 상태에서도 첫 프레임 표시
  useEffect(() => {
    drawAt(0);
  }, [drawAt, imagesLoaded]);

  const previewTracks = useMemo<PreviewTrackSource[]>(() => {
    return timeline.cycleTracks
      .map((span) => {
        const track = project.tracks.find((item) => item.id === span.trackId);
        if (!track?.fileName) return null;
        return {
          url: audioUrlFor(project.id, track.fileName),
          startSec: span.startSec,
          endSec: span.endSec,
          crossfadeSec: timeline.crossfadeSec,
        };
      })
      .filter((item): item is PreviewTrackSource => Boolean(item));
  }, [timeline, project.tracks, project.id]);

  const stopPlayback = useCallback(() => {
    playingRef.current = false;
    setPlaying(false);
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    audioRef.current?.stop();
  }, []);

  const startPlayback = useCallback(async () => {
    if (timeline.cycleDurationSec <= 0 || previewTracks.length === 0) {
      onToast('먼저 완료된 곡이 필요해요.');
      return;
    }
    try {
      const audio = audioRef.current ?? new PreviewAudio();
      audioRef.current = audio;
      const startAt = currentTime % timeline.totalDurationSec;
      const cycleOffset = timeline.cycleDurationSec > 0 ? startAt % timeline.cycleDurationSec : 0;
      await audio.loadTracks(previewTracks, timeline.cycleDurationSec);
      audio.setTracks(previewTracks);
      audio.play(previewTracks, cycleOffset);
      playingRef.current = true;
      setPlaying(true);
      const startWall = performance.now();
      const tick = () => {
        if (!playingRef.current) return;
        const elapsed = (performance.now() - startWall) / 1000;
        const total = startAt + elapsed;
        const time = timeline.totalDurationSec > 0 ? total % timeline.totalDurationSec : 0;
        setCurrentTime(time);
        drawAt(time);
        rafRef.current = requestAnimationFrame(tick);
      };
      rafRef.current = requestAnimationFrame(tick);
    } catch (err) {
      onToast(err instanceof Error ? err.message : '미리보기를 재생하지 못했어요.');
    }
  }, [timeline, previewTracks, currentTime, drawAt, onToast]);

  useEffect(() => {
    return () => {
      stopPlayback();
      audioRef.current?.close();
    };
  }, [stopPlayback]);

  // 선택 곡이나 타임라인이 바뀌면 미리보기 오디오를 다시 준비한다.
  const previewKey = previewTracks.map((track) => track.url).join('|') + `#${timeline.cycleDurationSec.toFixed(2)}#${timeline.crossfadeSec}`;
  useEffect(() => {
    if (playingRef.current) {
      stopPlayback();
      setCurrentTime(0);
    }
    audioRef.current?.clear();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [previewKey]);

  const patchTimeline = async (patch: Partial<TimelineConfig>) => {
    setSaving(true);
    setError(null);
    try {
      const updated = await api.patchProject(project.id, { timeline: patch });
      onProject(updated);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '설정을 저장하지 못했어요.');
    } finally {
      setSaving(false);
    }
  };

  const makeThumbnail = async () => {
    setThumbLoading(true);
    try {
      const result = await api.buildThumbnail(project.id);
      setThumbUrl(`${result.url}`);
      onToast('썸네일을 만들었어요');
    } catch (err) {
      onToast(err instanceof ApiError ? err.message : '썸네일을 만들지 못했어요.');
    } finally {
      setThumbLoading(false);
    }
  };

  const toggleTrack = (trackId: string) => {
    const current = new Set(selectedTracks.map((track) => track.id));
    if (current.has(trackId)) current.delete(trackId);
    else current.add(trackId);
    const order = doneTracks.map((track) => track.id).filter((id) => current.has(id));
    void patchTimeline({ selectedTrackIds: order });
  };

  const loopMode = project.timeline.loopMode;

  return (
    <>
      <Card>
        <SectionTitle
          step={4}
          title="박자에 맞춰 미리보고 길이를 정해요"
          description="이미지는 곡의 BPM 박자에 맞춰 무한 순환하고, 원하는 만큼 반복하거나 목표 시간에 맞출 수 있어요."
          action={
            <Button variant="primary" onClick={onNext}>
              5단계 영상 만들기로 넘어가기
            </Button>
          }
        />

        <div className="studio-grid">
          <div className="studio-side">
            <div className="preview-stage">
              <canvas ref={canvasRef} width={960} height={540} />
            </div>
            <div className="preview-controls">
              {playing ? (
                <Button variant="secondary" onClick={stopPlayback}>
                  일시정지
                </Button>
              ) : (
                <Button variant="primary" onClick={() => void startPlayback()} disabled={timeline.cycleDurationSec <= 0}>
                  ▶ 미리보기 재생
                </Button>
              )}
              <Button
                variant="ghost"
                small
                onClick={() => {
                  stopPlayback();
                  setCurrentTime(0);
                  drawAt(0);
                }}
              >
                처음으로
              </Button>
              <span className="preview-time">
                {formatClock(currentTime)} / {formatClock(timeline.totalDurationSec)}
              </span>
            </div>
            <div className="preview-meta">
              <span>1사이클 {formatDurationKo(timeline.cycleDurationSec)}</span>
              <span>·</span>
              <span>{timeline.cycles}회 재생</span>
              <span>·</span>
              <span>슬라이드 {timeline.cycleSlides.length}개</span>
              {timeline.warnings.map((warning) => (
                <div className="warning-item" key={warning}>
                  {warning}
                </div>
              ))}
            </div>
          </div>

          <div className="studio-side">
            <div className="summary-grid">
              <div className="summary-cell">
                <span>최종 길이</span>
                <strong>{formatClock(timeline.totalDurationSec)}</strong>
              </div>
              <div className="summary-cell">
                <span>곡</span>
                <strong>{timeline.cycleTracks.length}곡</strong>
              </div>
              <div className="summary-cell">
                <span>이미지</span>
                <strong>{project.images.length}장</strong>
              </div>
            </div>

            <div className="studio-group">
              <h4>영상 길이</h4>
              <Segmented<LoopMode>
                value={loopMode}
                options={[
                  { value: 'x1', label: '1회 재생' },
                  { value: 'repeat', label: 'N회 반복' },
                  { value: 'target', label: '목표 시간' },
                ]}
                onChange={(value) => void patchTimeline({ loopMode: value })}
              />
              {loopMode === 'repeat' && (
                <Field label={`반복 횟수 (${REPEAT_COUNT_MIN}~${REPEAT_COUNT_MAX}회)`}>
                  <input
                    className="input input-small"
                    type="number"
                    min={REPEAT_COUNT_MIN}
                    max={REPEAT_COUNT_MAX}
                    value={project.timeline.repeatCount}
                    onChange={(event) =>
                      void patchTimeline({
                        repeatCount: Math.min(REPEAT_COUNT_MAX, Math.max(REPEAT_COUNT_MIN, Number(event.target.value) || DEFAULT_REPEAT_COUNT)),
                      })
                    }
                  />
                </Field>
              )}
              {loopMode === 'target' && (
                <Field label="목표 시간 (마지막은 자연스럽게 페이드아웃)">
                  <div className="chip-row">
                    {TARGET_MINUTE_OPTIONS.map((minutes) => (
                      <button
                        key={minutes}
                        type="button"
                        className={`chip${project.timeline.targetMinutes === minutes ? ' active' : ''}`}
                        onClick={() => void patchTimeline({ targetMinutes: minutes })}
                      >
                        {minutes}분
                      </button>
                    ))}
                    <input
                      className="input input-small bpm-input"
                      type="number"
                      min={1}
                      max={180}
                      value={project.timeline.targetMinutes}
                      onChange={(event) =>
                        void patchTimeline({ targetMinutes: Number(event.target.value) || DEFAULT_TARGET_MINUTES })
                      }
                      aria-label="목표 시간(분)"
                    />
                  </div>
                </Field>
              )}
            </div>

            <div className="studio-group">
              <h4>박자 전환 간격</h4>
              <Segmented<number>
                value={project.timeline.beatsPerSlide}
                options={BEATS_PER_SLIDE_OPTIONS.map((option) => ({ value: option.value, label: option.label }))}
                onChange={(value) => void patchTimeline({ beatsPerSlide: value || DEFAULT_BEATS_PER_SLIDE })}
              />
              <Field label="전환 효과">
                <Segmented<TimelineConfig['transition']>
                  value={project.timeline.transition}
                  options={[
                    { value: 'fade', label: '부드럽게 페이드' },
                    { value: 'cut', label: '박자에 맞춰 컷' },
                  ]}
                  onChange={(value) => void patchTimeline({ transition: value })}
                />
              </Field>
              <Field label={`곡 크로스페이드 (${project.timeline.crossfadeSec}초)`}>
                <input
                  type="range"
                  min={0}
                  max={3}
                  step={0.1}
                  value={project.timeline.crossfadeSec}
                  onChange={(event) => void patchTimeline({ crossfadeSec: Number(event.target.value) })}
                />
              </Field>
            </div>

            <div className="studio-group">
              <h4>상단 타이틀 오버레이</h4>
              <div className="chip-row">
                <button
                  type="button"
                  className={`chip${project.timeline.showOverlay ? ' active' : ''}`}
                  onClick={() => void patchTimeline({ showOverlay: true })}
                >
                  표시
                </button>
                <button
                  type="button"
                  className={`chip${!project.timeline.showOverlay ? ' active' : ''}`}
                  onClick={() => void patchTimeline({ showOverlay: false })}
                >
                  숨김
                </button>
              </div>
              <input
                className="input input-small"
                value={titleDraft}
                onChange={(event) => setTitleDraft(event.target.value)}
                onBlur={() => {
                  if (titleDraft !== project.timeline.overlayTitle) void patchTimeline({ overlayTitle: titleDraft });
                }}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') (event.target as HTMLInputElement).blur();
                }}
                placeholder="cute happy music"
                disabled={!project.timeline.showOverlay}
                aria-label="상단 타이틀"
              />
            </div>

            <div className="studio-group">
              <h4>사용할 곡 ({selectedTracks.length}곡 선택)</h4>
              <div className="chip-row">
                {doneTracks.length === 0 && <span className="help-text">완료된 곡이 아직 없어요.</span>}
                {doneTracks.map((track) => {
                  const active = selectedTracks.includes(track);
                  return (
                    <button
                      key={track.id}
                      type="button"
                      className={`chip${active ? ' active' : ''}`}
                      onClick={() => toggleTrack(track.id)}
                      title={track.titleKo}
                    >
                      {active ? '✓ ' : ''}
                      {track.titleKo}
                    </button>
                  );
                })}
              </div>
              {error && <div className="track-error">{error}</div>}
              {saving && <span className="help-text">저장 중…</span>}
            </div>
          </div>
        </div>
      </Card>

      <Card>
        <SectionTitle
          title="썸네일과 유튜브 업로드 패키지"
          description="대표 이미지에 상단 타이틀을 얹은 1280×720 썸네일과 복붙용 유튜브 메타를 만들어요."
          action={
            <Button variant="primary" loading={thumbLoading} onClick={() => void makeThumbnail()} disabled={project.images.length === 0}>
              썸네일 만들기
            </Button>
          }
        />
        <div className="pack-grid">
          <div className="pack-block">
            <h4>
              <span>썸네일 미리보기</span>
              {thumbUrl && (
                <a className="btn btn-secondary btn-small" href={`/api/projects/${project.id}/files/outputs/thumbnail.png?download=1`} download>
                  PNG 다운로드
                </a>
              )}
            </h4>
            <div className="thumbnail-preview">
              {thumbUrl ? <img src={thumbUrl} alt="썸네일 미리보기" /> : <div className="empty-state">썸네일 만들기를 눌러 주세요</div>}
            </div>
          </div>

          <div className="pack-block">
            <h4>
              <span>제목 후보</span>
              <CopyButton text={pack?.titles.join('\n') ?? ''} label="전체 복사" small />
            </h4>
            {(pack?.titles ?? []).map((title, index) => (
              <div className="pack-title" key={index}>
                <span>{title}</span>
                <CopyButton text={title} label="복사" small variant="ghost" />
              </div>
            ))}
            {pack && (
              <>
                <h4>
                  <span>태그</span>
                  <CopyButton text={pack.tagsLine} label="복사" small />
                </h4>
                <pre>{pack.tagsLine}</pre>
              </>
            )}
          </div>

          <div className="pack-block">
            <h4>
              <span>설명란 (타임스탬프 포함)</span>
              <CopyButton text={pack?.description ?? ''} label="설명 복사" small />
            </h4>
            <pre>{pack?.description ?? '기획을 만들면 여기에 설명란이 나타나요.'}</pre>
          </div>

          <div className="pack-block">
            <h4>
              <span>고정 댓글 · 전체 패키지</span>
              <CopyButton text={pack?.pinnedComment ?? ''} label="댓글 복사" small />
            </h4>
            <pre>{pack?.pinnedComment ?? ''}</pre>
            <a
              className="btn btn-secondary btn-small"
              href={`/api/projects/${project.id}/youtube-pack?format=text`}
              download="youtube-upload-pack.txt"
            >
              youtube-upload-pack.txt 저장
            </a>
          </div>
        </div>
      </Card>
    </>
  );
}
