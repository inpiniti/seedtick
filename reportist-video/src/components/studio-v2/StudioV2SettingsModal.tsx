import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import {
  AudioLines,
  CalendarDays,
  Captions,
  CircleHelp,
  Download,
  History,
  MessageSquareText,
  RotateCcw,
  Sparkles,
  X,
} from 'lucide-react';
import { useI18n } from '../../i18n/index.tsx';
import { CURRENT_APP_VERSION } from '../../data/appVersion.ts';
import { useModalScrollLock } from '../../hooks/useModalScrollLock.ts';
import {
  formatDateByPattern,
  getStoredAutoSortByRecordedTime,
  getStoredBirthDate,
  getStoredDateFormat,
  getStoredShowAge,
  getStoredShowDate,
  getStoredShowSubtitle,
  setStoredAutoSortByRecordedTime,
  setStoredBirthDate,
  setStoredShowAge,
  setStoredShowDate,
  setStoredShowSubtitle,
  setStoredShowTitle,
  type DateFormatOption,
} from '../../services/videoMetadata.ts';
import {
  getStoredHighlightMode,
  setStoredHighlightMode,
} from '../../services/highlightModeStorage.ts';
import {
  FALLBACK_SPEECH_MODELS,
  fetchSpeechModels,
  fetchSpeechVoices,
  getStoredTtsModel,
  getStoredTtsVoice,
  setStoredTtsModel,
  setStoredTtsVoice,
  type SpeechVoiceCatalog,
} from '../../services/speechService.ts';
import type { FreeModelMeta } from '../../types/gateway.ts';
import type { HighlightMode, VideoOverlayOptions } from '../../types/video.ts';
import type { StudioModelDisplay } from './types.ts';
import { Tooltip } from '../ui/Tooltip.tsx';

// 무거운 콘텐츠는 해당 섹션을 처음 열 때만 로드한다.
const PatchNotesContent = lazy(() =>
  import('../patch/PatchNotesContent.tsx').then((m) => ({ default: m.PatchNotesContent }))
);
const FeedbackView = lazy(() =>
  import('../feedback/FeedbackView.tsx').then((m) => ({ default: m.FeedbackView }))
);

// components/studio-v2/StudioV2SettingsModal.tsx
// V2 전용 슬림 설정 모달. 편집 맥락에 속한 옵션은 제자리(인스펙터/음악 트랙)에 두고,
// 전역·표시·도구·안내(가이드·패치노트·피드백) 항목만 여기에 모은다.
// 좌측 섹션 메뉴를 고르면 우측 영역에 해당 설정만 보여준다.

type SettingsSection = 'ai' | 'subtitle' | 'voice' | 'display' | 'tools' | 'guide' | 'patch' | 'feedback';

interface StudioV2SettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  /** 날짜 형식 모달처럼 위에 겹친 하위 모달이 있으면 ESC 처리를 넘긴다. */
  isSubModalOpen?: boolean;
  /** 저장값을 바꾼 뒤 미리보기 캔버스를 다시 그리도록 상위에 알린다. */
  onChange?: () => void;
  dateFormat: DateFormatOption;
  onOpenDateFormat: () => void;
  onDownloadSubtitles: () => void;
  canDownloadSubtitles: boolean;
  /** 온보딩 가이드를 처음부터 다시 보여준다. */
  onReplayGuide?: () => void;
  onResetProject: () => void;
  /** 현재 프로젝트의 좌상단 제목 표시 상태 (미리보기 인라인 편집과 동기화) */
  showTitle: boolean;
  onOverlayChange?: (patch: Partial<VideoOverlayOptions>) => void;
  onHighlightModeChange?: (mode: HighlightMode) => void;
  /** 상단 바에서 이관한 AI 모델 선택 진입점. */
  modelDisplay: StudioModelDisplay;
  isLoadingModels: boolean;
  onOpenModelModal: () => void;
}

