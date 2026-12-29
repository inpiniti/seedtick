// 3단계 — Gemini로 이미지 5~10장을 만들고 드래그앤드롭 / Ctrl+V 붙여넣기로 채운다.
// 추천 프롬프트 복사 + Gemini 바로 이동 버튼, 장면별 프롬프트 복사, 대표(썸네일) 이미지 선택, Phase 5 루프 클립.

import { useEffect, useRef, useState } from 'react';
import { LOOP_CLIP_DEFAULT_PROMPT, LOOP_CLIP_SECONDS, GEMINI_WEB_URL, SCENE_COUNT_DEFAULT } from '../../shared/presets.ts';
import type { ImageAsset, Project } from '../../shared/types.ts';
import { api, ApiError, fileUrl } from '../api.ts';
import { Button, Card, EmptyState, Field, SectionTitle, StatusPill } from './ui.tsx';
import { CopyButton } from './CopyButton.tsx';

interface Props {
  project: Project;
  onProject: (project: Project) => void;
  onToast: (message: string) => void;
  onNext: () => void;
}

const CLIPBOARD_IMAGE_EXTENSIONS: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/bmp': 'bmp',
};

function extensionForImageType(type: string): string {
  return CLIPBOARD_IMAGE_EXTENSIONS[type.toLowerCase()] ?? 'png';
}

