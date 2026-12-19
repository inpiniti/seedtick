import { Loader2, Mic2, Sparkles, Trash2 } from 'lucide-react';
import type { NarrationClip } from '../../types/video.ts';
import { useI18n } from '../../i18n/index.tsx';
import { Tooltip } from '../ui/Tooltip.tsx';

// components/studio-v2/NarrationInspectorPanel.tsx
// 사용자가 글을 쓰고 음성 합성(TTS)을 요청하는 나레이션 인스펙터.
// 모델·음성 선택은 설정의 '음성 (TTS)' 섹션에서 고른다.

export interface NarrationInspectorProps {
  text: string;
  onTextChange: (text: string) => void;
  clip: NarrationClip | null;
  /** 현재 설정된 TTS 모델·음성 표시용 */
  modelLabel: string;
  voiceLabel: string;
  isSynthesizing: boolean;
  error: string | null;
  volume: number;
  onVolumeChange: (volume: number) => void;
  onSynthesize: () => void;
  onRemove: () => void;
}

export const NarrationInspectorPanel = ({
  text,
  onTextChange,
  clip,
  modelLabel,
  voiceLabel,
  isSynthesizing,
  error,
  volume,
  onVolumeChange,
  onSynthesize,
  onRemove,
}: NarrationInspectorProps) => {
  const { ui } = useI18n();
  const canSynthesize = text.trim().length > 0 && !isSynthesizing;

  return (
    <div className="sv2-inspector-body">
      <div className="sv2-inspector-section">
        <div className="sv2-field-label">{ui('나레이션 글')}</div>
        <textarea
          className="sv2-textarea sv2-narr-textarea"
          value={text}
          onChange={(e) => onTextChange(e.target.value)}
          placeholder={ui('영상에 실릴 글을 적어 주세요. 합성하면 음성과 자막이 함께 들어가요.')}
          rows={6}
          aria-label={ui('나레이션 글')}
        />
        <div className="sv2-narr-meta">
          <span>
            {ui('모델')} · {modelLabel}
            {voiceLabel ? ` · ${voiceLabel}` : ''}
          </span>
          <span>{ui('{count}자', { count: text.length })}</span>
        </div>
        <p className="sv2-narr-hint">{ui('모델과 음성은 설정의 음성 (TTS)에서 바꿀 수 있어요.')}</p>
      </div>

      {error && (
        <div className="sv2-narr-error" role="alert">
          {error}
        </div>
      )}

      <div className="sv2-inspector-section">
        <button
          type="button"
          className="sv2-btn sv2-btn-primary"
          disabled={!canSynthesize}
          onClick={onSynthesize}
        >
          {isSynthesizing ? <Loader2 size={15} className="sv2-spin" /> : <Sparkles size={15} />}
          {isSynthesizing ? ui('음성 합성 중…') : ui('음성 합성하기')}
        </button>

        {clip && (
          <>
            <div className="sv2-narr-preview">
              <Mic2 size={14} />
              <span>{ui('합성 완료 · {count}큐 자막', { count: clip.cues.length })}</span>
            </div>
            <audio className="sv2-narr-audio" src={clip.audioUrl} controls preload="metadata" />
            <div className="sv2-narr-volume-row">
              <span>{ui('보이스 볼륨')}</span>
              <input
                type="range"
                min={0}
                max={1.5}
                step={0.05}
                value={volume}
                onChange={(e) => onVolumeChange(Number(e.target.value))}
                aria-label={ui('보이스 볼륨')}
              />
              <span>{Math.round(volume * 100)}%</span>
            </div>
            <Tooltip content={ui('나레이션 지우기')}>
              <button type="button" className="sv2-cut-delete-btn" onClick={onRemove}>
                <Trash2 size={15} /> {ui('나레이션 지우기')}
              </button>
            </Tooltip>
          </>
        )}
      </div>
    </div>
  );
};
