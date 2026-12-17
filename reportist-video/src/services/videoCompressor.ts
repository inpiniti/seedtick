import type { ExtractedFrame, HighlightMode } from '../types/video.ts';
import {
  decodeKeyframesNearTimes,
  getMp4TrackInfo,
  isWebCodecsKeyframeDecodeAvailable,
} from './mp4KeyframeDecoder.ts';

export interface VideoMetadata {
  duration: number;
  width: number;
  height: number;
  thumbnailUrl: string;
}

const IS_MOBILE_DEVICE =
  typeof navigator !== 'undefined' &&
  (/Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1));

/**
 * WebKit/Chromium의 네이티브 하드웨어 비디오 디코더 및 GPU 캔버스 백킹 메모리를 즉시 강제 반환하는 헬퍼.
 * 단순히 DOM 참조만 끊으면 iOS Safari의 CoreMedia 버퍼가 반환되지 않아 다중 영상 처리 시 OOM 크래시가 발생함.
 */
export function releaseMediaResources(
  video?: HTMLVideoElement | null,
  canvas?: HTMLCanvasElement | null
): void {
  if (video) {
    try {
      video.pause();
    } catch {}
    try {
      video.onloadedmetadata = null;
      video.onseeked = null;
      video.onerror = null;
      video.onended = null;
      video.removeAttribute('src');
      video.srcObject = null;
      video.load();
      if (video.parentNode) {
        video.parentNode.removeChild(video);
      }
    } catch {}
  }
  if (canvas) {
    try {
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.clearRect(0, 0, canvas.width, canvas.height);
      }
      canvas.width = 0;
      canvas.height = 0;
    } catch {}
  }
}

// 다중 파일(예: 16~100개) 동시 업로드 시 하드웨어 디코더 고갈을 막는 동시성 제어 큐 (최대 2개 병렬)
const MAX_CONCURRENT_METADATA_EXTRACTIONS = IS_MOBILE_DEVICE ? 1 : 2;
let activeMetadataExtractions = 0;
const metadataQueue: Array<() => void> = [];

function acquireMetadataSlot(): Promise<void> {
  if (activeMetadataExtractions < MAX_CONCURRENT_METADATA_EXTRACTIONS) {
    activeMetadataExtractions++;
    return Promise.resolve();
  }
  return new Promise<void>((resolve) => {
    metadataQueue.push(() => {
      activeMetadataExtractions++;
      resolve();
    });
  });
}

function releaseMetadataSlot(): void {
  activeMetadataExtractions = Math.max(0, activeMetadataExtractions - 1);
  const next = metadataQueue.shift();
  if (next) {
    next();
  }
}

// 분석 프레임 추출 전용 슬롯.
// WebCodecs 하드웨어 디코더는 동시에 열 수 있는 세션/출력 서피스가 제한되어 있어
// 4개 영상이 동시에 키프레임 디코딩을 시작하면 서로 자원을 빼앗아 타임아웃이 난다.
// 추출 자체는 1~2초면 끝나므로 여기서는 1~2개만 허용하고, AI 네트워크 분석은
// 상위 워커 풀(VIDEO_ANALYSIS_CONCURRENCY)에서 계속 4병렬로 진행된다.
const MAX_CONCURRENT_FRAME_EXTRACTIONS = IS_MOBILE_DEVICE ? 1 : 2;
let activeFrameExtractions = 0;
const frameExtractionQueue: Array<() => void> = [];

function acquireFrameExtractionSlot(onWaiting?: (waiting: boolean) => void): Promise<void> {
  if (activeFrameExtractions < MAX_CONCURRENT_FRAME_EXTRACTIONS) {
    activeFrameExtractions++;
    onWaiting?.(false);
    return Promise.resolve();
  }
  onWaiting?.(true);
  return new Promise<void>((resolve) => {
    frameExtractionQueue.push(() => {
      activeFrameExtractions++;
      onWaiting?.(false);
      resolve();
    });
  });
}

function releaseFrameExtractionSlot(): void {
  activeFrameExtractions = Math.max(0, activeFrameExtractions - 1);
  const next = frameExtractionQueue.shift();
  if (next) {
    next();
  }
}

