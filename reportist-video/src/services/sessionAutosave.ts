// services/sessionAutosave.ts - 현재 작업 세션(영상·컷·편집 설정)을 IndexedDB에 자동 저장/복원한다.
//
// 배경: 프로젝트 보관함(projectStorage)은 2026-11-23 제거됐고, 작업 상태는 전부
// React 메모리에만 남았다. 그래서 배포 후 만료된 청크를 잡는 chunkLoadRecovery의
// 자동 새로고침(또는 ErrorBoundary의 수동 새로고침) 한 번으로 1시간 작업이 통째로
// 사라졌다. 이 서비스는 "보관함 목록"을 되돌리지 않고, 현재 세션 하나만
// 초기화(새 프로젝트 시작) 전까지 유지되는 자동 저장으로 복원한다.
//
// 저장 구조(DB: penguincut_session_db):
// - meta:  { key: 'current', meta } — File/Blob을 뺀 JSON성 상태(컷, 자막, 설정…)
// - media: { key, blob, name, lastModified, size } — 원본 영상/오디오/인트로·아웃트로/완성본 Blob
// 미디어는 시그니처(name·수정시각·크기·타입)로 중복 쓰기를 막아, 상태가 바뀔 때마다
// 수백 MB Blob을 다시 직렬화하지 않는다(과거 Safari 자동 저장 크래시의 원인 차단).

import type {
  FinalVideoResult,
  HighlightMode,
  OverallStep,
  PortraitPlatform,
  VideoItem,
  VideoOrientation,
  VideoOverlayOptions,
  VideoProcessingStatus,
} from '../types/video.ts';

const DB_NAME = 'penguincut_session_db';
const DB_VERSION = 1;
const META_STORE = 'meta';
const MEDIA_STORE = 'media';
const META_KEY = 'current';

export const SESSION_FINAL_MEDIA_KEY = 'final';
export const SESSION_AUDIO_MEDIA_KEY = 'asset:audio';
export const SESSION_INTRO_MEDIA_KEY = 'asset:intro';
export const SESSION_OUTRO_MEDIA_KEY = 'asset:outro';

export function sessionRawMediaKey(videoId: string): string {
  return `raw:${videoId}`;
}

export interface SessionMediaEntry {
  key: string;
  blob: Blob;
  name?: string;
  lastModified?: number;
}

export interface LoadedSessionMedia {
  blob: Blob;
  name?: string;
  lastModified?: number;
}

/** App이 자동 저장 시점에 넘기는 현재 작업 상태 묶음. */
export interface SessionStateToSave {
  videos: VideoItem[];
  finalResult: FinalVideoResult | null;
  step: OverallStep;
  orientation: VideoOrientation;
  portraitPlatform: PortraitPlatform;
  overlayOptions: VideoOverlayOptions | null;
  bgmPresetId: string;
  bgmVolume: number;
  libraryTrackId: string | null;
  customAudio: File | null;
  highlightMode: HighlightMode;
}

export interface StoredSessionVideo
  extends Omit<VideoItem, 'file' | 'url' | 'statusMessage'> {
  hasMedia: boolean;
}

export interface StoredSessionFinalResult
  extends Omit<FinalVideoResult, 'blob' | 'url'> {
  hasMedia: boolean;
}

export interface StoredSessionMeta {
  version: 1;
  savedAt: number;
  /** processing 중 새로고침되면 result(컷이 있을 때) 또는 upload로 정규화해 저장한다. */
  step: 'upload' | 'result';
  orientation: VideoOrientation;
  portraitPlatform: PortraitPlatform;
  highlightMode: HighlightMode;
  videos: StoredSessionVideo[];
  finalResult: StoredSessionFinalResult | null;
  overlayOptions: VideoOverlayOptions | null;
  bgmPresetId: string;
  bgmVolume: number;
  libraryTrackId: string | null;
  customAudio: { name: string; size: number; lastModified: number } | null;
}

interface StoredMetaRecord {
  key: string;
  meta: StoredSessionMeta;
}

interface StoredMediaRecord {
  key: string;
  blob: Blob;
  name?: string;
  lastModified?: number;
  size: number;
}

// 썸네일 data URL은 세션 메타에 그대로 넣으면 수 MB가 될 수 있어 상한을 둔다.
// blob: URL은 새로고침 후 무효하므로 어차피 버려야 한다.
const MAX_THUMBNAIL_DATA_URL_CHARS = 400_000;
const MAX_AI_THUMBNAIL_RECOMMENDATIONS = 24;

