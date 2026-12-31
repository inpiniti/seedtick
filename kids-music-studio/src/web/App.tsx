// 키즈 뮤직 스튜디오 메인 앱 — 프로젝트 목록(사이드바) + 5단계 워크스페이스

import { useCallback, useEffect, useRef, useState } from 'react';
import { formatGpuSeconds } from '../shared/format.ts';
import type { MusicQuota, Project, ProjectSummary, PublicSettings, SystemInfo } from '../shared/types.ts';
import { api, ApiError, subscribeProjectEvents } from './api.ts';
import { StepExport } from './components/StepExport.tsx';
import { StepImages } from './components/StepImages.tsx';
import { StepMusic } from './components/StepMusic.tsx';
import { StepPlanner } from './components/StepPlanner.tsx';
import { StepStudio } from './components/StepStudio.tsx';
import { Button } from './components/ui.tsx';
import { SettingsModal } from './components/SettingsModal.tsx';
import { isDesktopApp, openDataDir } from './desktop.ts';

type Step = 1 | 2 | 3 | 4 | 5;

const STEPS: Array<{ step: Step; label: string }> = [
  { step: 1, label: '기획' },
  { step: 2, label: '음악' },
  { step: 3, label: '이미지' },
  { step: 4, label: '스튜디오' },
  { step: 5, label: '영상 만들기' },
];