// 영상 길이에 따라 최적의 프레임 샘플링 타임스탬프 계산
// - story: 최대 10~14개 프레임
// - quick-cut: 1초 컷을 놓치지 않도록 최대 18~24개 프레임을 촘촘히 배치
export function calculateSampleTimestamps(
  totalDuration: number,
  maxFrames = IS_MOBILE_DEVICE ? 10 : 14,
  highlightMode: HighlightMode = 'story'
): number[] {
  const safeDuration = Number.isFinite(totalDuration) && totalDuration > 0 ? totalDuration : 3.0;

  if (safeDuration <= 1.0) {
    return highlightMode === 'quick-cut'
      ? [Math.max(0.1, safeDuration * 0.2), Math.max(0.2, safeDuration * 0.75)]
      : [Math.max(0.1, safeDuration * 0.5)];
  }

  // 1초 컷 편집: 짧은 영상일수록 촘촘하게(0.4~2.5초 간격) 샘플링한다.
  if (highlightMode === 'quick-cut') {
    const targetGap =
      safeDuration <= 6
        ? 0.4
        : safeDuration <= 15
        ? 0.6
        : safeDuration <= 30
        ? 1.0
        : safeDuration <= 60
        ? 1.6
        : 2.5;
    const count = Math.min(
      maxFrames,
      Math.max(3, Math.ceil((safeDuration - 0.2) / targetGap) + 1)
    );
    const startOffset = Math.max(0.1, Math.min(0.3, safeDuration * 0.02));
    const endOffset = Math.max(startOffset, Math.min(safeDuration - 0.1, safeDuration * 0.99));
    const step = count > 1 ? (endOffset - startOffset) / (count - 1) : 0;
    return Array.from({ length: count }, (_, i) => Math.round((startOffset + i * step) * 10) / 10);
  }

  // 5초 이하 짧은 영상
  if (safeDuration <= 5.0) {
    const count = Math.min(maxFrames, Math.max(4, Math.floor(safeDuration / 0.6)));
    const step = (safeDuration - 0.2) / Math.max(1, count - 1);
    return Array.from({ length: count }, (_, i) => Math.round((0.1 + i * step) * 10) / 10);
  }

  // 5초 ~ 15초 영상
  if (safeDuration <= 15.0) {
    const count = Math.min(maxFrames, Math.max(6, Math.floor(safeDuration / 1.0)));
    const step = (safeDuration - 0.4) / Math.max(1, count - 1);
    return Array.from({ length: count }, (_, i) => Math.round((0.2 + i * step) * 10) / 10);
  }

  // 15초 초과 영상: 10~14개 프레임 균등 배치
  const count = Math.min(maxFrames, IS_MOBILE_DEVICE ? 10 : 14);
  const startOffset = Math.max(0.3, safeDuration * 0.02);
  const endOffset = Math.min(safeDuration - 0.3, safeDuration * 0.98);
  const step = (endOffset - startOffset) / Math.max(1, count - 1);
  return Array.from({ length: count }, (_, i) => Math.round((startOffset + i * step) * 10) / 10);
}

/** 분석에 실제로 사용할 프레임 장수 (로그/진행 안내용) */
export function getAnalysisFrameBudget(
  totalDuration: number,
  highlightMode: HighlightMode = 'story'
): number {
  const maxFrames =
    highlightMode === 'quick-cut'
      ? IS_MOBILE_DEVICE
        ? 18
        : 24
      : IS_MOBILE_DEVICE
      ? 10
      : 14;
  return calculateSampleTimestamps(totalDuration, maxFrames, highlightMode).length;
}

// 분석용 캔버스는 호출별로 새로 만든다. 예전에는 전역 캔버스 하나를 여러 <video> 폴백이
// await seek 사이에 공유해 서로의 크기/픽셀을 덮어쓰는 경합이 있었다.
function createAnalysisCanvas(width: number, height: number): {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
} {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { alpha: false }) || canvas.getContext('2d');
  if (!ctx) {
    throw new Error('캔버스 컨텍스트를 생성할 수 없습니다.');
  }
  return { canvas, ctx };
}

export interface MediaFrameSource {
  url: string;
  file?: File | Blob | null;
}