function clampDataUrl(url: string | undefined): string | undefined {
  if (!url) return undefined;
  if (!url.startsWith('data:')) return undefined;
  if (url.length > MAX_THUMBNAIL_DATA_URL_CHARS) return undefined;
  return url;
}

const TRANSIENT_STATUSES: ReadonlySet<VideoProcessingStatus> = new Set([
  'compressing',
  'analyzing',
  'cutting',
]);

function normalizeRestoredStatus(
  status: VideoProcessingStatus,
  segmentCount: number,
): VideoProcessingStatus {
  if (TRANSIENT_STATUSES.has(status)) {
    return segmentCount > 0 ? 'analyzed' : 'idle';
  }
  return status;
}

function blobSignature(blob: Blob, name?: string, lastModified?: number): string {
  return `${name ?? ''}:${lastModified ?? 0}:${blob.size}:${blob.type}`;
}

/** 현재 상태에서 IndexedDB media 스토어에 넣을 Blob 목록을 수집한다. */
export function collectSessionMedia(state: SessionStateToSave): SessionMediaEntry[] {
  const entries: SessionMediaEntry[] = [];

  for (const video of state.videos) {
    const file = video.file;
    if (file instanceof Blob && file.size > 0) {
      entries.push({
        key: sessionRawMediaKey(video.id),
        blob: file,
        name: file.name,
        lastModified: file.lastModified,
      });
    }
  }

  if (state.finalResult?.blob && state.finalResult.blob.size > 0) {
    entries.push({ key: SESSION_FINAL_MEDIA_KEY, blob: state.finalResult.blob });
  }

  if (state.customAudio && state.customAudio.size > 0) {
    entries.push({
      key: SESSION_AUDIO_MEDIA_KEY,
      blob: state.customAudio,
      name: state.customAudio.name,
      lastModified: state.customAudio.lastModified,
    });
  }

  const introFile = state.overlayOptions?.introVideoFile;
  if (introFile && introFile.size > 0) {
    entries.push({
      key: SESSION_INTRO_MEDIA_KEY,
      blob: introFile,
      name: introFile.name,
      lastModified: introFile.lastModified,
    });
  }

  const outroFile = state.overlayOptions?.outroVideoFile;
  if (outroFile && outroFile.size > 0) {
    entries.push({
      key: SESSION_OUTRO_MEDIA_KEY,
      blob: outroFile,
      name: outroFile.name,
      lastModified: outroFile.lastModified,
    });
  }

  return entries;
}

/** File/Blob/blob: URL을 제거한 순수 메타 스냅샷을 만든다. */
export function buildSessionMeta(
  state: SessionStateToSave,
  mediaKeys: ReadonlySet<string>,
): StoredSessionMeta {
  const videos: StoredSessionVideo[] = state.videos.map((video) => {
    const { file: _file, url: _url, statusMessage: _statusMessage, ...rest } = video;
    return {
      ...rest,
      thumbnailUrl: clampDataUrl(video.thumbnailUrl),
      status: normalizeRestoredStatus(video.status, video.segments?.length ?? 0),
      hasMedia: mediaKeys.has(sessionRawMediaKey(video.id)),
    };
  });

  let finalResult: StoredSessionFinalResult | null = null;
  if (state.finalResult) {
    const { blob: _blob, url: _url, ...rest } = state.finalResult;
    finalResult = {
      ...rest,
      thumbnailUrl: clampDataUrl(state.finalResult.thumbnailUrl),
      cleanThumbnailUrl: clampDataUrl(state.finalResult.cleanThumbnailUrl),
      bestThumbnailCleanDataUrl: clampDataUrl(state.finalResult.bestThumbnailCleanDataUrl),
      aiThumbnailRecommendations: state.finalResult.aiThumbnailRecommendations
        ?.slice(0, MAX_AI_THUMBNAIL_RECOMMENDATIONS)
        .map((rec) => ({ ...rec, cleanDataUrl: clampDataUrl(rec.cleanDataUrl) ?? '' })),
      hasMedia: mediaKeys.has(SESSION_FINAL_MEDIA_KEY),
    };
  }

  const hasRestorableResult =
    Boolean(finalResult) || videos.some((v) => (v.segments?.length ?? 0) > 0);
  const step: StoredSessionMeta['step'] =
    state.step === 'processing'
      ? hasRestorableResult
        ? 'result'
        : 'upload'
      : state.step;

  return {
    version: 1,
    savedAt: Date.now(),
    step,
    orientation: state.orientation,
    portraitPlatform: state.portraitPlatform,
    highlightMode: state.highlightMode,
    videos,
    finalResult,
    // 인트로/아웃트로 파일은 media 스토어에 따로 보관하고 메타에서는 비운다.
    overlayOptions: state.overlayOptions
      ? { ...state.overlayOptions, introVideoFile: undefined, outroVideoFile: undefined }
      : null,
    bgmPresetId: state.bgmPresetId,
    bgmVolume: state.bgmVolume,
    libraryTrackId: state.libraryTrackId,
    customAudio: state.customAudio
      ? {
          name: state.customAudio.name,
          size: state.customAudio.size,
          lastModified: state.customAudio.lastModified,
        }
      : null,
  };
}

