// 5단계 — FFmpeg 렌더링(1사이클 인코딩 → 반복 결합) + MP4 다운로드/폴더 열기

import { useMemo, useState } from 'react';
import { formatBytes, formatClock, formatClockDateTime, formatDurationKo } from '../../shared/format.ts';
import { RESOLUTION_PRESETS } from '../../shared/presets.ts';
import { buildTimeline } from '../../shared/timeline.ts';
import type { EncoderPreference, OutputConfig, Project, RenderJob, Resolution } from '../../shared/types.ts';
import { api, ApiError, fileUrl } from '../api.ts';
import { Button, Card, Field, ProgressBar, SectionTitle, Segmented, StatusPill } from './ui.tsx';
import { isDesktopApp, openOutputsDir, saveOutputFile } from '../desktop.ts';

interface Props {
  project: Project;
  onProject: (project: Project) => void;
  onToast: (message: string) => void;
  encoders: string[];
}

const ENCODER_OPTIONS: Array<{ value: EncoderPreference; label: string; encoderName?: string }> = [
  { value: 'auto', label: '자동 (CPU 우선 · 안정)' },
  { value: 'h264_nvenc', label: 'NVIDIA NVENC', encoderName: 'h264_nvenc' },
  { value: 'h264_qsv', label: 'Intel Quick Sync', encoderName: 'h264_qsv' },
  { value: 'h264_amf', label: 'AMD AMF', encoderName: 'h264_amf' },
  { value: 'h264_videotoolbox', label: 'macOS VideoToolbox', encoderName: 'h264_videotoolbox' },
  { value: 'libx264', label: 'CPU (libx264 · 고화질)' },
];

const ACTIVE: RenderJob['status'][] = ['queued', 'preparing', 'audio', 'video', 'muxing'];

export function StepExport({ project, onProject, onToast, encoders }: Props) {
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const timeline = useMemo(
    () => buildTimeline({ tracks: project.tracks, images: project.images, timeline: project.timeline }),
    [project.tracks, project.images, project.timeline]
  );
  const renders = project.renders;
  const activeRender = renders.find((job) => ACTIVE.includes(job.status));

  const patchOutput = async (patch: Partial<OutputConfig>) => {
    try {
      const updated = await api.patchProject(project.id, { output: patch });
      onProject(updated);
    } catch (err) {
      onToast(err instanceof ApiError ? err.message : '출력 설정을 저장하지 못했어요.');
    }
  };

  const startRender = async () => {
    setStarting(true);
    setError(null);
    try {
      const result = await api.startRender(project.id, {
        resolution: project.output.resolution,
        encoder: project.output.encoder,
        crf: project.output.crf,
      });
      onProject(result.project);
      onToast('영상 만들기를 시작했어요');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '영상 만들기를 시작하지 못했어요.');
    } finally {
      setStarting(false);
    }
  };

  const cancelRender = async () => {
    try {
      await api.cancelRender(project.id);
      onToast('영상 만들기를 취소했어요');
    } catch {
      // 무시
    }
  };

  const availableEncoders = encoders;
  const resolution = RESOLUTION_PRESETS[project.output.resolution];
  const estimatedSizeMb = Math.round((project.output.bitrateKbps / 8) * timeline.totalDurationSec / 1024);

  return (
    <>
      <Card>
        <SectionTitle
          step={5}
          title="최종 영상을 만들고 내려받아요"
          description="1사이클만 인코딩한 뒤 반복 결합해서 45~60분 영상도 빠르게 만들어요."
          action={
            activeRender ? (
              <Button variant="danger" onClick={() => void cancelRender()}>
                만들기 취소
              </Button>
            ) : (
              <Button
                variant="primary"
                loading={starting}
                disabled={timeline.cycleDurationSec <= 0 || timeline.cycleSlides.length === 0}
                onClick={() => void startRender()}
              >
                MP4 영상 만들기
              </Button>
            )
          }
        />

        <div className="summary-grid">
          <div className="summary-cell">
            <span>최종 길이</span>
            <strong>{formatClock(timeline.totalDurationSec)}</strong>
          </div>
          <div className="summary-cell">
            <span>해상도</span>
            <strong>{resolution.width}×{resolution.height}</strong>
          </div>
          <div className="summary-cell">
            <span>예상 용량</span>
            <strong>약 {estimatedSizeMb >= 1024 ? `${(estimatedSizeMb / 1024).toFixed(1)} GB` : `${estimatedSizeMb} MB`}</strong>
          </div>
        </div>

        <div className="grid-2">
          <Field label="해상도">
            <Segmented<Resolution>
              value={project.output.resolution}
              options={[
                { value: '1080p', label: '1080p (1920×1080)' },
                { value: '720p', label: '720p (1280×720)' },
              ]}
              onChange={(value) => void patchOutput({ resolution: value })}
            />
          </Field>
          <Field
            label="인코더"
            hint="하드웨어 인코더를 골라도 드라이버가 없어 실패하면 자동으로 CPU로 전환돼요."
          >
            <select
              className="select"
              value={project.output.encoder}
              onChange={(event) => void patchOutput({ encoder: event.target.value as EncoderPreference })}
            >
              {ENCODER_OPTIONS.map((option) => {
                const unavailable =
                  option.encoderName && availableEncoders.length > 0 && !availableEncoders.includes(option.encoderName);
                return (
                  <option key={option.value} value={option.value} disabled={Boolean(unavailable)}>
                    {option.label}
                    {unavailable ? ' (이 PC에서 사용 불가)' : ''}
                  </option>
                );
              })}
            </select>
          </Field>
          <Field label={`화질 (CRF ${project.output.crf} · 낮을수록 고화질)`}>
            <input
              type="range"
              min={16}
              max={28}
              step={1}
              value={project.output.crf}
              onChange={(event) => void patchOutput({ crf: Number(event.target.value) })}
            />
          </Field>
          <Field label={`하드웨어 비트레이트 (${project.output.bitrateKbps} kbps)`}>
            <input
              type="range"
              min={3000}
              max={16000}
              step={500}
              value={project.output.bitrateKbps}
              onChange={(event) => void patchOutput({ bitrateKbps: Number(event.target.value) })}
            />
          </Field>
        </div>

        {timeline.warnings.length > 0 && (
          <div className="warning-list">
            {timeline.warnings.map((warning) => (
              <div className="warning-item" key={warning}>
                {warning}
              </div>
            ))}
          </div>
        )}
        {error && <div className="track-error">{error}</div>}
      </Card>

      <Card>
        <SectionTitle title="만든 영상" description={`${renders.length}개 기록`} />
        {renders.length === 0 ? (
          <p className="help-text">아직 만든 영상이 없어요. 위의 MP4 영상 만들기 버튼을 눌러 주세요.</p>
        ) : (
          <div className="render-list">
            {renders.map((job) => (
              <RenderItem
                key={job.id}
                project={project}
                job={job}
                onProject={onProject}
                onToast={onToast}
              />
            ))}
          </div>
        )}
      </Card>
    </>
  );
}