// 분석용 주요 프레임 다중 이미지 추출
// 하드웨어 디코더/캔버스 자원 경합을 막기 위해 추출 구간만 동시성 슬롯으로 직렬화한다.
// 슬롯 대기 중에는 onWaiting(true)를 호출해 UI가 "추출 대기 중"을 표시할 수 있게 한다.
export async function extractVideoFramesForAnalysis(
  source: MediaFrameSource | string,
  totalDuration: number,
  onProgress?: (progressPercent: number) => void,
  rotation = 0,
  highlightMode: HighlightMode = 'story',
  onWaiting?: (waiting: boolean) => void
): Promise<ExtractedFrame[]> {
  await acquireFrameExtractionSlot(onWaiting);
  try {
    return await extractVideoFramesForAnalysisInternal(
      source,
      totalDuration,
      onProgress,
      rotation,
      highlightMode
    );
  } finally {
    releaseFrameExtractionSlot();
  }
}

// 1순위: WebCodecs 키프레임 디코딩 (iOS MediaCache 디스크 기록 없음, <video> 미사용)
// 2순위(폴백): <video preload='metadata'> + seek (최소 한도 MediaCache만 사용)
async function extractVideoFramesForAnalysisInternal(
  source: MediaFrameSource | string,
  totalDuration: number,
  onProgress?: (progressPercent: number) => void,
  rotation = 0,
  highlightMode: HighlightMode = 'story'
): Promise<ExtractedFrame[]> {
  const { url, file } =
    typeof source === 'string' ? { url: source, file: null } : source;

  const maxFrameCount =
    highlightMode === 'quick-cut'
      ? IS_MOBILE_DEVICE
        ? 18
        : 24
      : IS_MOBILE_DEVICE
      ? 10
      : 14;
  const safeDuration =
    Number.isFinite(totalDuration) && totalDuration > 0 ? Math.max(0.5, totalDuration) : 3.0;
  const timestamps = calculateSampleTimestamps(safeDuration, maxFrameCount, highlightMode);

  // 1순위: WebCodecs 키프레임 디코딩
  if (file && isWebCodecsKeyframeDecodeAvailable()) {
    try {
      const decoded = await decodeKeyframesNearTimes(file, timestamps, {
        // 1초 컷 모드는 프레임이 많아지는 대신 해상도/화질을 낮춰 요청 본문을 안전하게 유지한다.
        targetWidth: highlightMode === 'quick-cut' ? 340 : 420,
        jpegQuality: highlightMode === 'quick-cut' ? 0.55 : 0.65,
        timeoutMs: 15_000,
        rotationOffset: rotation,
        onFrameDecoded: (done, total) => {
          if (onProgress) onProgress(Math.round((done / total) * 100));
        },
      });
      if (decoded && decoded.length > 0) {
        return decoded.map((f) => ({ timestamp: f.timeSec, dataUrl: f.dataUrl }));
      }
    } catch (err) {
      console.warn('[videoCompressor] WebCodecs 프레임 추출 실패, <video> 폴백으로 전환:', err);
    }
  }

  // 2순위(폴백): <video preload='metadata'> 기반
  return extractFramesWithVideoElement(url, safeDuration, onProgress, rotation, highlightMode);
}