// ---------------------------------------------------------------------------
// IndexedDB 프리미티브
// ---------------------------------------------------------------------------

let dbPromise: Promise<IDBDatabase> | null = null;

function getDB(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;

  dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
    if (typeof window === 'undefined' || !window.indexedDB) {
      reject(new Error('IndexedDB is not supported in this environment.'));
      return;
    }

    let settled = false;
    const timeout = window.setTimeout(() => {
      if (settled) return;
      settled = true;
      dbPromise = null;
      reject(new Error('IndexedDB open timed out.'));
    }, 10_000);

    const request = window.indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(META_STORE)) {
        db.createObjectStore(META_STORE, { keyPath: 'key' });
      }
      if (!db.objectStoreNames.contains(MEDIA_STORE)) {
        db.createObjectStore(MEDIA_STORE, { keyPath: 'key' });
      }
    };
    request.onsuccess = () => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timeout);
      resolve(request.result);
    };
    request.onerror = () => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timeout);
      dbPromise = null;
      reject(request.error || new Error('Failed to open IndexedDB.'));
    };
  });

  return dbPromise;
}

function requestToPromise<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('IndexedDB request failed.'));
  });
}

async function txPut(storeName: string, value: unknown): Promise<void> {
  const db = await getDB();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    tx.objectStore(storeName).put(value);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('IndexedDB write failed.'));
    tx.onabort = () => reject(tx.error || new Error('IndexedDB write aborted.'));
  });
}

async function txDelete(storeName: string, key: string): Promise<void> {
  const db = await getDB();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    tx.objectStore(storeName).delete(key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('IndexedDB delete failed.'));
    tx.onabort = () => reject(tx.error || new Error('IndexedDB delete aborted.'));
  });
}

async function txGetAll<T>(storeName: string): Promise<T[]> {
  const db = await getDB();
  const tx = db.transaction(storeName, 'readonly');
  return requestToPromise(tx.objectStore(storeName).getAll() as IDBRequest<T[]>);
}

async function txGet<T>(storeName: string, key: string): Promise<T | undefined> {
  const db = await getDB();
  const tx = db.transaction(storeName, 'readonly');
  return requestToPromise(tx.objectStore(storeName).get(key) as IDBRequest<T | undefined>);
}

async function txClear(storeName: string): Promise<void> {
  const db = await getDB();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    tx.objectStore(storeName).clear();
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('IndexedDB clear failed.'));
    tx.onabort = () => reject(tx.error || new Error('IndexedDB clear aborted.'));
  });
}

// ---------------------------------------------------------------------------
// 저장 / 복원 / 초기화
// ---------------------------------------------------------------------------

// 이미 저장한 미디어의 시그니처. 같은 Blob을 상태 변경 때마다 다시 쓰지 않기 위함.
const persistedSignatures = new Map<string, string>();

let pendingSavePromise: Promise<boolean> = Promise.resolve(true);

