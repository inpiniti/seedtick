// 키즈 뮤직 스튜디오 프론트/백엔드 공용 타입

export type TrackStatus = 'idle' | 'queued' | 'generating' | 'done' | 'error';

export interface TrackPlan {
  titleKo: string;
  titleEn: string;
  promptEn: string;
}

export interface ScenePlan {
  labelKo: string;
  promptEn: string;
  isThumbnailCandidate?: boolean;
}

export interface YoutubePlan {
  overlayTitle: string;
  titleCandidates: string[];
  descriptionIntroKo: string;
  tags: string[];
  pinnedCommentKo: string;
}

export interface AlbumPlan {
  music: {
    masterStyleEn: string;
    tracks: TrackPlan[];
  };
  images: {
    masterArtStyleEn: string;
    scenes: ScenePlan[];
    geminiGuidePrompt: string;
  };
  youtube: YoutubePlan;
  source: 'llm' | 'fallback';
  model?: string;
  generatedAt: string;
}

export interface TrackState {
  id: string;
  index: number;
  titleKo: string;
  titleEn: string;
  promptEn: string;
  /** 요청할 곡 길이(초). ACE Music 허용 범위 10~240 */
  seconds: number;
  status: TrackStatus;
  error?: string;
  seed?: number;
  actualSeconds?: number;
  gpuUsedSeconds?: number;
  fileName?: string;
  /** 자동 검출 또는 사용자가 수정한 BPM */
  bpm?: number;
  bpmSource?: 'auto' | 'manual';
  /** 첫 다운비트까지의 오프셋(초) */
  firstBeatSec?: number;
  createdAt?: string;
}

export interface LoopClip {
  fileName: string;
  status: 'generating' | 'done' | 'error';
  seconds: number;
  promptEn: string;
  seed?: number;
  error?: string;
  width?: number;
  height?: number;
  createdAt: string;
}

export interface ImageAsset {
  id: string;
  fileName: string;
  originalName?: string;
  labelKo: string;
  promptEn: string;
  width: number;
  height: number;
  isThumbnail: boolean;
  createdAt: string;
  clip?: LoopClip | null;
}

export type LoopMode = 'x1' | 'repeat' | 'target';
export type TransitionKind = 'cut' | 'fade';

export interface TimelineConfig {
  loopMode: LoopMode;
  /** loopMode === 'repeat' 일 때 반복 횟수 */
  repeatCount: number;
  /** loopMode === 'target' 일 때 목표 길이(분) */
  targetMinutes: number;
  /** 이미지가 바뀌는 간격(박 수): 4 · 8 · 16 · 32 */
  beatsPerSlide: number;
  crossfadeSec: number;
  /** 영상에 사용할 곡 ID 목록(순서 포함). 비어 있으면 완료된 전체 곡 사용 */
  selectedTrackIds: string[];
  showOverlay: boolean;
  overlayTitle: string;
  transition: TransitionKind;
}

export type Resolution = '1080p' | '720p';
export type EncoderPreference = 'auto' | 'libx264' | 'h264_nvenc' | 'h264_qsv' | 'h264_amf' | 'h264_videotoolbox';

export interface OutputConfig {
  resolution: Resolution;
  fps: number;
  encoder: EncoderPreference;
  /** libx264 CRF (16~28, 낮을수록 고화질) */
  crf: number;
  /** 하드웨어 인코더 비트레이트(kbps) */
  bitrateKbps: number;
}

export type RenderStatus =
  | 'queued'
  | 'preparing'
  | 'audio'
  | 'video'
  | 'muxing'
  | 'done'
  | 'error'
  | 'cancelled';

export interface RenderJob {
  id: string;
  status: RenderStatus;
  progress: number;
  message: string;
  startedAt: string;
  finishedAt?: string;
  error?: string;
  outputFile?: string;
  workDir?: string;
  durationSec?: number;
  sizeBytes?: number;
  logs?: string[];
  thumbnailFile?: string;
  packFile?: string;
}

export interface Project {
  id: string;
  name: string;
  createdAt: string;
  updatedAt: string;
  themeKo: string;
  plan: AlbumPlan | null;
  tracks: TrackState[];
  images: ImageAsset[];
  timeline: TimelineConfig;
  output: OutputConfig;
  renders: RenderJob[];
}

export interface ProjectSummary {
  id: string;
  name: string;
  themeKo: string;
  createdAt: string;
  updatedAt: string;
  trackCount: number;
  doneTrackCount: number;
  imageCount: number;
  hasPlan: boolean;
}

export interface MusicQuotaKey {
  key_hash: string;
  key_alias: string | null;
  masked: string;
  ok: boolean;
  base_seconds: number;
  remaining_seconds: number;
  used_seconds: number;
  resets_at: string | null;
  error: string | null;
  locally_blocked: boolean;
  active_requests: number;
  selected_next: boolean;
}

export interface MusicQuota {
  fetched_at: string;
  total_base_seconds: number;
  total_remaining_seconds: number;
  total_used_seconds: number;
  total_overquota_used_seconds: number;
  key_count: number;
  queried_ok_count: number;
  available_key_count: number;
  exhausted_key_count: number;
  best_key_hash: string | null;
  keys: MusicQuotaKey[];
}

export interface PublicSettings {
  gatewayUrl: string;
  urlSource: 'settings' | 'env';
  secretConfigured: boolean;
  secretSource: 'settings' | 'env' | 'none';
  /** 마스킹된 시크릿(끝 4자리만) */
  secretMasked: string;
}

export interface SystemInfo {
  gatewayConfigured: boolean;
  gatewayUrl: string;
  dataDir: string;
  ffmpeg: {
    available: boolean;
    path: string;
    version: string | null;
    encoders: string[];
    usableHardwareEncoders?: string[];
  };
  platform: string;
  settings?: PublicSettings;
}

export interface PlanRequest {
  themeKo?: string;
  trackCount?: number;
  sceneCount?: number;
}

export interface MusicGenerateRequest {
  trackIds?: string[];
  seconds?: number;
  concurrency?: number;
  regenerate?: boolean;
}

export interface RenderRequest {
  resolution?: Resolution;
  encoder?: EncoderPreference;
  crf?: number;
  bitrateKbps?: number;
  fps?: number;
}

export interface ApiErrorBody {
  error: string;
  code?: string;
}