async function extractFramesWithVideoElement(
  videoUrl: string,
  totalDuration: number,
  onProgress?: (progressPercent: number) => void,
  rotation = 0,
  highlightMode: HighlightMode = 'story'
): Promise<ExtractedFrame[]> {
  return new Promise((resolve, reject) => {
    const video = document.createElement('video');
    video.muted = true;
    video.defaultMuted = true;
    video.playsInline = true;
    video.setAttribute('playsinline', '');
    video.setAttribute('webkit-playsinline', '');
    video.setAttribute('muted', '');
    if (!videoUrl.startsWith('blob:')) {
      video.crossOrigin = 'anonymous';
    }
    video.preload = 'metadata';

    let settled = false;
    const finishSuccess = (frames: ExtractedFrame[]) => {
      if (settled) return;
      settled = true;
      releaseMediaResources(video, null);
      resolve(frames);
    };
    const finishError = (err: unknown) => {
      if (settled) return;
      settled = true;
      releaseMediaResources(video, null);
      reject(err instanceof Error ? err : new Error(String(err)));
    };

    video.onloadedmetadata = async () => {
      try {
        const rawDur =
          Number.isFinite(video.duration) && video.duration > 0
            ? video.duration
            : Number.isFinite(totalDuration) && totalDuration > 0
            ? totalDuration
            : 3.0;
        const duration = Math.max(0.5, rawDur);

        // 시각 분석에 최적화된 저해상도 설정 (1초 컷 모드는 프레임 수가 많아 조금 더 압축)
        const isQuickCutMode = highlightMode === 'quick-cut';
        const targetWidth = isQuickCutMode ? 340 : 420;
        const jpegQuality = isQuickCutMode ? 0.55 : 0.65;
        const aspectRatio = (video.videoHeight || 360) / (video.videoWidth || 640);
        const targetHeight = Math.max(2, Math.round((targetWidth * aspectRatio) / 2) * 2);

        const { canvas, ctx } = createAnalysisCanvas(targetWidth, targetHeight);

        const maxFrameCount = isQuickCutMode
          ? IS_MOBILE_DEVICE
            ? 18
            : 24
          : IS_MOBILE_DEVICE
          ? 10
          : 14;
        const timestamps = calculateSampleTimestamps(duration, maxFrameCount, highlightMode);
        const frames: ExtractedFrame[] = [];

        for (let i = 0; i < timestamps.length; i++) {
          const ts = timestamps[i];

          // 지정 타임스탬프로 Seek. seeked 없이 타임아웃되면 이전 프레임이 그대로 남는데,
          // 예전에는 타임아웃을 성공으로 간주해 옛 그림에 새 타임스탬프 라벨을 붙였다.
          // 지금은 seeked로 확정될 때만 프레임을 채택하고, 재시도해도 안 되면 해당 샘플을 건너뛴다.
          const targetTime = Math.min(
            Math.max(0, Number.isFinite(ts) ? ts : 0),
            Math.max(0, duration - 0.05)
          );
          let frameReady = false;
          for (let attempt = 0; attempt < 2 && !frameReady; attempt++) {
            frameReady = await new Promise<boolean>((seekResolve) => {
              let timeoutId: ReturnType<typeof setTimeout> | null = null;

              const onSeeked = () => {
                if (timeoutId) clearTimeout(timeoutId);
                video.removeEventListener('seeked', onSeeked);
                seekResolve(true);
              };

              // 타임아웃 안전장치 (2500ms) — 확정 실패로 보고 재시도/건너뛰기로 넘긴다.
              timeoutId = setTimeout(() => {
                video.removeEventListener('seeked', onSeeked);
                seekResolve(false);
              }, 2500);

              video.addEventListener('seeked', onSeeked);

              try {
                // 재시도 때는 미세하게 어긋난 위치로 다시 시크한다. 같은 값 재설정은 seeked가
                // 다시 발화하지 않아 확정 없이 타임아웃될 수 있다 (0.05초 차이는 라벨 오차로 무시 가능).
                const seekTime =
                  attempt === 0
                    ? targetTime
                    : Math.min(targetTime + 0.05, Math.max(0, duration - 0.05));
                video.currentTime = seekTime;
              } catch (e) {
                console.warn('[videoCompressor] currentTime 설정 오류 방어:', e);
                if (timeoutId) clearTimeout(timeoutId);
                video.removeEventListener('seeked', onSeeked);
                seekResolve(false);
              }
            });
          }
          if (!frameReady) {
            if (onProgress) {
              onProgress(Math.round(((i + 1) / timestamps.length) * 100));
            }
            continue;
          }

          // 캔버스에 프레임 그리기 (스탭 3에서 지정한 사용자 회전 반영)
          const normRot = ((rotation % 360) + 360) % 360;
          if (normRot === 0) {
            ctx.drawImage(video, 0, 0, targetWidth, targetHeight);
          } else {
            ctx.save();
            ctx.translate(targetWidth / 2, targetHeight / 2);
            ctx.rotate((normRot * Math.PI) / 180);
            const isSideways = normRot === 90 || normRot === 270;
            const drawW = isSideways ? targetHeight : targetWidth;
            const drawH = isSideways ? targetWidth : targetHeight;
            ctx.drawImage(video, -drawW / 2, -drawH / 2, drawW, drawH);
            ctx.restore();
          }

          // 경량 JPEG dataUrl 생성 (1초 컷 모드는 프레임 수를 늘리는 대신 화질을 낮춘다)
          const dataUrl = canvas.toDataURL('image/jpeg', jpegQuality);
          frames.push({
            timestamp: ts,
            dataUrl,
          });

          if (onProgress) {
            onProgress(Math.round(((i + 1) / timestamps.length) * 100));
          }
        }

        // 캔버스 버퍼를 축소해 유휴 GPU 메모리를 즉시 반환
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        canvas.width = 1;
        canvas.height = 1;

        finishSuccess(frames);
      } catch (err) {
        finishError(err);
      }
    };

    video.onerror = () => {
      finishError(
        new Error('비디오 로드에 실패했습니다. 올바른 비디오 형식인지 확인해 주세요.')
      );
    };

    video.src = videoUrl;
    try {
      video.load();
    } catch {}
  });
}