export function App() {
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [project, setProject] = useState<Project | null>(null);
  const [step, setStep] = useState<Step>(1);
  const [system, setSystem] = useState<SystemInfo | null>(null);
  const [quota, setQuota] = useState<MusicQuota | null>(null);
  const [toasts, setToasts] = useState<Array<{ id: number; message: string }>>([]);
  const [bootError, setBootError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const toastId = useRef(0);
  const projectRef = useRef<Project | null>(null);
  projectRef.current = project;

  const showToast = useCallback((message: string) => {
    const id = (toastId.current += 1);
    setToasts((list) => [...list, { id, message }]);
    setTimeout(() => {
      setToasts((list) => list.filter((item) => item.id !== id));
    }, 3200);
  }, []);

  const refreshProjects = useCallback(async () => {
    const result = await api.listProjects();
    setProjects(result.projects);
    return result.projects;
  }, []);

  const refreshQuota = useCallback((force = false) => {
    void api
      .quota(force)
      .then(setQuota)
      .catch(() => {
        // 쿼터 조회 실패는 조용히 무시
      });
  }, []);

  const applySavedSettings = useCallback((next: PublicSettings) => {
    setSystem((prev) =>
      prev
        ? {
            ...prev,
            gatewayConfigured: next.secretConfigured,
            gatewayUrl: next.gatewayUrl,
            settings: next,
          }
        : prev
    );
    refreshQuota(true);
  }, [refreshQuota]);

  // 최초 로드
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [systemInfo, projectList] = await Promise.all([api.system(), api.listProjects()]);
        if (cancelled) return;
        setSystem(systemInfo);
        setProjects(projectList.projects);
        if (projectList.projects.length > 0) {
          const latest = await api.getProject(projectList.projects[0].id);
          if (!cancelled) setProject(latest);
        }
      } catch (error) {
        if (!cancelled) setBootError(error instanceof ApiError ? error.message : '앱을 시작하지 못했어요.');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    refreshQuota(false);
    const timer = setInterval(() => refreshQuota(false), 60_000);
    return () => clearInterval(timer);
  }, [refreshQuota]);

  // SSE 구독
  useEffect(() => {
    if (!project?.id) return;
    const unsubscribe = subscribeProjectEvents(project.id, (next) => {
      setProject(next);
    });
    return unsubscribe;
  }, [project?.id]);

  // 프로젝트 목록 요약은 프로젝트 갱신 시 갱신
  useEffect(() => {
    if (!project) return;
    setProjects((list) =>
      list.map((item) =>
        item.id === project.id
          ? {
              ...item,
              name: project.name,
              themeKo: project.themeKo,
              updatedAt: project.updatedAt,
              trackCount: project.tracks.length,
              doneTrackCount: project.tracks.filter((track) => track.status === 'done').length,
              imageCount: project.images.length,
              hasPlan: Boolean(project.plan),
            }
          : item
      )
    );
  }, [project]);

  const createProject = async () => {
    setCreating(true);
    try {
      const result = await api.createProject();
      setProject(result.project);
      setStep(1);
      await refreshProjects();
      showToast('새 프로젝트를 만들었어요');
    } catch (error) {
      showToast(error instanceof ApiError ? error.message : '프로젝트를 만들지 못했어요.');
    } finally {
      setCreating(false);
    }
  };

  const selectProject = async (id: string) => {
    try {
      const next = await api.getProject(id);
      setProject(next);
      setStep(1);
    } catch (error) {
      showToast(error instanceof ApiError ? error.message : '프로젝트를 불러오지 못했어요.');
    }
  };

  const deleteProject = async () => {
    if (!project) return;
    if (!window.confirm(`‘${project.name}’ 프로젝트와 그 안의 음원·이미지·영상을 모두 지울까요?`)) return;
    try {
      await api.deleteProject(project.id);
      setProject(null);
      await refreshProjects();
      showToast('프로젝트를 지웠어요');
    } catch (error) {
      showToast(error instanceof ApiError ? error.message : '프로젝트를 지우지 못했어요.');
    }
  };

  const renameProject = async () => {
    if (!project) return;
    const nextName = window.prompt('프로젝트 이름', project.name);
    if (nextName === null || !nextName.trim()) return;
    try {
      const updated = await api.patchProject(project.id, { name: nextName.trim() });
      setProject(updated);
      await refreshProjects();
    } catch {
      showToast('이름을 바꾸지 못했어요.');
    }
  };

  const hardwareEncoders = ['h264_nvenc', 'h264_qsv', 'h264_amf', 'h264_videotoolbox'];
  const usableEncoders = system
    ? [
        ...system.ffmpeg.encoders.filter((name) => !hardwareEncoders.includes(name)),
        ...(system.ffmpeg.usableHardwareEncoders ?? system.ffmpeg.encoders.filter((name) => hardwareEncoders.includes(name))),
      ]
    : [];

  const openDataFolder = async () => {
    try {
      const opened = await openDataDir();
      if (!opened) showToast('데이터 폴더는 데스크탑 앱에서만 열 수 있어요.');
    } catch (error) {
      showToast(error instanceof Error && error.message ? error.message : '데이터 폴더를 열지 못했어요.');
    }
  };

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-mark" aria-hidden="true">🎵</div>
          <div>
            <h1>키즈 뮤직 스튜디오</h1>
            <p>만 2세 음악·이미지 영상</p>
          </div>
        </div>

        <Button variant="primary" loading={creating} onClick={() => void createProject()}>
          + 새 프로젝트 만들기
        </Button>

        <div className="project-list">
          {projects.length === 0 && <p className="help-text">아직 프로젝트가 없어요. 새 프로젝트를 만들어 시작해요.</p>}
          {projects.map((item) => (
            <button
              key={item.id}
              type="button"
              className={`project-item${project?.id === item.id ? ' active' : ''}`}
              onClick={() => void selectProject(item.id)}
            >
              <strong>{item.name}</strong>
              <span>
                {item.themeKo || '테마 없음'} · 곡 {item.doneTrackCount}/{item.trackCount} · 이미지 {item.imageCount}
              </span>
            </button>
          ))}
        </div>

        <div className="sidebar-footer">
          <button
            type="button"
            className={`settings-trigger${system?.gatewayConfigured ? '' : ' needs-setup'}`}
            onClick={() => setSettingsOpen(true)}
          >
            <span className={`dot ${system?.gatewayConfigured ? 'ok' : 'bad'}`} />
            <span>{system?.gatewayConfigured ? 'AI 게이트웨이 연결됨' : '시크릿을 입력해 주세요'}</span>
            <span className="settings-gear" aria-hidden="true">⚙</span>
          </button>
          <div className="system-line">
            <span className={`dot ${system?.ffmpeg.available ? 'ok' : 'bad'}`} />
            <span>{system?.ffmpeg.available ? `FFmpeg ${system.ffmpeg.version ?? ''}` : 'FFmpeg를 찾지 못했어요'}</span>
          </div>
          {quota && (
            <div className="system-line">
              <span className="dot ok" />
              <span>ZeroGPU {formatGpuSeconds(quota.total_remaining_seconds)} 남음</span>
            </div>
          )}
          {isDesktopApp() && system?.dataDir && (
            <button
              type="button"
              className="settings-trigger"
              onClick={() => void openDataFolder()}
              title={system.dataDir}
            >
              <span aria-hidden="true">📁</span>
              <span>데이터 폴더 열기</span>
            </button>
          )}
        </div>
      </aside>

      <main className="main">
        {bootError && (
          <div className="card">
            <div className="track-error">{bootError}</div>
            <p className="help-text">
              앱을 다시 실행하거나, 개발 중이라면 <code>cargo run -p kids-music-backend</code>가 실행 중인지 확인해 주세요.
            </p>
          </div>
        )}

        {!bootError && !project && (
          <div className="card">
            <div className="empty-state">
              <div className="empty-icon" aria-hidden="true">🎶</div>
              <strong>아직 프로젝트가 없어요</strong>
              <p>새 프로젝트를 만들면 한국어 한 줄 입력으로 음악·이미지·유튜브 기획부터 영상 다운로드까지 한 번에 할 수 있어요.</p>
              <Button variant="primary" loading={creating} onClick={() => void createProject()}>
                + 새 프로젝트 만들기
              </Button>
            </div>
          </div>
        )}

        {project && (
          <>
            <div className="topbar">
              <div>
                <h2>{project.name}</h2>
                <p className="topbar-sub">
                  {project.themeKo || '아직 테마를 입력하지 않았어요'}
                </p>
              </div>
              <div className="quota-bar" title="Hugging Face ZeroGPU 남은 시간">
                <span>ZeroGPU</span>
                <strong>{quota ? formatGpuSeconds(quota.total_remaining_seconds) : '확인 중'}</strong>
              </div>
              <div className="section-title-action">
                <Button variant="ghost" small onClick={() => void renameProject()}>
                  이름 바꾸기
                </Button>
                <Button variant="danger" small onClick={() => void deleteProject()}>
                  프로젝트 지우기
                </Button>
              </div>
            </div>

            <div className="stepper" role="tablist">
              {STEPS.map((item) => (
                <button
                  key={item.step}
                  type="button"
                  role="tab"
                  aria-selected={step === item.step}
                  className={step === item.step ? 'active' : ''}
                  onClick={() => setStep(item.step)}
                >
                  <span className="step-num">{item.step}</span>
                  {item.label}
                </button>
              ))}
            </div>

            {step === 1 && (
              <StepPlanner
                project={project}
                onProject={setProject}
                onToast={showToast}
                onNext={() => setStep(2)}
              />
            )}
            {step === 2 && (
              <StepMusic
                project={project}
                quota={quota}
                onRefreshQuota={refreshQuota}
                onProject={setProject}
                onToast={showToast}
                onNext={() => setStep(3)}
              />
            )}
            {step === 3 && (
              <StepImages
                project={project}
                onProject={setProject}
                onToast={showToast}
                onNext={() => setStep(4)}
              />
            )}
            {step === 4 && (
              <StepStudio
                project={project}
                onProject={setProject}
                onToast={showToast}
                onNext={() => setStep(5)}
              />
            )}
            {step === 5 && (
              <StepExport
                project={project}
                onProject={setProject}
                onToast={showToast}
                encoders={usableEncoders}
              />
            )}
          </>
        )}
      </main>

      <SettingsModal
        open={settingsOpen}
        settings={system?.settings ?? null}
        onClose={() => setSettingsOpen(false)}
        onSaved={applySavedSettings}
        onToast={showToast}
      />

      <div className="toast-host" aria-live="polite">
        {toasts.map((toast) => (
          <div className="toast" key={toast.id}>
            {toast.message}
          </div>
        ))}
      </div>
    </div>
  );
}