// DataTransfer.files와 items를 모두 확인해 드롭된 이미지 파일을 빠짐없이 모은다.
function filesFromDataTransfer(dataTransfer: DataTransfer | null): File[] {
  if (!dataTransfer) return [];
  const candidates: File[] = Array.from(dataTransfer.files ?? []);
  if (dataTransfer.items) {
    for (const item of Array.from(dataTransfer.items)) {
      if (item.kind !== 'file') continue;
      const file = item.getAsFile();
      if (file) candidates.push(file);
    }
  }
  const seen = new Set<string>();
  return candidates.filter((file) => {
    const key = `${file.name}:${file.size}:${file.lastModified}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export function StepImages({ project, onProject, onToast, onNext }: Props) {
  const [uploading, setUploading] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [clipboardReading, setClipboardReading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const dragDepthRef = useRef(0);
  const clipboardSeqRef = useRef(0);

  const plan = project.plan;
  const images = project.images;
  const scenes = plan?.images.scenes ?? [];

  const uploadFiles = async (files: File[]) => {
    const imageFiles = files.filter((file) => file.type.startsWith('image/') || /\.(png|jpe?g|webp|gif|bmp)$/i.test(file.name));
    if (imageFiles.length === 0) {
      onToast('이미지 파일을 올려 주세요 (PNG, JPEG, WebP)');
      return;
    }
    setUploading(true);
    setError(null);
    try {
      const result = await api.uploadImages(project.id, imageFiles);
      onProject(result.project);
      if (result.skipped.length > 0) {
        onToast(`${result.images.length}장을 추가했고 ${result.skipped.length}장은 건너뛰었어요: ${result.skipped[0].reason ?? ''}`);
      } else {
        onToast(`이미지 ${result.images.length}장을 추가했어요`);
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '이미지를 올리지 못했어요.');
    } finally {
      setUploading(false);
    }
  };

  // Ctrl+V 붙여넣기로 이미지 추가
  useEffect(() => {
    const onPaste = (event: ClipboardEvent) => {
      const items = event.clipboardData?.items;
      if (!items) return;
      const files: File[] = [];
      for (const item of Array.from(items)) {
        if (item.kind === 'file' && item.type.startsWith('image/')) {
          const file = item.getAsFile();
          if (file) files.push(file);
        }
      }
      if (files.length > 0) {
        event.preventDefault();
        void uploadFiles(files);
      }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project.id]);

  // 드롭존 밖에 파일을 떨어뜨렸을 때 WebView가 파일 경로로 이동하지 않도록 막는다.
  useEffect(() => {
    const preventFileNavigation = (event: DragEvent) => {
      if (event.dataTransfer?.types.includes('Files')) event.preventDefault();
    };
    window.addEventListener('dragover', preventFileNavigation);
    window.addEventListener('drop', preventFileNavigation);
    return () => {
      window.removeEventListener('dragover', preventFileNavigation);
      window.removeEventListener('drop', preventFileNavigation);
    };
  }, []);

  // Ctrl+V가 막히는 환경에서도 클립보드 이미지를 붙여넣을 수 있는 버튼 폴백
  const pasteFromClipboard = async () => {
    if (!navigator.clipboard || typeof navigator.clipboard.read !== 'function') {
      onToast('이 환경에서는 클립보드 읽기를 지원하지 않아요. Ctrl+V로 붙여넣어 주세요.');
      return;
    }
    setClipboardReading(true);
    try {
      const items = await navigator.clipboard.read();
      const files: File[] = [];
      for (const item of items) {
        const imageType = item.types.find((type) => type.startsWith('image/'));
        if (!imageType) continue;
        const blob = await item.getType(imageType);
        clipboardSeqRef.current += 1;
        const extension = extensionForImageType(imageType);
        files.push(new File([blob], `clipboard-${clipboardSeqRef.current}.${extension}`, { type: imageType }));
      }
      if (files.length === 0) {
        onToast('클립보드에 이미지가 없어요. 이미지를 복사한 뒤 다시 눌러 주세요.');
        return;
      }
      await uploadFiles(files);
    } catch (err) {
      if (err instanceof DOMException && err.name === 'NotAllowedError') {
        onToast('클립보드 읽기가 허용되지 않았어요. Ctrl+V로 붙여넣거나 이미지 파일을 선택해 주세요.');
      } else {
        onToast('클립보드에서 이미지를 읽지 못했어요. Ctrl+V로 붙여넣어 주세요.');
      }
    } finally {
      setClipboardReading(false);
    }
  };

  const geminiGuidePrompt = plan?.images.geminiGuidePrompt ?? '';
  const openGeminiWithPrompt = async () => {
    if (geminiGuidePrompt) {
      try {
        await navigator.clipboard.writeText(geminiGuidePrompt);
      } catch {
        // 클립보드 실패해도 탭은 연다
      }
    }
    window.open(GEMINI_WEB_URL, '_blank', 'noopener,noreferrer');
    onToast(geminiGuidePrompt ? '첫 장면 프롬프트를 복사했어요. Gemini 입력창에 Ctrl+V로 붙여넣어 주세요' : 'Gemini를 열었어요');
  };

  const refresh = async () => onProject(await api.getProject(project.id));

  return (
    <>
      <Card>
        <SectionTitle
          step={3}
          title="Gemini로 이미지 5~10장을 준비해요"
          description="추천 프롬프트를 복사해 Gemini에서 만든 뒤, 여기에 끌어다 놓거나 Ctrl+V로 붙여넣으면 돼요."
          action={
            <Button variant="primary" onClick={() => void openGeminiWithPrompt()}>
              프롬프트 복사하고 Gemini 열기
            </Button>
          }
        />

        {plan ? (
          <div className="gemini-card">
            <strong>Gemini에서 이렇게 만들면 돼요</strong>
            <ol>
              <li>
                <strong>프롬프트 복사하고 Gemini 열기</strong> 버튼을 누르면 첫 장면+화풍 프롬프트가 복사돼요.
              </li>
              <li>Gemini 입력창에 Ctrl+V로 붙여넣고 16:9 이미지를 만들어요.</li>
              <li>같은 대화방에서 아래 장면 프롬프트를 하나씩 붙여넣으면 그림체가 유지돼요.</li>
              <li>만든 이미지를 드래그하거나 복사해서 이 화면에서 Ctrl+V로 붙여넣어요.</li>
            </ol>
            <div className="plan-item">
              <strong>통합 가이드 프롬프트</strong>
              <p className="mono">{geminiGuidePrompt}</p>
              <CopyButton text={geminiGuidePrompt} label="가이드 프롬프트 복사" small />
            </div>
            <div className="scene-prompt-list">
              {scenes.map((scene, index) => (
                <div className="scene-prompt" key={index}>
                  <div className="scene-prompt-head">
                    <span>
                      {index + 1}. {scene.labelKo}
                      {scene.isThumbnailCandidate ? ' ★' : ''}
                    </span>
                    <CopyButton text={scene.promptEn} label="복사" small />
                  </div>
                  <span className="mono">{scene.promptEn}</span>
                </div>
              ))}
            </div>
          </div>
        ) : (
          <EmptyState
            icon="✨"
            title="아직 추천 이미지 프롬프트가 없어요"
            description="1단계에서 테마를 입력해 기획을 만들면 16:9 키즈 벡터 이미지 프롬프트가 여기에 나타나요. 이미지는 바로 올려도 돼요."
          />
        )}
      </Card>

      <Card>
        <SectionTitle
          title={`준비된 이미지 ${images.length}장`}
          description={`추천 ${scenes.length || SCENE_COUNT_DEFAULT}장 · ★를 누르면 썸네일 대표 이미지가 바뀌어요`}
          action={
            images.length > 0 ? (
              <Button variant="primary" onClick={onNext}>
                4단계 스튜디오로 넘어가기
              </Button>
            ) : undefined
          }
        />

        <div className="dropzone-toolbar">
          <Button variant="secondary" loading={clipboardReading} disabled={uploading} onClick={() => void pasteFromClipboard()}>
            클립보드에서 붙여넣기
          </Button>
          <small>Gemini에서 이미지를 복사한 뒤 버튼을 누르거나 Ctrl+V로 붙여넣어도 돼요</small>
        </div>
        <div
          className={`dropzone${dragging ? ' dragging' : ''}`}
          onDragEnter={(event) => {
            event.preventDefault();
            event.stopPropagation();
            dragDepthRef.current += 1;
            setDragging(true);
          }}
          onDragOver={(event) => {
            event.preventDefault();
            event.stopPropagation();
            if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
            setDragging(true);
          }}
          onDragLeave={(event) => {
            event.preventDefault();
            event.stopPropagation();
            dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
            if (dragDepthRef.current === 0) setDragging(false);
          }}
          onDrop={(event) => {
            event.preventDefault();
            event.stopPropagation();
            dragDepthRef.current = 0;
            setDragging(false);
            void uploadFiles(filesFromDataTransfer(event.dataTransfer));
          }}
          onClick={() => fileInputRef.current?.click()}
          role="button"
          tabIndex={0}
          onKeyDown={(event) => {
            if (event.key === 'Enter' || event.key === ' ') fileInputRef.current?.click();
          }}
        >
          {uploading ? '이미지를 올리고 있어요…' : '이미지를 여기에 끌어다 놓거나 클릭해서 선택해 주세요 · Ctrl+V 붙여넣기도 돼요'}
          <input
            ref={fileInputRef}
            type="file"
            accept="image/png,image/jpeg,image/webp,image/gif,image/bmp"
            multiple
            hidden
            onChange={(event) => {
              const files = Array.from(event.target.files ?? []);
              event.target.value = '';
              void uploadFiles(files);
            }}
          />
        </div>
        {error && <div className="track-error">{error}</div>}

        {images.length === 0 ? (
          <EmptyState
            icon="🖼️"
            title="아직 이미지가 없어요"
            description="Gemini에서 만든 이미지를 끌어다 놓으면 여기에 16:9 카드로 쌓여요."
          />
        ) : (
          <div className="image-grid">
            {images.map((image, index) => (
              <ImageCard
                key={image.id}
                project={project}
                image={image}
                index={index}
                total={images.length}
                onProject={onProject}
                onToast={onToast}
                onRefresh={refresh}
              />
            ))}
          </div>
        )}
      </Card>
    </>
  );
}

function ImageCard({
  project,
  image,
  index,
  total,
  onProject,
  onToast,
  onRefresh,
}: {
  project: Project;
  image: ImageAsset;
  index: number;
  total: number;
  onProject: (project: Project) => void;
  onToast: (message: string) => void;
  onRefresh: () => Promise<void>;
}) {
  const [clipPrompt, setClipPrompt] = useState(image.clip?.promptEn || LOOP_CLIP_DEFAULT_PROMPT);
  const [showClip, setShowClip] = useState(false);
  const clip = image.clip;
  const clipRunning = clip?.status === 'generating';

  const move = async (direction: number) => {
    const next = index + direction;
    if (next < 0 || next >= total) return;
    const order = project.images.map((item) => item.id);
    [order[index], order[next]] = [order[next], order[index]];
    try {
      await api.reorderImages(project.id, order);
      await onRefresh();
    } catch {
      onToast('순서를 바꾸지 못했어요.');
    }
  };

  const setThumbnail = async () => {
    try {
      await api.updateImage(project.id, image.id, { isThumbnail: true });
      await onRefresh();
    } catch {
      onToast('대표 이미지를 바꾸지 못했어요.');
    }
  };

  const remove = async () => {
    if (!window.confirm(`‘${image.labelKo}’ 이미지를 뺄까요?`)) return;
    try {
      await api.deleteImage(project.id, image.id);
      onProject(await api.getProject(project.id));
    } catch (err) {
      onToast(err instanceof ApiError ? err.message : '이미지를 빼지 못했어요.');
    }
  };

  const startClip = async () => {
    try {
      await api.startLoopClip(project.id, image.id, { promptEn: clipPrompt, seconds: LOOP_CLIP_SECONDS });
      await onRefresh();
      onToast('루프 영상을 만들기 시작했어요 (1~2분 정도 걸려요)');
    } catch (err) {
      onToast(err instanceof ApiError ? err.message : '루프 영상 생성을 시작하지 못했어요.');
    }
  };

  return (
    <div className={`image-card${image.isThumbnail ? ' thumb-selected' : ''}`}>
      <div className="image-thumb">
        {clip?.status === 'done' && clip.fileName ? (
          <video src={fileUrl(project.id, 'clips', clip.fileName)} muted loop autoPlay playsInline />
        ) : (
          <img src={fileUrl(project.id, 'images', image.fileName)} alt={image.labelKo} loading="lazy" />
        )}
        {image.isThumbnail && <span className="image-badge">★ 대표</span>}
        {clip?.status === 'done' && <span className="image-badge" style={{ left: 'auto', right: 8 }}>루프 영상</span>}
      </div>
      <div className="image-info">
        <strong>{image.labelKo}</strong>
        <small>
          {image.width}×{image.height} · {image.originalName ?? image.fileName}
        </small>
        <div className="image-actions">
          <Button variant="ghost" small disabled={index === 0} onClick={() => void move(-1)} aria-label="이전">
            ←
          </Button>
          <Button variant="ghost" small disabled={index === total - 1} onClick={() => void move(1)} aria-label="다음">
            →
          </Button>
          <Button variant={image.isThumbnail ? 'primary' : 'secondary'} small onClick={() => void setThumbnail()}>
            ★ 대표
          </Button>
          <Button variant="ghost" small onClick={() => setShowClip((value) => !value)}>
            루프 영상
          </Button>
          <Button variant="danger" small onClick={() => void remove()}>
            빼기
          </Button>
        </div>

        {clip?.status === 'error' && <span className="track-error">{clip.error}</span>}
        {showClip && (
          <div className="plan-item">
            <strong>Phase 5 · 움직이는 루프 영상 ({LOOP_CLIP_SECONDS}초 · LTX-2.3)</strong>
            {clip?.status === 'done' ? (
              <span className="track-sub">루프 영상이 준비됐어요. 영상에서 이 장면은 움직이는 클립으로 나와요.</span>
            ) : (
              <>
                <Field label="움직임 프롬프트 (영어)">
                  <textarea
                    className="textarea mono"
                    value={clipPrompt}
                    onChange={(event) => setClipPrompt(event.target.value)}
                    rows={3}
                    disabled={clipRunning}
                  />
                </Field>
                <div className="image-actions">
                  <Button variant="primary" small loading={clipRunning} onClick={() => void startClip()}>
                    {clip?.status === 'error' ? '다시 만들기' : '루프 영상 만들기'}
                  </Button>
                  {clipRunning && (
                    <Button
                      variant="ghost"
                      small
                      onClick={() => {
                        void api.cancelLoopClip(project.id, image.id).then(onRefresh);
                      }}
                    >
                      취소
                    </Button>
                  )}
                  {clipRunning && <StatusPill tone="blue">만드는 중…</StatusPill>}
                </div>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