// 미디어(비디오 또는 사진) 파일로부터 재생 시간, 해상도, 대표 썸네일 추출 (동시성 제어 큐 적용)
export async function extractVideoMetadata(file: File, skipThumbnail = false): Promise<VideoMetadata> {
  await acquireMetadataSlot();
  try {
    return await extractVideoMetadataInternal(file, skipThumbnail);
  } finally {
    releaseMetadataSlot();
  }
}

async function extractVideoMetadataInternal(file: File, skipThumbnail = false): Promise<VideoMetadata> {
  // 사진 파일 처리 분기
  if (file.type.startsWith('image/') || /\.(jpg|jpeg|png|heic|webp|avif)$/i.test(file.name)) {
    return new Promise((resolve) => {
      const img = new Image();
      const objectUrl = URL.createObjectURL(file);
      img.onload = () => {
        const width = img.naturalWidth || 1280;
        const height = img.naturalHeight || 720;
        const canvas = document.createElement('canvas');
        const maxThumbWidth = 320;
        const scale = Math.min(1, maxThumbWidth / width);
        canvas.width = Math.round(width * scale);
        canvas.height = Math.round(height * scale);
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
          const thumbnailUrl = canvas.toDataURL('image/jpeg', 0.75);
          releaseMediaResources(null, canvas);
          URL.revokeObjectURL(objectUrl);
          resolve({
            duration: 3.5, // 사진의 기본 클립 재생 시간 3.5초
            width,
            height,
            thumbnailUrl,
          });
          return;
        }
        releaseMediaResources(null, canvas);
        URL.revokeObjectURL(objectUrl);
        resolve({
          duration: 3.5,
          width,
          height,
          thumbnailUrl: '',
        });
      };
      img.onerror = () => {
        URL.revokeObjectURL(objectUrl);
        resolve({
          duration: 3.5,
          width: 1280,
          height: 720,
          thumbnailUrl: '',
        });
      };
      img.src = objectUrl;
    });
  }

  // 1순위: WebCodecs 키프레임 디코딩 (<video> 미사용, iOS MediaCache 0)
  if (isWebCodecsKeyframeDecodeAvailable()) {
    try {
      const info = await getMp4TrackInfo(file);
      if (info) {
        const rawDur = Number.isFinite(info.durationSec) && info.durationSec > 0 ? info.durationSec : 1;
        const width = info.width > 0 ? info.width : 640;
        const height = info.height > 0 ? info.height : 360;

        if (skipThumbnail) {
          return {
            duration: rawDur,
            width,
            height,
            thumbnailUrl: '',
          };
        }

        // 10% 지점(또는 최대 1.0초)의 키프레임 1개만 디코딩
        const seekTime = Math.min(1.0, Math.max(0.1, rawDur * 0.1));
        const decoded = await decodeKeyframesNearTimes(file, [seekTime], {
          targetWidth: 320,
          jpegQuality: 0.7,
          timeoutMs: 10_000,
        });

        if (decoded && decoded.length > 0) {
          return {
            duration: rawDur,
            width,
            height,
            thumbnailUrl: decoded[0].dataUrl,
          };
        }
        // 디코딩 불가 시 아래 <video> 폴백으로 계속 진행
      }
    } catch (err) {
      console.warn('[videoCompressor] WebCodecs 썸네일 추출 실패, <video> 폴백으로 전환:', err);
    }
  }

  return new Promise((resolve, reject) => {
    const video = document.createElement('video');
    video.preload = 'metadata';
    video.muted = true;
    video.defaultMuted = true;
    video.playsInline = true;
    video.setAttribute('playsinline', '');
    video.setAttribute('webkit-playsinline', '');
    video.setAttribute('muted', '');

    const objectUrl = URL.createObjectURL(file);
    let settled = false;
    let safetyTimer: ReturnType<typeof setTimeout> | null = null;

    const cleanup = (canvas?: HTMLCanvasElement | null) => {
      if (safetyTimer) {
        clearTimeout(safetyTimer);
        safetyTimer = null;
      }
      releaseMediaResources(video, canvas);
      try {
        URL.revokeObjectURL(objectUrl);
      } catch {}
    };

    // 현재 디코딩된 프레임을 캡처하여 썸네일로 확정 (onseeked / 타임아웃 양쪽에서 공유)
    const captureFrame = () => {
      if (settled) return;
      settled = true;
      let canvas: HTMLCanvasElement | null = null;
      try {
        const rawW = video.videoWidth || 640;
        const rawH = video.videoHeight || 360;
        canvas = document.createElement('canvas');
        const maxThumbWidth = 320;
        const scale = Math.min(1, maxThumbWidth / rawW);
        canvas.width = Math.round(rawW * scale);
        canvas.height = Math.round(rawH * scale);

        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
          const thumbnailUrl = canvas.toDataURL('image/jpeg', 0.7);
          const dur = video.duration || 1;
          cleanup(canvas);
          resolve({
            duration: dur,
            width: rawW,
            height: rawH,
            thumbnailUrl,
          });
          return;
        }
      } catch (err) {
        console.warn('[VideoCompressor] 썸네일 생성 실패:', err);
      }

      const dur = video.duration || 1;
      const w = video.videoWidth || 640;
      const h = video.videoHeight || 360;
      cleanup(canvas);
      resolve({
        duration: dur,
        width: w,
        height: h,
        thumbnailUrl: '',
      });
    };

    // 메타데이터/시크가 지연될 경우 디코더 슬롯이 영구 잠기지 않도록 8초 타임아웃 방어.
    // 이때라도 이미 디코딩된 프레임이 있으면 캡처를 시도하고, 아니면 썸네일만 비워서 반환.
    safetyTimer = setTimeout(() => {
      if (settled) return;
      if (video.videoWidth > 0 && video.readyState >= 2) {
        captureFrame();
        return;
      }
      settled = true;
      const fallbackDur = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 1;
      const fallbackW = video.videoWidth || 640;
      const fallbackH = video.videoHeight || 360;
      cleanup(null);
      resolve({
        duration: fallbackDur,
        width: fallbackW,
        height: fallbackH,
        thumbnailUrl: '',
      });
    }, 8000);

    video.onloadedmetadata = () => {
      const rawDur = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 1;
      const w = video.videoWidth || 640;
      const h = video.videoHeight || 360;

      if (skipThumbnail) {
        if (settled) return;
        settled = true;
        cleanup(null);
        resolve({
          duration: rawDur,
          width: w,
          height: h,
          thumbnailUrl: '',
        });
        return;
      }

      // 썸네일을 위해 0.1초(또는 10% 지점)으로 이동 — 0초로 시크하면 onseeked가 발화하지 않아 반드시 양수 시간 사용
      const seekTime = Math.min(1.0, Math.max(0.1, rawDur * 0.1));
      try {
        video.currentTime = seekTime;
      } catch {
        // 시크 실패 시 현재 프레임에서 바로 캡처
        captureFrame();
      }
    };

    video.onseeked = captureFrame;

    video.onerror = () => {
      if (settled) return;
      settled = true;
      cleanup(null);
      reject(new Error('비디오 메타데이터를 읽어올 수 없습니다. 지원하는 영상 형식인지 확인해 주세요.'));
    };

    video.src = objectUrl;
    try {
      video.load();
    } catch {}
  });
}

