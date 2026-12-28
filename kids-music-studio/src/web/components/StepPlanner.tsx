// 1단계 — 한국어 테마 입력 → LLM 일괄 기획(음악·이미지·유튜브 메타)

import { useState } from 'react';
import {
  DEFAULT_THEME_KO,
  KIDS_PRESET,
  SCENE_COUNT_DEFAULT,
  SCENE_COUNT_MAX,
  SCENE_COUNT_MIN,
  TRACK_COUNT_DEFAULT,
  TRACK_COUNT_MAX,
  TRACK_COUNT_MIN,
  THEME_SUGGESTIONS,
} from '../../shared/presets.ts';
import type { Project } from '../../shared/types.ts';
import { api, ApiError } from '../api.ts';
import { Button, Card, Chip, Field, SectionTitle, StatusPill } from './ui.tsx';
import { CopyButton } from './CopyButton.tsx';

interface Props {
  project: Project;
  onProject: (project: Project) => void;
  onToast: (message: string) => void;
  onNext: () => void;
}

export function StepPlanner({ project, onProject, onToast, onNext }: Props) {
  const [themeKo, setThemeKo] = useState(project.themeKo || '');
  const [trackCount, setTrackCount] = useState(
    project.plan?.music.tracks.length ?? TRACK_COUNT_DEFAULT
  );
  const [sceneCount, setSceneCount] = useState(
    project.plan?.images.scenes.length ?? SCENE_COUNT_DEFAULT
  );
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const runPlan = async () => {
    const theme = themeKo.trim() || DEFAULT_THEME_KO;
    setLoading(true);
    setError(null);
    try {
      const result = await api.plan(project.id, { themeKo: theme, trackCount, sceneCount });
      onProject(result.project);
      onToast(
        result.plan.source === 'llm'
          ? '음악·이미지·유튜브 기획을 만들었어요'
          : 'LLM 연결이 어려워 기본 템플릿으로 기획을 만들었어요'
      );
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '기획을 만들지 못했어요.');
    } finally {
      setLoading(false);
    }
  };

  const plan = project.plan;

  return (
    <>
      <Card>
        <SectionTitle
          step={1}
          title="어떤 음악 영상을 만들까요?"
          description="한국어로 대충 한 줄만 적어 주세요. 만 2세용 키즈 BGM 프리셋이 자동으로 붙어요."
        />
        <div className="preset-banner">
          <span aria-hidden="true">🎵</span>
          <span>입력한 테마 + “{KIDS_PRESET.promptPhraseKo}” 프리셋으로 기획해요</span>
        </div>
        <div className="theme-input-row">
          <Field label="테마 (한국어)" hint={KIDS_PRESET.descriptionKo}>
            <input
              className="input"
              value={themeKo}
              onChange={(event) => setThemeKo(event.target.value)}
              placeholder={DEFAULT_THEME_KO}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !loading) void runPlan();
              }}
            />
          </Field>
          <Button variant="primary" loading={loading} onClick={() => void runPlan()}>
            {plan ? '다시 기획하기' : '기획 만들기'}
          </Button>
        </div>
        <div className="chip-row">
          {THEME_SUGGESTIONS.map((suggestion) => (
            <Chip
              key={suggestion}
              active={themeKo.trim() === suggestion}
              onClick={() => setThemeKo(suggestion)}
            >
              {suggestion}
            </Chip>
          ))}
        </div>
        <div className="row">
          <Field label={`곡 개수 (${TRACK_COUNT_MIN}~${TRACK_COUNT_MAX}곡)`}>
            <input
              className="input input-small"
              type="number"
              min={TRACK_COUNT_MIN}
              max={TRACK_COUNT_MAX}
              value={trackCount}
              onChange={(event) =>
                setTrackCount(Math.min(TRACK_COUNT_MAX, Math.max(TRACK_COUNT_MIN, Number(event.target.value) || TRACK_COUNT_DEFAULT)))
              }
            />
          </Field>
          <Field label={`이미지 개수 (${SCENE_COUNT_MIN}~${SCENE_COUNT_MAX}장)`}>
            <input
              className="input input-small"
              type="number"
              min={SCENE_COUNT_MIN}
              max={SCENE_COUNT_MAX}
              value={sceneCount}
              onChange={(event) =>
                setSceneCount(Math.min(SCENE_COUNT_MAX, Math.max(SCENE_COUNT_MIN, Number(event.target.value) || SCENE_COUNT_DEFAULT)))
              }
            />
          </Field>
        </div>
        {error && <div className="track-error">{error}</div>}
        <p className="help-text">
          곡은 ACE Music v1 Flash용 영어 프롬프트로, 이미지는 16:9 키즈 벡터 일러스트 영어 프롬프트로,
          유튜브 제목·설명·태그·썸네일 타이틀까지 한 번에 추천해요.
        </p>
      </Card>

      {plan && (
        <Card>
          <SectionTitle
            title="기획 결과"
            description={`모델: ${plan.model ?? '기본 템플릿'} · 테마: ${project.themeKo}`}
            action={
              <Button variant="primary" onClick={onNext}>
                음악 만들기로 넘어가기
              </Button>
            }
          />
          <div className="plan-grid">
            <PlanBlock title={`음악 ${plan.music.tracks.length}곡`} tag={plan.source === 'llm' ? 'LLM 추천' : '템플릿'}>
              <p className="help-text mono">{plan.music.masterStyleEn}</p>
              <div className="plan-list">
                {plan.music.tracks.map((track, index) => (
                  <div className="plan-item" key={`${track.titleKo}-${index}`}>
                    <strong>
                      {index + 1}. {track.titleKo} <small className="track-sub">{track.titleEn}</small>
                    </strong>
                    <p>{track.promptEn}</p>
                    <CopyButton text={track.promptEn} label="프롬프트 복사" small />
                  </div>
                ))}
              </div>
            </PlanBlock>

            <PlanBlock title={`이미지 ${plan.images.scenes.length}장`} tag="16:9 키즈 벡터">
              <p className="help-text mono">{plan.images.masterArtStyleEn}</p>
              <div className="plan-list">
                {plan.images.scenes.map((scene, index) => (
                  <div className="plan-item" key={`${scene.labelKo}-${index}`}>
                    <strong>
                      {index + 1}. {scene.labelKo}{' '}
                      {scene.isThumbnailCandidate && <StatusPill tone="blue">썸네일 후보</StatusPill>}
                    </strong>
                    <p>{scene.promptEn}</p>
                    <CopyButton text={scene.promptEn} label="프롬프트 복사" small />
                  </div>
                ))}
              </div>
            </PlanBlock>

            <PlanBlock title="유튜브 패키지" tag={plan.youtube.overlayTitle}>
              <div className="plan-list">
                <div className="plan-item">
                  <strong>영상 상단·썸네일 타이틀</strong>
                  <p className="mono">{plan.youtube.overlayTitle}</p>
                </div>
                {plan.youtube.titleCandidates.map((title, index) => (
                  <div className="plan-item" key={index}>
                    <strong>제목 후보 {index + 1}</strong>
                    <p>{title}</p>
                    <CopyButton text={title} label="제목 복사" small />
                  </div>
                ))}
                <div className="plan-item">
                  <strong>설명 인트로</strong>
                  <p>{plan.youtube.descriptionIntroKo}</p>
                </div>
                <div className="plan-item">
                  <strong>태그</strong>
                  <p>{plan.youtube.tags.join(', ')}</p>
                  <CopyButton text={plan.youtube.tags.join(', ')} label="태그 복사" small />
                </div>
                <div className="plan-item">
                  <strong>고정 댓글</strong>
                  <p>{plan.youtube.pinnedCommentKo}</p>
                </div>
              </div>
            </PlanBlock>
          </div>
        </Card>
      )}
    </>
  );
}

function PlanBlock({ title, tag, children }: { title: string; tag?: string; children: React.ReactNode }) {
  return (
    <div className="plan-block">
      <h3>
        <span>{title}</span>
        {tag && <StatusPill tone="neutral">{tag}</StatusPill>}
      </h3>
      {children}
    </div>
  );
}