function RenderItem({
  project,
  job,
  onProject,
  onToast,
}: {
  project: Project;
  job: RenderJob;
  onProject: (project: Project) => void;
  onToast: (message: string) => void;
}) {
  const [actionError, setActionError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const active = ACTIVE.includes(job.status);
  const statusPill = (() => {
    switch (job.status) {
      case 'done':
        return <StatusPill tone="green">완성</StatusPill>;
      case 'error':
        return <StatusPill tone="red">실패</StatusPill>;
      case 'cancelled':
        return <StatusPill tone="neutral">취소됨</StatusPill>;
      default:
        return <StatusPill tone="blue">만드는 중</StatusPill>;
    }
  })();

  const file = job.outputFile ?? '';
  const mp4Url = file ? fileUrl(project.id, 'outputs', file, true) : '';
  const desktop = isDesktopApp();

  const downloadMp4 = async () => {
    if (!file) return;
    setSaving(true);
    setActionError(null);
    try {
      const savedPath = await saveOutputFile(project.id, file, project.name);
      if (savedPath) {
        onToast('영상을 선택한 위치에 저장했어요.');
      } else {
        onToast('저장을 취소했어요.');
      }
    } catch (err) {
      const message = err instanceof Error && err.message ? err.message : '영상을 저장하지 못했어요.';
      setActionError(message);
      onToast('영상을 저장하지 못했어요.');
    } finally {
      setSaving(false);
    }
  };

  const openFolder = async () => {
    setActionError(null);
    try {
      const opened = await openOutputsDir(project.id);
      if (!opened) setActionError('출력 폴더는 데스크탑 앱에서만 열 수 있어요.');
    } catch (err) {
      const message = err instanceof Error && err.message ? err.message : '출력 폴더를 열지 못했어요.';
      setActionError(message);
      onToast('출력 폴더를 열지 못했어요.');
    }
  };

  return (
    <div className="render-item">
      <div className="render-head">
        <strong>{job.durationSec ? formatDurationKo(job.durationSec) : '영상'}</strong>
        {statusPill}
        {job.sizeBytes ? <span className="track-sub">{formatBytes(job.sizeBytes)}</span> : null}
        <span className="track-sub">{formatClockDateTime(job.startedAt)}</span>
        <span className="spacer" />
        {job.status === 'done' && file && (
          <Button
            variant="danger"
            small
            onClick={() => {
              if (!window.confirm('이 영상 파일과 기록을 지울까요?')) return;
              void api
                .deleteRender(project.id, job.id)
                .then(() => api.getProject(project.id))
                .then(onProject)
                .catch(() => onToast('영상을 지우지 못했어요.'));
            }}
          >
            지우기
          </Button>
        )}
      </div>
      {active && <ProgressBar value={job.progress} label={`${job.progress}%`} />}
      {active && <span className="track-sub">{job.message}</span>}
      {job.status === 'error' && job.error && <div className="render-error">{job.error}</div>}
      {job.status === 'done' && file && (
        <>
          <video controls preload="metadata" src={fileUrl(project.id, 'outputs', file)} style={{ width: '100%', borderRadius: 12, maxHeight: 320, background: '#000' }} />
          <div className="render-links">
            {desktop ? (
              <Button variant="primary" small loading={saving} onClick={() => void downloadMp4()}>
                MP4 다운로드
              </Button>
            ) : (
              <a className="btn btn-primary btn-small" href={mp4Url} download={`${project.name}.mp4`}>
                MP4 다운로드
              </a>
            )}
            {desktop && (
              <Button variant="secondary" small onClick={() => void openFolder()}>
                📁 출력 폴더 열기
              </Button>
            )}
          </div>
          {actionError && <div className="track-error">{actionError}</div>}
        </>
      )}
    </div>
  );
}