// AI Gateway 전송(Vercel 4.5MB 제한)을 위한 고속 브라우저 캔버스 리샘플링 압축
export async function compressVideoForAnalysis(
  videoUrl: string,
  totalDuration: number,
  onProgress?: (progressPercent: number) => void
): Promise<string> {
  return new Promise((resolve, reject) => {
    const video = document.createElement('video');
    video.src = videoUrl;
    video.muted = true;
    video.playsInline = true;
    video.crossOrigin = 'anonymous';

    video.onloadedmetadata = () => {
      try {
        // AI 분석에 최적화된 저해상도 설정 (너비 420px, 종횡비 유지)
        const targetWidth = 420;
        const aspectRatio = (video.videoHeight || 360) / (video.videoWidth || 640);
        const targetHeight = Math.round((targetWidth * aspectRatio) / 2) * 2; // 2의 배수

        const canvas = document.createElement('canvas');
        canvas.width = targetWidth;
        canvas.height = targetHeight;
        const ctx = canvas.getContext('2d');

        if (!ctx) {
          throw new Error('캔버스 컨텍스트를 생성할 수 없습니다.');
        }

        // 10fps 스트림 캡처
        const stream = canvas.captureStream(10);

        // 지원 코덱 확인 (webm vp8 / mp4)
        let mimeType = 'video/webm;codecs=vp8';
        if (!MediaRecorder.isTypeSupported(mimeType)) {
          mimeType = 'video/webm';
        }
        if (!MediaRecorder.isTypeSupported(mimeType)) {
          mimeType = '';
        }

        const recorderOptions: MediaRecorderOptions = {
          videoBitsPerSecond: 350_000, // 약 350kbps (수 분 영상도 2~3MB 이내)
        };
        if (mimeType) {
          recorderOptions.mimeType = mimeType;
        }

        const recorder = new MediaRecorder(stream, recorderOptions);
        const chunks: Blob[] = [];

        recorder.ondataavailable = (e) => {
          if (e.data && e.data.size > 0) {
            chunks.push(e.data);
          }
        };

        recorder.onstop = () => {
          const compressedBlob = new Blob(chunks, { type: mimeType || 'video/webm' });
          const reader = new FileReader();
          reader.onloadend = () => {
            if (typeof reader.result === 'string') {
              resolve(reader.result);
            } else {
              reject(new Error('압축된 비디오 변환 실패'));
            }
          };
          reader.onerror = () => reject(new Error('파일 읽기 실패'));
          reader.readAsDataURL(compressedBlob);
        };

        // 빠른 압축을 위해 2배속 재생
        video.playbackRate = 2.0;

        let animationFrameId: number;
        const renderLoop = () => {
          if (video.paused || video.ended) return;
          ctx.drawImage(video, 0, 0, targetWidth, targetHeight);

          if (onProgress && totalDuration > 0) {
            const current = video.currentTime;
            const percent = Math.min(100, Math.round((current / totalDuration) * 100));
            onProgress(percent);
          }

          animationFrameId = requestAnimationFrame(renderLoop);
        };

        video.onended = () => {
          cancelAnimationFrame(animationFrameId);
          if (recorder.state === 'recording') {
            recorder.stop();
          }
        };

        video.onerror = () => {
          cancelAnimationFrame(animationFrameId);
          if (recorder.state === 'recording') recorder.stop();
          reject(new Error('비디오 압축 렌더링 중 오류가 발생했습니다.'));
        };

        recorder.start(200);
        video.play().then(() => {
          renderLoop();
        }).catch((err) => {
          reject(err);
        });

      } catch (err) {
        reject(err);
      }
    };

    video.onerror = () => {
      reject(new Error('압축할 비디오를 로드할 수 없습니다.'));
    };
  });
}

