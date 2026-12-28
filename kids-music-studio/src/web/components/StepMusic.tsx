// 2단계 — 5~10곡 배치 생성 큐 (ZeroGPU 쿼터 표시, 개별 재시도·재생성, BPM 수정, 순서 변경)

import { useMemo, useState } from 'react';
import { estimateMusicGpuSeconds, formatDurationKo, formatGpuSeconds } from '../../shared/format.ts';
import { MUSIC_SECONDS_DEFAULT, MUSIC_SECONDS_MAX, MUSIC_SECONDS_MIN, MUSIC_SECONDS_OPTIONS } from '../../shared/presets.ts';
import type { MusicQuota, Project, TrackState } from '../../shared/types.ts';
import { api, ApiError, fileUrl } from '../api.ts';
import { Button, Card, EmptyState, Field, ProgressBar, SectionTitle, StatusPill } from './ui.tsx';

interface Props {
  project: Project;
  quota: MusicQuota | null;
  onRefreshQuota: (force?: boolean) => void;
  onProject: (project: Project) => void;
  onToast: (message: string) => void;
  onNext: () => void;
}

export function StepMusic({ project, quota, onRefreshQuota, onProject, onToast, onNext }: Props) {
  const [seconds, setSeconds] = useState(project.tracks[0]?.seconds ?? MUSIC_SECONDS_DEFAULT);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const tracks = project.tracks;
  const doneCount = tracks.filter((track) => track.status === 'done').length;
  const activeCount = tracks.filter((track) => track.status === 'generating' || track.status === 'queued').length;
  const errorCount = tracks.filter((track) => track.status === 'error').length;

  const remainingGpu = quota?.total_remaining_seconds ?? 0;
  const estimatedPerTrack = estimateMusicGpuSeconds(seconds);
  const estimatedTotal = estimatedPerTrack * Math.max(1, tracks.length - doneCount);

  const startBatch = async (options: { trackIds?: string[]; regenerate?: boolean; seconds?: number } = {}) => {
    setBusy(true);
    setError(null);
    try {
      await api.startMusic(project.id, {
        trackIds: options.trackIds,
        regenerate: options.regenerate,
        seconds: options.seconds ?? seconds,
      });
      onToast(options.regenerate ? '곡을 새로 만들기 시작했어요' : '음악 만들기를 시작했어요');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '음악 생성을 시작하지 못했어요.');
    } finally {
      setBusy(false);
    }
  };

  const cancelBatch = async () => {
    try {
      await api.cancelMusic(project.id);
      onToast('음악 만들기를 취소했어요');
    } catch {
      // 무시
    }
  };

  if (tracks.length === 0) {
    return (
      <Card>
        <EmptyState
          icon="🎼"
          title="아직 곡 목록이 없어요"
          description="1단계에서 테마를 입력해 기획을 만들면 여기에 곡이 나타나요."
        />
      </Card>
    );
  }

  return (
    <>
      <Card>
        <SectionTitle
          step={2}
          title="음악 5~10곡을 한 번에 만들어요"
          description="ACE Music v1 Flash가 곡마다 다른 악기 조합으로 만들어요. 곡이 끝나는 즉시 저장되고 BPM을 자동으로 찾아요."
          action={
            <>
              {activeCount > 0 && (
                <Button variant="danger" onClick={() => void cancelBatch()}>
                  만들기 취소
                </Button>
              )}
              {doneCount < tracks.length && activeCount === 0 && (
                <Button variant="primary" loading={busy} onClick={() => void startBatch()}>
                  {doneCount > 0 ? `남은 ${tracks.length - doneCount}곡 만들기` : `음악 ${tracks.length}곡 만들기`}
                </Button>
              )}
              {doneCount > 0 && activeCount === 0 && (
                <Button variant="secondary" onClick={onNext}>
                  3단계 이미지로 넘어가기
                </Button>
              )}
            </>
          }
        />

        <div className="row">
          <Field label="곡당 길이" hint={`${MUSIC_SECONDS_MIN}~${MUSIC_SECONDS_MAX}초 · 길수록 GPU를 더 써요`}>
            <div className="chip-row">
              {MUSIC_SECONDS_OPTIONS.map((option) => (
                <button
                  key={option}
                  type="button"
                  className={`chip${seconds === option ? ' active' : ''}`}
                  onClick={() => setSeconds(option)}
                >
                  {option}초
                </button>
              ))}
            </div>
          </Field>
        </div>

        {quota && (
          <div className="plan-block">
            <h3>
              <span>ZeroGPU 남은 쿼터</span>
              <StatusPill tone={remainingGpu > estimatedPerTrack ? 'green' : 'orange'}>
                {formatGpuSeconds(remainingGpu)} 남음
              </StatusPill>
            </h3>
            <p className="help-text">
              남은 곡 {Math.max(0, tracks.length - doneCount)}곡 예상 사용량은 약{' '}
              <strong>{formatGpuSeconds(estimatedTotal)}</strong>이에요 (곡당 약 {formatGpuSeconds(estimatedPerTrack)}).
              {remainingGpu < estimatedTotal && ' 남은 쿼터로는 일부 곡이 실패할 수 있어요. 쿼터가 초기화된 뒤 이어서 만들 수 있어요.'}
            </p>
            <div className="chip-row">
              <Button variant="ghost" small onClick={() => onRefreshQuota(true)}>
                쿼터 새로고침
              </Button>
              <span className="help-text">
                키 {quota.available_key_count}/{quota.key_count}개 사용 가능 · 총 {formatGpuSeconds(quota.total_base_seconds)}
              </span>
            </div>
          </div>
        )}

        {error && <div className="track-error">{error}</div>}
        {tracks.length > 0 && (
          <ProgressBar
            value={tracks.length > 0 ? (doneCount / tracks.length) * 100 : 0}
            label={`${doneCount}/${tracks.length}곡`}
          />
        )}
        {errorCount > 0 && activeCount === 0 && (
          <p className="help-text">실패한 {errorCount}곡은 아래에서 곡별로 다시 시도할 수 있어요.</p>
        )}
      </Card>

      <Card>
        <SectionTitle
          title="곡 목록"
          description="순서를 바꾸거나 BPM을 직접 고칠 수 있어요. 마음에 안 드는 곡은 새 시드로 다시 만들 수 있어요."
          action={
            activeCount === 0 ? (
              <Button
                variant="ghost"
                small
                onClick={() => {
                  if (window.confirm('완료된 곡을 포함해 모든 곡을 새로 만들까요?')) {
                    void startBatch({ regenerate: true, trackIds: tracks.map((track) => track.id) });
                  }
                }}
              >
                전체 새로 만들기
              </Button>
            ) : undefined
          }
        />
        <div className="track-list">
          {tracks.map((track, index) => (
            <TrackCard
              key={track.id}
              project={project}
              track={track}
              index={index}
              total={tracks.length}
              disabled={activeCount > 0}
              onProject={onProject}
              onToast={onToast}
              onRetry={() => void startBatch({ trackIds: [track.id], regenerate: track.status === 'done' })}
              onMove={(direction) => {
                const nextIndex = index + direction;
                if (nextIndex < 0 || nextIndex >= tracks.length) return;
                const order = tracks.map((item) => item.id);
                [order[index], order[nextIndex]] = [order[nextIndex], order[index]];
                void api.reorderTracks(project.id, order).catch(() => onToast('순서를 바꾸지 못했어요'));
              }}
            />
          ))}
        </div>
      </Card>
    </>
  );
}