async function runSave(
  meta: StoredSessionMeta,
  mediaEntries: SessionMediaEntry[],
): Promise<boolean> {
  // 1) 미디어부터 쓴다. 쿼터 초과 등으로 실패해도 메타는 남겨, 컷·자막 편집 상태라도
  //    복원되고(원본은 재연결 안내) 전부 잃는 것보다는 낫다.
  for (const entry of mediaEntries) {
    const signature = blobSignature(entry.blob, entry.name, entry.lastModified);
    if (persistedSignatures.get(entry.key) === signature) continue;
    try {
      const record: StoredMediaRecord = {
        key: entry.key,
        blob: entry.blob,
        name: entry.name,
        lastModified: entry.lastModified,
        size: entry.blob.size,
      };
      await txPut(MEDIA_STORE, record);
      persistedSignatures.set(entry.key, signature);
    } catch (err) {
      console.warn(`[sessionAutosave] 미디어 저장 실패 (${entry.key}):`, err);
    }
  }

  // 2) 현재 세션에 없는 미디어(삭제된 영상 등)는 정리해 고아 Blob이 쌓이지 않게 한다.
  try {
    const keepKeys = new Set(mediaEntries.map((e) => e.key));
    const existing = await txGetAll<StoredMediaRecord>(MEDIA_STORE);
    for (const record of existing) {
      if (!keepKeys.has(record.key)) {
        await txDelete(MEDIA_STORE, record.key).catch(() => undefined);
        persistedSignatures.delete(record.key);
      }
    }
  } catch (err) {
    console.warn('[sessionAutosave] 고아 미디어 정리 실패:', err);
  }

  // 3) 메타를 마지막에 써서, 중간에 종료돼도 이전 메타와 미디어가 어긋나지 않게 한다.
  const metaRecord: StoredMetaRecord = { key: META_KEY, meta };
  await txPut(META_STORE, metaRecord);
  return true;
}

/** 세션 스냅샷을 저장한다. 동시 호출은 직렬화되며, 실패해도 던지지 않고 false를 반환한다. */
export function saveSessionSnapshot(
  meta: StoredSessionMeta,
  mediaEntries: SessionMediaEntry[],
): Promise<boolean> {
  const run = () =>
    runSave(meta, mediaEntries).catch((err) => {
      console.warn('[sessionAutosave] 세션 저장 실패:', err);
      return false;
    });
  const next = pendingSavePromise.then(run, run);
  pendingSavePromise = next;
  return next;
}

export interface LoadedSession {
  meta: StoredSessionMeta;
  media: Map<string, LoadedSessionMedia>;
}

/** 저장된 세션을 불러온다. 없거나 읽을 수 없으면 null을 반환한다. */
export async function loadSessionSnapshot(): Promise<LoadedSession | null> {
  try {
    const metaRecord = await txGet<StoredMetaRecord>(META_STORE, META_KEY);
    if (!metaRecord?.meta || metaRecord.meta.version !== 1) return null;

    const records = await txGetAll<StoredMediaRecord>(MEDIA_STORE);
    const media = new Map<string, LoadedSessionMedia>();
    for (const record of records) {
      if (!record?.blob) continue;
      media.set(record.key, {
        blob: record.blob,
        name: record.name,
        lastModified: record.lastModified,
      });
      // 복원 직후 첫 자동 저장이 같은 Blob을 다시 쓰지 않도록 시그니처를 심어 둔다.
      persistedSignatures.set(
        record.key,
        blobSignature(record.blob, record.name, record.lastModified),
      );
    }
    return { meta: metaRecord.meta, media };
  } catch (err) {
    console.warn('[sessionAutosave] 세션 복원 실패:', err);
    return null;
  }
}

/** 초기화(새 프로젝트 시작) 시 자동 저장된 세션을 지운다. */
export async function clearSessionSnapshot(): Promise<void> {
  try {
    await txClear(MEDIA_STORE);
    await txClear(META_STORE);
  } catch (err) {
    console.warn('[sessionAutosave] 세션 초기화 실패:', err);
  } finally {
    persistedSignatures.clear();
  }
}

// ---------------------------------------------------------------------------
// 새로고침 전 강제 저장 (chunk 복구 새로고침 / 페이지 이탈 대응)
// ---------------------------------------------------------------------------

let registeredFlusher: (() => Promise<void>) | null = null;

/** App이 "지금 상태로 즉시 저장" 함수를 등록한다. 디바운스 대기 중인 저장까지 흘려보낸다. */
export function registerSessionSaveFlusher(flusher: () => Promise<void>): void {
  registeredFlusher = flusher;
}

/**
 * 대기 중인 자동 저장을 완료까지 기다린다(최대 timeoutMs).
 * chunkLoadRecovery가 자동 새로고침 직전에 호출해, 새로고침 후에도 작업이 복원되게 한다.
 */
export async function flushPendingSessionSave(timeoutMs = 2000): Promise<void> {
  const work: Promise<unknown> = registeredFlusher
    ? registeredFlusher()
    : pendingSavePromise;
  await Promise.race([
    work.then(
      () => undefined,
      () => undefined,
    ),
    new Promise<void>((resolve) => {
      window.setTimeout(resolve, timeoutMs);
    }),
  ]);
}
