// types/video.ts - 비디오 항목, 극적 구간, 처리 상태 타입 정의

export type SubtitleTone = 'vlog' | 'shorts' | 'natural' | 'minimal';

/**
 * 하이라이트 생성 방식.
 * - story: 기존 감성 하이라이트 (1.5~4.5초, 영상당 1~3컷)
 * - quick-cut: 1초 컷 편집 (0.8~1.3초 컷을 영상 길이에 비례해 여러 개)
 */
export type HighlightMode = 'story' | 'quick-cut';

/** 출력 화면 방향 - 프로젝트 생성 시 선택하며 가로는 기존 16:9 동작을 그대로 유지한다. */
export type VideoOrientation = 'landscape' | 'portrait';

/** 세로(9:16) 프로젝트의 플랫폼 프리셋 - 세이프 영역과 UI 문구가 달라진다. */
export type PortraitPlatform = 'instagram' | 'youtube' | 'tiktok';

export interface HighlightSegment {
  id: string;
  sourceVideoId: string;
  sourceVideoName: string;
  start: number; // 시작 초 (초 단위 실수)
  end: number;   // 종료 초 (초 단위 실수)
  duration: number; // 길이 (end - start)
  reason: string; // 하이라이트/극적 장면 선정 이유
  label?: string; // 챕터/자막 라벨 (커스텀 명칭)
  volume?: number; // 볼륨 배율 (0.0 ~ 1.5, 기본값 1.0)
  cropOffsetYRatio?: number; // 세로 영상 크롭 상단 편향 (0.0 ~ 1.0, 기본값 0.25)
  cropOffsetXRatio?: number; // 가로 영상 → 세로 프레임 크롭 좌우 편향 (0.0 ~ 1.0, 기본값 0.5 = 중앙)
  // 씬별 자막 및 위치 속성
  subtitleDate?: string;    // 씬 촬영 날짜 (예: '9월 10일')
  // 씬 제목/자막 문구. AI 컷 분석은 더 이상 자막을 생성하지 않으므로 신규 컷에서는 비어 있다.
  // (구 프로젝트의 수동 입력값 호환용으로만 유지하며, 화면 자막은 나레이션 큐가 우선한다.)
  subtitleTitle?: string;
  locationName?: string;    // 씬 위치 명칭 (예: '해운대 해수욕장')
  latitude?: number;        // GPS 위도
  longitude?: number;       // GPS 경도
  recordedTimestamp?: number; // 씬 실제 촬영 시각 타임스탬프 (ms, 시분초 포함)
  rotation?: number;        // 씬 영상 회전 각도 (0, 90, 180, 270도)
  skipChapterBridge?: boolean; // 이 세그먼트 앞의 챕터 브릿지 건너뛰기
  bridgeDateTemplateOverride?: BridgeDateTemplateId; // 개별 날짜 브릿지 템플릿 오버라이드
  bridgeLocationTemplateOverride?: BridgeLocationTemplateId; // 개별 장소 브릿지 템플릿 오버라이드
}

export interface BgmPreset {
  id: string;
  name: string;
  mood: string;
  tempo: string;
  description: string;
}

export type VideoProcessingStatus = 
  | 'idle' 
  | 'compressing' 
  | 'analyzing' 
  | 'analyzed' 
  | 'cutting' 
  | 'done' 
  | 'error';

export interface VideoItem {
  id: string;
  file: File;
  url: string; // Blob URL
  name: string;
  sizeBytes: number;
  duration: number; // 초 단위
  width: number;
  height: number;
  thumbnailUrl?: string;
  status: VideoProcessingStatus;
  statusMessage?: string;
  segments: HighlightSegment[];
  /** 이 영상의 segments를 마지막으로 생성한 하이라이트 방식 (없으면 'story' 호환) */
  analysisMode?: HighlightMode;
  error?: string;
  metadataDate?: string; // e.g. "2026.11.03"
  recordedTimestamp?: number; // e.g. 1793710800000 (ms)
  latitude?: number;
  longitude?: number;
  locationName?: string; // e.g. "어린이대공원"
  isMissingFile?: boolean; // 로컬 원본 비디오 파일 재연결 필요 여부
  rotation?: number; // 사용자가 지정한 원본 회전 각도 (0, 90, 180, 270도)
  compressionInfo?: {
    codec: string;
    sizeRatio: number;
  };
}