function TrackCard({
  project,
  track,
  index,
  total,
  disabled,
  onProject,
  onToast,
  onRetry,
  onMove,
}: {
  project: Project;
  track: TrackState;
  index: number;
  total: number;
  disabled: boolean;
  onProject: (project: Project) => void;
  onToast: (message: string) => void;
  onRetry: () => void;
  onMove: (direction: number) => void;
}) {
  const [bpmDraft, setBpmDraft] = useState(track.bpm ? String(track.bpm) : '');
  const [saving, setSaving] = useState(false);
  const [showPrompt, setShowPrompt] = useState(false);

  const saveBpm = async () => {
    const parsed = Number.parseFloat(bpmDraft);
    if (bpmDraft.trim() === '') {
      await patch({ bpm: null as unknown as number });
      return;
    }
    if (!Number.isFinite(parsed) || parsed < 40 || parsed > 220) {
      onToast('BPM은 40~220 사이 숫자로 넣어 주세요');
      return;
    }
    await patch({ bpm: parsed });
  };

  const patch = async (body: Partial<TrackState>) => {
    setSaving(true);
    try {
      await api.updateTrack(project.id, track.id, body);
      onProject(await api.getProject(project.id));
    } catch (err) {
      onToast(err instanceof ApiError ? err.message : '곡 정보를 저장하지 못했어요.');
    } finally {
      setSaving(false);
    }
  };

  const statusPill = useMemo(() => {
    switch (track.status) {
      case 'done':
        return <StatusPill tone="green">완료</StatusPill>;
      case 'generating':
        return <StatusPill tone="blue">만드는 중…</StatusPill>;
      case 'queued':
        return <StatusPill tone="orange">대기 중</StatusPill>;
      case 'error':
        return <StatusPill tone="red">실패</StatusPill>;
      default:
        return <StatusPill tone="neutral">준비됨</StatusPill>;
    }
  }, [track.status]);

  return (
    <div className="track-card">
      <div className="track-head">
        <span className="track-index">{index + 1}</span>
        <div>
          <div className="track-title">{track.titleKo}</div>
          <div className="track-sub">{track.titleEn}</div>
        </div>
        {statusPill}
        <div className="track-actions">
          <Button variant="ghost" small disabled={disabled || index === 0} onClick={() => onMove(-1)} aria-label="위로">
            ↑
          </Button>
          <Button variant="ghost" small disabled={disabled || index === total - 1} onClick={() => onMove(1)} aria-label="아래로">
            ↓
          </Button>
          {track.status === 'error' && (
            <Button variant="primary" small disabled={disabled} onClick={onRetry}>
              다시 시도
            </Button>
          )}
          {track.status === 'done' && (
            <Button variant="secondary" small disabled={disabled} onClick={onRetry}>
              새 시드로 다시
            </Button>
          )}
          <Button variant="ghost" small onClick={() => setShowPrompt((value) => !value)}>
            {showPrompt ? '프롬프트 숨기기' : '프롬프트 보기'}
          </Button>
          <Button
            variant="danger"
            small
            disabled={disabled}
            onClick={() => {
              if (window.confirm(`‘${track.titleKo}’ 곡을 목록에서 뺄까요?`)) {
                void api
                  .deleteTrack(project.id, track.id)
                  .then(() => api.getProject(project.id))
                  .then(onProject)
                  .catch(() => onToast('곡을 빼지 못했어요.'));
              }
            }}
          >
            빼기
          </Button>
        </div>
      </div>

      {track.status === 'done' && track.fileName && (
        <div className="track-body">
          <audio controls preload="none" src={fileUrl(project.id, 'audio', track.fileName)} />
        </div>
      )}

      <div className="track-meta">
        {track.status === 'done' && (
          <>
            <span>길이 {formatDurationKo(track.actualSeconds ?? track.seconds)}</span>
            <label>
              BPM{' '}
              <input
                className="input input-small bpm-input"
                value={bpmDraft}
                onChange={(event) => setBpmDraft(event.target.value)}
                onBlur={() => void saveBpm()}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') void saveBpm();
                }}
                disabled={saving}
                inputMode="decimal"
                aria-label="BPM"
              />
            </label>
            <span className="track-sub">
              {track.bpmSource === 'manual' ? '직접 입력' : track.bpmSource === 'auto' ? '자동 검출' : 'BPM 없음'}
            </span>
            {track.gpuUsedSeconds !== undefined && <span>GPU {formatGpuSeconds(track.gpuUsedSeconds)} 사용</span>}
            {track.seed !== undefined && <span>시드 {track.seed}</span>}
          </>
        )}
        {track.status === 'error' && track.error && <span className="track-error">{track.error}</span>}
        {track.status === 'generating' && <span>생성 중이에요. 길게는 1~2분 정도 걸려요…</span>}
      </div>

      {showPrompt && (
        <div className="plan-item">
          <strong>ACE Music 프롬프트</strong>
          <p className="mono">{track.promptEn}</p>
        </div>
      )}
    </div>
  );
}