export interface CodecInfo {
  name: string;
  label: string;
  mimeType: string;
  isSupported: boolean;
  priority: number;
  efficiency: 'high' | 'medium' | 'standard';
}

/**
 * 브라우저에서 지원하는 비디오 녹화/인코딩 코덱 목록 및 효율성 순위 반환
 */
export function getSupportedCodecsList(): CodecInfo[] {
  if (typeof window === 'undefined' || !('MediaRecorder' in window)) {
    return [];
  }
  const candidates: Array<{
    name: string;
    label: string;
    mimeType: string;
    priority: number;
    efficiency: 'high' | 'medium' | 'standard';
  }> = [
    { name: 'av1', label: 'AV1 (차세대 초고압축)', mimeType: 'video/webm;codecs=av01', priority: 1, efficiency: 'high' },
    { name: 'vp9', label: 'VP9 (웹 고효율 압축)', mimeType: 'video/webm;codecs=vp9', priority: 2, efficiency: 'high' },
    { name: 'h264_mp4', label: 'H.264 / MP4 (광범위 호환)', mimeType: 'video/mp4;codecs=avc1', priority: 3, efficiency: 'medium' },
    { name: 'h264_webm', label: 'H.264 / WebM', mimeType: 'video/webm;codecs=h264', priority: 4, efficiency: 'medium' },
    { name: 'vp8', label: 'VP8 / WebM (범용 표준)', mimeType: 'video/webm;codecs=vp8', priority: 5, efficiency: 'standard' },
    { name: 'webm', label: '기본 WebM', mimeType: 'video/webm', priority: 6, efficiency: 'standard' },
  ];

  return candidates.map((c) => ({
    ...c,
    isSupported: MediaRecorder.isTypeSupported(c.mimeType),
  }));
}