export interface ExtractedFrame {
  timestamp: number; // 초 단위 (예: 1.5)
  dataUrl: string;   // data:image/jpeg;base64,...
}

export type OverallStep = 'upload' | 'processing' | 'result';

/** 병렬 영상 분석 시 각 영상 슬롯의 상태 */
export type VideoTaskStage =
  | 'pending'
  | 'extract-waiting'
  | 'extracting'
  | 'queued'
  | 'analyzing'
  | 'done'
  | 'reused';

export interface VideoTaskProgress {
  videoId: string;
  name: string;
  thumbnailUrl?: string;
  stage: VideoTaskStage;
  /** 이 영상 지분의 진행률 (0~100) */
  progressPercent: number;
  elapsedSec?: number;
  queuePosition?: number;
  estimatedWaitSec?: number;
  /** 추론 미리보기는 포커스 영상에만 실어 깜빡임을 막는다 */
  liveText?: string;
}

export interface ProcessingProgress {
  step: OverallStep;
  currentPhase: 'extract' | 'compress' | 'analyze' | 'stitch' | 'done' | 'error';
  currentVideoIndex: number;
  totalVideos: number;
  progressPercent: number;
  // 영상 병합 단계 자체의 세부 진행률 (0~100)
  stitchProgressPercent?: number;
  statusMessage: string;
  error?: string;
  reasoningLogs?: string[];
  // 자체 인메모리 큐(Worker) 대기열 관련 상태
  isQueued?: boolean;
  queuePosition?: number;
  estimatedWaitSec?: number;
  jobId?: string;
  // AI 모델의 실시간 스트리밍 추론/응답 (콘솔에 생생하게 표시)
  liveReasoning?: string;
  liveContent?: string;
  /** 병렬 분석 중인 영상별 독립 슬롯 (UI는 이 배열만 읽어 상태를 렌더링) */
  videoTasks?: VideoTaskProgress[];
  /** 실시간 추론 2줄 박스가 고정해서 보여줄 영상 ID */
  focusedVideoId?: string;
}

export type ExportResolution = '720p' | '1080p';

export interface FinalVideoResult {
  blob: Blob;
  url: string;
  duration: number;
  width?: number; // 1280/1920 (가로) 또는 720/1080 (세로)
  height?: number; // 720/1080 (가로) 또는 1280/1920 (세로)
  resolution?: ExportResolution; // 짧은 변 기준 '720p' | '1080p'
  orientation?: VideoOrientation; // 출력 방향 (기본 'landscape')
  introDuration?: number; // 시작 인트로 실제 재생 시간 (초)
  outroDuration?: number; // 마무리 아웃트로 실제 재생 시간 (초)
  bridgeDurationMap?: Record<string, number>; // 각 세그먼트(id) 직전에 삽입된 챕터 브릿지 길이 (초)
  segments: HighlightSegment[];
  originalTotalDuration: number;
  fileSize: number;
  thumbnailUrl?: string; // 16:9 규격 완성 썸네일 이미지 URL
  cleanThumbnailUrl?: string; // 오버레이 및 문구 일체 없는 순수 고화질 배경 이미지 URL
  suggestedTitle?: string; // AI가 영상 내용을 기반으로 추천한 타이틀
  bestThumbnailTime?: number; // 썸네일에 사용된 최적의 시각(초)
  bestSourceVideoId?: string; // 썸네일에 사용된 원본 비디오 ID
  bestThumbnailReason?: string; // AI가 이 프레임을 썸네일로 추천한 이유
  bestThumbnailCropOffsetYRatio?: number;
  bestThumbnailRotation?: number;
  bestThumbnailCleanDataUrl?: string; // AI 키프레임 기반 클린 이미지 Data URL
  aiThumbnailRecommendations?: Array<{
    videoId: string;
    videoName: string;
    timestamp: number;
    reason?: string;
    cleanDataUrl?: string;
    cropOffsetYRatio?: number;
    cropOffsetXRatio?: number;
    rotation?: number;
  }>;
}

