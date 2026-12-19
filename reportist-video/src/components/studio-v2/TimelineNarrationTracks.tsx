import { AudioLines, Captions, Mic2, Plus } from 'lucide-react';
import type { NarrationClip, VideoOverlayOptions } from '../../types/video.ts';
import { useI18n } from '../../i18n/index.tsx';
import { resolveNarrationOffsetSec } from '../../services/speechService.ts';
import { timeToTimelineX, type TimelineLayout } from './timelineModel.ts';
import { Tooltip } from '../ui/Tooltip.tsx';

// components/studio-v2/TimelineNarrationTracks.tsx — 나레이션 자막 트랙 + 보이스 트랙.
// 자막 칩은 큐의 타임라인 구간에 절대 배치하고, 보이스 바는 합성 오디오 전체 구간을 채운다.

interface TimelineNarrationTracksProps {
  narration: NarrationClip | null;
  overlayOptions: VideoOverlayOptions;
  layout?: TimelineLayout;
  playhead: number;
  narrationInspectorOpen: boolean;
  onOpenNarration: () => void;
  onToggleNarration: () => void;
  onSeek: (time: number) => void;
}

export const TimelineNarrationTracks = ({
  narration,
  overlayOptions,
  layout,
  playhead,
  narrationInspectorOpen,
  onOpenNarration,
  onToggleNarration,
  onSeek,
}: TimelineNarrationTracksProps) => {
  const { ui } = useI18n();
  const offsetSec = resolveNarrationOffsetSec(
    overlayOptions.showIntro ?? false,
    overlayOptions.introDurationSec
  );
  const hasNarration = Boolean(narration);
  const cues = narration?.cues ?? [];

  const cueSpan = (cueStart: number, cueEnd: number) => {
    if (!layout) return { left: 0, width: 120 };
    const left = timeToTimelineX(layout, offsetSec + cueStart);
    const right = timeToTimelineX(layout, offsetSec + cueEnd);
    return { left, width: Math.max(40, right - left) };
  };

  const isCuePlaying = (cueStart: number, cueEnd: number) => {
    const start = offsetSec + cueStart;
    const end = offsetSec + cueEnd;
    return playhead >= start && playhead < end;
  };

  const voiceSpan = narration
    ? cueSpan(0, narration.duration)
    : { left: 0, width: Math.max(120, layout?.totalWidth ?? 120) };

  return (
    <>
      {/* 자막 트랙 */}
      <div className="sv2-track-row">
        <div className="sv2-track-label">
          <Captions size={13} /> {ui('자막')}
        </div>
        <div className="sv2-track-lane sv2-narr-lane" style={layout ? { width: layout.totalWidth } : undefined}>
          {hasNarration && layout ? (
            cues.map((cue) => {
              const span = cueSpan(cue.start, cue.end);
              return (
                <Tooltip key={cue.id} content={cue.text}>
                  <button
                    type="button"
                    className="sv2-narr-cue-chip"
                    data-playing={isCuePlaying(cue.start, cue.end)}
                    data-open={narrationInspectorOpen}
                    style={{ left: span.left, width: span.width }}
                    onClick={() => {
                      onSeek(offsetSec + cue.start);
                      onOpenNarration();
                    }}
                  >
                    <span className="sv2-narr-cue-text">{cue.text}</span>
                  </button>
                </Tooltip>
              );
            })
          ) : (
            <button
              type="button"
              className="sv2-narr-add-chip"
              data-open={narrationInspectorOpen}
              onClick={onToggleNarration}
              aria-expanded={narrationInspectorOpen}
            >
              <Plus size={13} /> {ui('나레이션 자막 추가')}
            </button>
          )}
        </div>
      </div>

      {/* 보이스 트랙 */}
      <div className="sv2-track-row">
        <div className="sv2-track-label">
          <Mic2 size={13} /> {ui('보이스')}
        </div>
        <div className="sv2-track-lane sv2-narr-lane" style={layout ? { width: layout.totalWidth } : undefined}>
          {hasNarration ? (
            <button
              type="button"
              className="sv2-narr-voice-bar"
              data-open={narrationInspectorOpen}
              style={{ left: voiceSpan.left, width: voiceSpan.width }}
              onClick={onToggleNarration}
              aria-expanded={narrationInspectorOpen}
            >
              <AudioLines size={13} />
              <span className="sv2-narr-voice-name">
                {narration?.voice ? `${narration.voice} · ` : ''}
                {ui('{count}초', { count: narration?.duration.toFixed(1) ?? '0' })}
              </span>
            </button>
          ) : (
            <button
              type="button"
              className="sv2-narr-add-chip"
              data-open={narrationInspectorOpen}
              onClick={onToggleNarration}
              aria-expanded={narrationInspectorOpen}
            >
              <Plus size={13} /> {ui('보이스 추가')}
            </button>
          )}
        </div>
      </div>
    </>
  );
};