/**
 * 현재 브라우저에서 지원하는 최적(최고 압축률) 코덱 감지
 */
export function detectOptimalCodec(): CodecInfo | null {
  const list = getSupportedCodecsList();
  return list.find((c) => c.isSupported) || null;
}

/**
 * 스토리지 보관 및 모바일 캐시를 위한 경량 비디오 압축
 */
export async function compressVideoForStorage(
  blob: Blob,
  options: {
    targetWidth?: number;
    videoBitsPerSecond?: number;
    onProgress?: (percent: number) => void;
  } = {}
): Promise<{ compressedBlob: Blob; sizeRatio: number; codec: string }> {
  const { targetWidth = 960, videoBitsPerSecond = 800_000, onProgress } = options;
  const optimalCodec = detectOptimalCodec();
  const mimeType = optimalCodec?.mimeType || 'video/webm';
  const url = URL.createObjectURL(blob);

  return new Promise((resolve, reject) => {
    const video = document.createElement('video');
    video.src = url;
    video.muted = true;
    video.playsInline = true;
    video.crossOrigin = 'anonymous';

    video.onloadedmetadata = () => {
      try {
        const aspect = (video.videoHeight || 720) / (video.videoWidth || 1280);
        const outWidth = Math.min(targetWidth, video.videoWidth || targetWidth);
        const outHeight = Math.round((outWidth * aspect) / 2) * 2;

        const canvas = document.createElement('canvas');
        canvas.width = outWidth;
        canvas.height = outHeight;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          URL.revokeObjectURL(url);
          resolve({ compressedBlob: blob, sizeRatio: 0, codec: 'original' });
          return;
        }

        const stream = canvas.captureStream(24);
        const recorderOptions: MediaRecorderOptions = { videoBitsPerSecond };
        if (optimalCodec?.isSupported) {
          recorderOptions.mimeType = mimeType;
        }

        const recorder = new MediaRecorder(stream, recorderOptions);
        const chunks: Blob[] = [];

        recorder.ondataavailable = (e) => {
          if (e.data && e.data.size > 0) chunks.push(e.data);
        };

        recorder.onstop = () => {
          URL.revokeObjectURL(url);
          const compressed = new Blob(chunks, { type: mimeType });
          const sizeRatio = blob.size > 0 ? Math.max(0, Math.round((1 - compressed.size / blob.size) * 100)) : 0;
          resolve({
            compressedBlob: compressed.size < blob.size ? compressed : blob,
            sizeRatio,
            codec: optimalCodec?.name || 'default',
          });
        };

        let animId: number;
        const render = () => {
          if (video.paused || video.ended) return;
          ctx.drawImage(video, 0, 0, outWidth, outHeight);
          if (onProgress && video.duration > 0) {
            onProgress(Math.min(100, Math.round((video.currentTime / video.duration) * 100)));
          }
          animId = requestAnimationFrame(render);
        };

        video.onended = () => {
          cancelAnimationFrame(animId);
          if (recorder.state === 'recording') recorder.stop();
        };

        video.onerror = () => {
          cancelAnimationFrame(animId);
          if (recorder.state === 'recording') recorder.stop();
          URL.revokeObjectURL(url);
          resolve({ compressedBlob: blob, sizeRatio: 0, codec: 'original' });
        };

        recorder.start(250);
        video.play().then(() => render()).catch(() => {
          URL.revokeObjectURL(url);
          resolve({ compressedBlob: blob, sizeRatio: 0, codec: 'original' });
        });
      } catch {
        URL.revokeObjectURL(url);
        resolve({ compressedBlob: blob, sizeRatio: 0, codec: 'original' });
      }
    };

    video.onerror = () => {
      URL.revokeObjectURL(url);
      resolve({ compressedBlob: blob, sizeRatio: 0, codec: 'original' });
    };
  });
}