export interface VideoOverlayOptions {
  showTitle: boolean;
  titleText: string;
  showChannel: boolean;
  channelText: string;
  showSubtitle: boolean;
  showDate?: boolean; // 촬영 날짜 표시 여부 (기본 true)
  showLocation?: boolean; // 촬영 위치 표시 여부 (기본 true)
  subtitleDateText?: string;
  subtitleLocationText?: string;
  showIntro: boolean;
  showOutro: boolean;
  outroText?: string;
  introVideoFile?: File | null; // 사용자 직접 삽입 인트로 영상 파일
  outroVideoFile?: File | null; // 사용자 직접 삽입 아웃트로 영상 파일
  introTemplate?: IntroTemplateId; // HyperFrames 인트로 모션 템플릿 (기본: 'kinetic-slide')
  outroTemplate?: OutroTemplateId; // HyperFrames 아웃트로 모션 템플릿 (기본: 'modern-endcard')
  introDurationSec?: number; // 인트로 모션 재생 길이(초) (기본: 2.0초)
  outroDurationSec?: number; // 아웃트로 모션 재생 길이(초) (기본: 2.2초)
  showChapterBridge?: boolean; // 날짜·장소·원본 영상 전환 시 HyperFrames 챕터 브릿지 효과 표시 (기본 true)
  chapterBridgeDateTemplate?: BridgeDateTemplateId; // 챕터 브릿지 날짜 전환 템플릿 (1~5번, 기본: 'flip-clock')
  chapterBridgeLocationTemplate?: BridgeLocationTemplateId; // 챕터 브릿지 장소 전환 템플릿 (1~5번, 기본: 'winding-route')
  bgmFitToVideo?: boolean;     // 영상 길이에 맞춰 BGM 배속 자동 조절 여부 (기본 false)
  /** 아웃트로 끝에 PenguinCut 크레딧 표시 (무료, 기본 true — false로 끌 수 있음) */
  showCredit?: boolean;
  creditText?: string;
}

export type BridgeDateTemplateId =
  | 'flip-clock'        // 1번: 레트로 플립 시계 (Split-Flap Clock)
  | 'watch-spin'        // 2번: 럭셔리 워치 회전 (Luxury Watch Hand Spin)
  | 'calendar-page'     // 3번: 일력 달력 넘기기 (Tear-off Calendar)
  | 'minimal-editorial' // 4번: 미니멀 매거진 에디토리얼 (Editorial Date)
  | 'neon-digital';     // 5번: 네온 카운트다운 HUD (Neon Digital)

export type BridgeLocationTemplateId =
  | 'winding-route'     // 1번: 로드트립 패스파인더 (Winding Route)
  | 'globe-spin'        // 2번: 3D 와이어프레임 지구본 (Globe Arc)
  | 'boarding-pass'     // 3번: 보딩패스 티켓 & 스탬프 (Boarding Pass)
  | 'minimal-editorial' // 4번: 미니멀 에디토리얼 (Editorial Location)
  | 'gps-cyber';        // 5번: GPS 내비게이션 & 네온 HUD (GPS Cyber)

export type IntroTemplateId =
  | 'kinetic-slide'
  | 'split-flap'
  | 'cinematic-letterbox'
  | 'film-countdown';

export type OutroTemplateId =
  | 'modern-endcard'
  | 'minimal-fade'
  | 'curtain-split'
  | 'slide-panel'
  | 'typewriter-credits'
  | 'light-burst';

export interface CustomAudioTrack {
  file: File;
  url: string;
  name: string;
  duration: number;
}

/** 나레이션(TTS) 자막 큐 1개. start/end는 오디오 시작 기준 상대 초(인트로 오프셋 제외). */
export interface NarrationCue {
  id: string;
  text: string;
  start: number;
  end: number;
}

/**
 * 사용자가 입력한 글로 합성한 나레이션 1클립.
 * 오디오는 타임라인에서 인트로 뒤(오프셋)에 배치되며, cues는 그 오디오 길이에 맞춰 분배된다.
 */
export interface NarrationClip {
  /** 합성에 사용한 원문 */
  text: string;
  /** 음성 합성 모델 ID (api-gateway llm.speech 잡) */
  modelId: string;
  /** 모델이 지원하는 음성 ID (없으면 모델 기본값) */
  voice?: string;
  /** 합성된 오디오 Blob (mp3) */
  audioBlob: Blob;
  /** 미리보기 재생용 Object URL */
  audioUrl: string;
  /** 오디오 길이(초) */
  duration: number;
  /** 오디오 상대 시간 기준 자막 큐 */
  cues: NarrationCue[];
  /** 나레이션 볼륨 배율 (0~1.5, 기본 1) */
  volume: number;
}