export const StudioV2SettingsModal = ({
  isOpen,
  onClose,
  isSubModalOpen = false,
  onChange,
  dateFormat,
  onOpenDateFormat,
  onDownloadSubtitles,
  canDownloadSubtitles,
  onReplayGuide,
  onResetProject,
  showTitle: showTitleProp,
  onOverlayChange,
  onHighlightModeChange,
  modelDisplay,
  isLoadingModels,
  onOpenModelModal,
}: StudioV2SettingsModalProps) => {
  const { ui, t } = useI18n();
  const overlayRef = useRef<HTMLDivElement>(null);

  useModalScrollLock(isOpen, {
    overlayRef,
    scrollableSelector: '.sv2-settings-content, [data-modal-scrollable="true"]',
  });

  const [activeSection, setActiveSection] = useState<SettingsSection>('ai');
  const [highlightMode, setHighlightMode] = useState<HighlightMode>(getStoredHighlightMode);
  const [ttsModel, setTtsModel] = useState<string>(getStoredTtsModel);
  const [ttsVoice, setTtsVoice] = useState<string>(getStoredTtsVoice);
  const [speechModels, setSpeechModels] = useState<FreeModelMeta[]>(FALLBACK_SPEECH_MODELS);
  const [voiceCatalog, setVoiceCatalog] = useState<SpeechVoiceCatalog | null>(null);
  const [isLoadingVoices, setIsLoadingVoices] = useState(false);
  const [autoSort, setAutoSort] = useState<boolean>(getStoredAutoSortByRecordedTime);
  const [showDate, setShowDate] = useState<boolean>(getStoredShowDate);
  const [showSubtitle, setShowSubtitle] = useState<boolean>(getStoredShowSubtitle);
  const [showTitle, setShowTitle] = useState<boolean>(showTitleProp);
  // 모달을 여는 순간의 프로젝트 상태를 읽되, 열려 있는 동안 prop이 바뀌어도 다른 설정을 초기화하지 않도록 ref로 보관한다.
  const showTitlePropRef = useRef(showTitleProp);
  showTitlePropRef.current = showTitleProp;
  const [showAge, setShowAge] = useState<boolean>(getStoredShowAge);
  const [birthDate, setBirthDate] = useState<string>(getStoredBirthDate);

  // 모달을 열 때마다 다른 탭/레거시 화면에서 바뀐 저장값을 다시 읽어 온다.
  useEffect(() => {
    if (!isOpen) return;
    setActiveSection('ai');
    setHighlightMode(getStoredHighlightMode());
    setTtsModel(getStoredTtsModel());
    setTtsVoice(getStoredTtsVoice());
    setAutoSort(getStoredAutoSortByRecordedTime());
    setShowDate(getStoredShowDate());
    setShowSubtitle(getStoredShowSubtitle());
    setShowTitle(showTitlePropRef.current);
    setShowAge(getStoredShowAge());
    setBirthDate(getStoredBirthDate());
  }, [isOpen]);

  // 음성 합성 모델 목록 로드 (모달을 열 때마다 최신 목록으로 갱신)
  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;
    void fetchSpeechModels().then((models) => {
      if (!cancelled) setSpeechModels(models);
    });
    return () => {
      cancelled = true;
    };
  }, [isOpen]);

  // 선택한 모델이 쓸 수 있는 음성 목록 로드
  useEffect(() => {
    if (!isOpen) return;
    const controller = new AbortController();
    setIsLoadingVoices(true);
    void fetchSpeechVoices(ttsModel, undefined, controller.signal)
      .then((catalog) => {
        setVoiceCatalog(catalog);
        // enum 모델인데 저장된 음성이 목록에 없으면 첫 음성으로 맞춘다.
        if (catalog && catalog.voiceType === 'enum' && catalog.voices.length > 0) {
          setTtsVoice((prev) => {
            if (prev && catalog.voices.includes(prev)) return prev;
            setStoredTtsVoice(catalog.voices[0]);
            return catalog.voices[0];
          });
        }
      })
      .finally(() => setIsLoadingVoices(false));
    return () => controller.abort();
  }, [isOpen, ttsModel]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !isSubModalOpen) onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose, isSubModalOpen]);

  if (!isOpen) return null;

  const highlightOptions: Array<{ id: HighlightMode; label: string }> = [
    { id: 'story', label: ui('감성 하이라이트') },
    { id: 'quick-cut', label: ui('1초 컷 편집') },
  ];

  const chooseHighlight = (mode: HighlightMode) => {
    setStoredHighlightMode(mode);
    setHighlightMode(mode);
    onHighlightModeChange?.(mode);
  };

  const chooseTtsModel = (model: string) => {
    setStoredTtsModel(model);
    setTtsModel(model);
  };

  const chooseTtsVoice = (voice: string) => {
    setStoredTtsVoice(voice);
    setTtsVoice(voice);
  };

  const toggleDate = () => {
    const next = !showDate;
    setShowDate(next);
    setStoredShowDate(next);
    onOverlayChange?.({ showDate: next });
    onChange?.();
  };

  const toggleSubtitle = () => {
    const next = !showSubtitle;
    setShowSubtitle(next);
    setStoredShowSubtitle(next);
    onOverlayChange?.({ showSubtitle: next });
    onChange?.();
  };

  const toggleTitle = () => {
    const next = !showTitle;
    setShowTitle(next);
    setStoredShowTitle(next);
    onOverlayChange?.({ showTitle: next });
    onChange?.();
  };

  const toggleAge = () => {
    const next = !showAge;
    setShowAge(next);
    setStoredShowAge(next);
    onChange?.();
  };

  const navSections = [
    { id: 'ai' as const, label: ui('AI 분석'), icon: Sparkles },
    { id: 'subtitle' as const, label: ui('자막'), icon: Captions },
    { id: 'voice' as const, label: ui('음성 (TTS)'), icon: AudioLines },
    { id: 'display' as const, label: ui('화면 표시'), icon: CalendarDays },
    { id: 'tools' as const, label: ui('작업 & 도구'), icon: Download },
    { id: 'guide' as const, label: ui('사용 가이드 다시 보기'), icon: CircleHelp },
    { id: 'patch' as const, label: t('patchNotes.title'), icon: History },
    { id: 'feedback' as const, label: t('feedback.navTab'), icon: MessageSquareText },
  ];

  return (
    <div
      ref={overlayRef}
      className="sv2-settings-backdrop"
      onClick={onClose}
      onDragOver={(e) => {
        e.preventDefault();
        e.stopPropagation();
      }}
      onDrop={(e) => {
        e.preventDefault();
        e.stopPropagation();
      }}
    >
      <div
        className="sv2-settings-card"
        role="dialog"
        aria-modal="true"
        aria-labelledby="sv2-settings-title"
        onClick={(event) => event.stopPropagation()}
        onPointerDown={(event) => event.stopPropagation()}
        onTouchStart={(event) => event.stopPropagation()}
      >
        <header className="sv2-settings-head">
          <div>
            <h2 id="sv2-settings-title">{t('settingsModal.title')}</h2>
            <p>{t('settingsModal.subtitle')}</p>
          </div>
          <button
            type="button"
            className="sv2-settings-close"
            onClick={onClose}
            aria-label={t('common.close')}
          >
            <X size={18} />
          </button>
        </header>

        <div className="sv2-settings-body">
          {/* 좌측: 섹션 탐색 */}
          <nav className="sv2-settings-nav" aria-label={t('settingsModal.navAriaLabel')}>
            {navSections.map((section) => {
              const Icon = section.icon;
              return (
                <button
                  key={section.id}
                  type="button"
                  className="sv2-settings-nav-item"
                  data-active={activeSection === section.id}
                  aria-current={activeSection === section.id ? 'page' : undefined}
                  onClick={() => setActiveSection(section.id)}
                >
                  <Icon size={15} />
                  <span>{section.label}</span>
                </button>
              );
            })}
          </nav>

          {/* 우측: 선택한 섹션의 설정 값 */}
          <div className="sv2-settings-content" data-modal-scrollable="true">
          <section className="sv2-settings-section" hidden={activeSection !== 'ai'}>
            <h3>
              <Sparkles size={14} /> {ui('AI 분석')}
            </h3>

            {/* 상단 바에서 옮긴 AI 모델 선택 진입점 */}
            <div className="sv2-settings-row">
              <div className="sv2-settings-row-text">
                <strong>{ui('AI 모델')}</strong>
                <Tooltip content={modelDisplay.tooltip}>
                  <span>
                    {isLoadingModels
                      ? ui('불러오는 중…')
                      : `${modelDisplay.label}${modelDisplay.speedText ? ` · ${modelDisplay.speedText}` : ''}`}
                  </span>
                </Tooltip>
              </div>
              <button
                type="button"
                className="sv2-settings-link"
                onClick={onOpenModelModal}
                disabled={isLoadingModels}
                aria-label={ui('AI 모델 선택')}
              >
                {modelDisplay.isByok ? t('common.settings') : t('common.edit')} ›
              </button>
            </div>

            <div className="sv2-settings-row">
              <div className="sv2-settings-row-text">
                <strong>{ui('하이라이트 방식')}</strong>
              </div>
              <div className="sv2-settings-chips">
                {highlightOptions.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    className="sv2-settings-chip"
                    data-active={highlightMode === opt.id}
                    aria-pressed={highlightMode === opt.id}
                    onClick={() => chooseHighlight(opt.id)}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="sv2-settings-row">
              <div className="sv2-settings-row-text">
                <strong>{t('settingsModal.autoSortByRecordedDate')}</strong>
                <span>{t('settingsModal.autoSortByRecordedDateDesc')}</span>
              </div>
              <button
                type="button"
                className="sv2-switch"
                data-on={autoSort}
                aria-label={t('settingsModal.autoSortByRecordedDate')}
                onClick={() => {
                  const next = !autoSort;
                  setAutoSort(next);
                  setStoredAutoSortByRecordedTime(next);
                  onChange?.();
                }}
              />
            </div>
          </section>

          <section className="sv2-settings-section" hidden={activeSection !== 'subtitle'}>
            <h3>
              <Captions size={14} /> {ui('자막')}
            </h3>

            <div className="sv2-settings-row">
              <div className="sv2-settings-row-text">
                <strong>{t('settingsModal.subtitleOption')}</strong>
                <span>{t('settingsModal.subtitleOptionDesc')}</span>
              </div>
              <button
                type="button"
                className="sv2-switch"
                data-on={showSubtitle}
                aria-label={t('settingsModal.subtitleOption')}
                onClick={toggleSubtitle}
              />
            </div>

            <p className="sv2-settings-hint">
              {ui('화면 자막은 더 이상 AI가 자동으로 만들지 않아요. 나레이션 글을 합성하면 그 글에 맞춰 자막이 함께 들어가요.')}
            </p>
          </section>

          <section className="sv2-settings-section" hidden={activeSection !== 'voice'}>
            <h3>
              <AudioLines size={14} /> {ui('음성 (TTS)')}
            </h3>

            <div className="sv2-settings-row">
              <div className="sv2-settings-row-text">
                <strong>{ui('음성 합성 모델')}</strong>
                <span>{ui('나레이션 글을 소리로 바꿀 모델을 골라요.')}</span>
              </div>
              <select
                className="sv2-select"
                value={ttsModel}
                onChange={(e) => chooseTtsModel(e.target.value)}
                aria-label={ui('음성 합성 모델')}
              >
                {!speechModels.some((m) => m.id === ttsModel) && (
                  <option value={ttsModel}>{ttsModel}</option>
                )}
                {speechModels.map((model) => (
                  <option key={model.id} value={model.id}>
                    {model.name || model.id}
                    {model.providerName ? ` · ${model.providerName}` : ''}
                  </option>
                ))}
              </select>
            </div>

            <div className="sv2-settings-row">
              <div className="sv2-settings-row-text">
                <strong>{ui('음성')}</strong>
                <span>
                  {isLoadingVoices
                    ? ui('음성 목록을 불러오는 중…')
                    : voiceCatalog && voiceCatalog.voices.length > 0
                      ? ui('이 모델이 지원하는 음성 중에서 골라요.')
                      : ui('직접 입력해요. 비워두면 모델 기본 음성을 써요.')}
                </span>
              </div>
              {voiceCatalog && voiceCatalog.voiceType === 'enum' && voiceCatalog.voices.length > 0 ? (
                <select
                  className="sv2-select"
                  value={ttsVoice}
                  onChange={(e) => chooseTtsVoice(e.target.value)}
                  aria-label={ui('음성')}
                >
                  {voiceCatalog.voices.map((voice) => (
                    <option key={voice} value={voice}>
                      {voice}
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  type="text"
                  className="sv2-input"
                  style={{ maxWidth: 240 }}
                  value={ttsVoice}
                  placeholder={ui('모델 기본 음성')}
                  onChange={(e) => chooseTtsVoice(e.target.value)}
                  aria-label={ui('음성')}
                />
              )}
            </div>

            <p className="sv2-settings-hint">{ui('모델과 음성 선택은 브라우저에 저장돼요.')}</p>
          </section>

          <section className="sv2-settings-section" hidden={activeSection !== 'display'}>
            <h3>
              <CalendarDays size={14} /> {ui('화면 표시')}
            </h3>

            <div className="sv2-settings-row">
              <div className="sv2-settings-row-text">
                <strong>{t('settingsModal.showTitleOption')}</strong>
                <span>{t('settingsModal.showTitleOptionDesc')}</span>
              </div>
              <button
                type="button"
                className="sv2-switch"
                data-on={showTitle}
                aria-label={t('settingsModal.showTitleOption')}
                onClick={toggleTitle}
              />
            </div>

            <div className="sv2-settings-row">
              <div className="sv2-settings-row-text">
                <strong>{t('settingsModal.showDateOption')}</strong>
                <span>{t('settingsModal.showDateOptionDesc')}</span>
              </div>
              <button
                type="button"
                className="sv2-switch"
                data-on={showDate}
                aria-label={t('settingsModal.showDateOption')}
                onClick={toggleDate}
              />
            </div>

            <div className="sv2-settings-row">
              <div className="sv2-settings-row-text">
                <strong>{t('settingsModal.dateFormat')}</strong>
                <span>{t('settingsModal.dateFormatDesc')}</span>
              </div>
              <button type="button" className="sv2-settings-link" onClick={onOpenDateFormat}>
                {formatDateByPattern(new Date(), dateFormat)} ›
              </button>
            </div>

            <div className="sv2-settings-row">
              <div className="sv2-settings-row-text">
                <strong>{t('settingsModal.ageOption')}</strong>
                <span>{t('settingsModal.ageOptionDesc')}</span>
              </div>
              <button
                type="button"
                className="sv2-switch"
                data-on={showAge}
                aria-label={t('settingsModal.ageOption')}
                onClick={toggleAge}
              />
            </div>

            {showAge && (
              <div className="sv2-settings-row">
                <div className="sv2-settings-row-text">
                  <strong>{t('settingsModal.birthDateLabel')}</strong>
                  <span>{t('settingsModal.birthDatePrompt')}</span>
                </div>
                <input
                  type="date"
                  className="sv2-input sv2-settings-date-input"
                  value={birthDate}
                  onChange={(e) => {
                    const next = e.target.value;
                    setBirthDate(next);
                    setStoredBirthDate(next);
                    onChange?.();
                  }}
                />
              </div>
            )}
          </section>

          <section className="sv2-settings-section" hidden={activeSection !== 'tools'}>
            <h3>
              <Download size={14} /> {ui('작업 & 도구')}
            </h3>

            <div className="sv2-settings-row">
              <div className="sv2-settings-row-text">
                <strong>{t('settingsModal.downloadSubtitles')}</strong>
                <span>{t('settingsModal.downloadSubtitlesDesc')}</span>
              </div>
              <button
                type="button"
                className="sv2-btn sv2-btn-sm"
                onClick={onDownloadSubtitles}
                disabled={!canDownloadSubtitles}
              >
                <Download size={13} /> {t('settingsModal.downloadSubtitles')}
              </button>
            </div>

            <div className="sv2-settings-row">
              <div className="sv2-settings-row-text">
                <strong>{t('projects.newProjectBtn')}</strong>
                <span>{t('settingsModal.resetDesc')}</span>
              </div>
              <button
                type="button"
                className="sv2-btn sv2-btn-sm sv2-btn-ghost sv2-settings-danger"
                onClick={onResetProject}
              >
                <RotateCcw size={13} /> {t('projects.newProjectBtn')}
              </button>
            </div>
          </section>

          {onReplayGuide && (
            <section className="sv2-settings-section" hidden={activeSection !== 'guide'}>
              <h3>
                <CircleHelp size={14} /> {ui('사용 가이드 다시 보기')}
              </h3>

              <div className="sv2-settings-row">
                <div className="sv2-settings-row-text">
                  <strong>{ui('가이드를 처음부터 다시 살펴봐요.')}</strong>
                </div>
                <button type="button" className="sv2-btn sv2-btn-sm" onClick={onReplayGuide}>
                  <Sparkles size={13} /> {ui('가이드 다시 시작하기')}
                </button>
              </div>
            </section>
          )}

          <section
            className="sv2-settings-section sv2-settings-section--embedded"
            hidden={activeSection !== 'patch'}
          >
            <h3>
              <History size={14} /> {t('patchNotes.title')}
            </h3>
            <Suspense fallback={<p className="sv2-settings-hint">{ui('불러오는 중…')}</p>}>
              {activeSection === 'patch' && <PatchNotesContent />}
            </Suspense>
          </section>

          <section
            className="sv2-settings-section sv2-settings-section--embedded"
            hidden={activeSection !== 'feedback'}
          >
            <h3>
              <MessageSquareText size={14} /> {t('feedback.headerTitle')}
            </h3>
            <Suspense fallback={<p className="sv2-settings-hint">{ui('불러오는 중…')}</p>}>
              {activeSection === 'feedback' && <FeedbackView isEmbedded />}
            </Suspense>
          </section>

          {activeSection !== 'patch' && activeSection !== 'feedback' && (
            <p className="sv2-settings-hint">{ui('설정 변경은 미리보기에 바로 반영돼요')}</p>
          )}
          </div>
        </div>

        <footer className="sv2-settings-foot">
          <span className="sv2-settings-version">v{CURRENT_APP_VERSION}</span>
          <button type="button" className="sv2-btn sv2-btn-primary" onClick={onClose}>
            {t('common.close')}
          </button>
        </footer>
      </div>
    </div>
  );
};

export default StudioV2SettingsModal;
