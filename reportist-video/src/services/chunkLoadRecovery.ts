// services/chunkLoadRecovery.ts - 배포 후 만료된 코드 청크를 물고 있는 탭을 자동 복구한다.
// Vite는 동적 import/프리로드가 실패하면 vite:preloadError를 발생시키고, 일반 브라우저는
// "Failed to fetch dynamically imported module" 형태의 TypeError를 unhandled rejection으로 남긴다.
// 이때 새 배포의 HTML·청크를 다시 받도록 한 번만 새로고침해 흰 화면으로 남는 것을 막는다.
// 주의: 자동 새로고침은 "버튼을 눌렀더니 새로고침됐다"로 오인되기 쉽다. reload() 전에
// 원인(오류 메시지 + 마지막 클릭)을 reloadDiagnostics에 반드시 남긴다 (이전에는 무로그).

import {
  describeDiagnosticError,
  recordChunkReloadDiagnostic,
  recordDiagnostic,
} from './reloadDiagnostics.ts';
import { flushPendingSessionSave } from './sessionAutosave.ts';

const RELOAD_STORAGE_KEY = 'penguincut_chunk_reload_at';
const ATTEMPT_STORAGE_KEY = 'penguincut_chunk_reload_count';
const RELOAD_COOLDOWN_MS = 10_000;
// 탭 하나당 자동 새로고침은 딱 한 번만. 계속 실패하면 ErrorBoundary의 수동 복구로 넘긴다.
// (쿨다운만 두면 10초 간격으로 무한 새로고침이 돌아 Chrome의 "Throttling navigation" 경고가 뜬다.)
const MAX_RELOAD_ATTEMPTS = 1;
// 마지막 자동 새로고침이 오래전이라면 정상적으로 서비스 중이던 탭으로 본다.
// 이 기록을 지워야 며칠 열어둔 탭이 다음 배포에서도 한 번 복구될 수 있다.
// 반대로 빠르게 재로드가 반복되는 탭은 기록이 남아 무한 루프를 막는다.
const RECOVERY_RESET_MS = 60_000;

// 같은 틱에 vite:preloadError와 unhandledrejection이 모두 들어와도 한 번만 예약한다.
let reloadScheduled = false;

const CHUNK_LOAD_ERROR_PATTERN =
  /Failed to fetch dynamically imported module|error loading dynamically imported module|Importing a module script failed|Unable to preload CSS|ChunkLoadError/i;

export function isChunkLoadError(error: unknown): boolean {
  if (error instanceof Error) {
    return CHUNK_LOAD_ERROR_PATTERN.test(error.message) || error.name === 'ChunkLoadError';
  }
  return typeof error === 'string' && CHUNK_LOAD_ERROR_PATTERN.test(error);
}

/** 실제로 새로고침을 예약했을 때만 true를 반환한다. */
function reloadOnceForFreshChunks(error: unknown): boolean {
  if (reloadScheduled) return false;
  try {
    const attempts = Number(window.sessionStorage.getItem(ATTEMPT_STORAGE_KEY) || 0);
    if (!Number.isFinite(attempts) || attempts >= MAX_RELOAD_ATTEMPTS) {
      return false;
    }
    const lastReloadAt = Number(window.sessionStorage.getItem(RELOAD_STORAGE_KEY) || 0);
    if (Number.isFinite(lastReloadAt) && Date.now() - lastReloadAt < RELOAD_COOLDOWN_MS) {
      return false;
    }
    window.sessionStorage.setItem(RELOAD_STORAGE_KEY, String(Date.now()));
    window.sessionStorage.setItem(ATTEMPT_STORAGE_KEY, String(attempts + 1));
  } catch {
    // sessionStorage를 쓸 수 없는 환경에서는 무한 새로고침을 막을 수 없으므로
    // 자동 복구를 건너뛰고 ErrorBoundary의 수동 새로고침 버튼으로 넘긴다.
    return false;
  }
  reloadScheduled = true;
  // 새로고침하면 콘솔이 비워지므로, 원인을 진단 로그(localStorage)에 먼저 남긴다.
  // 다음 부팅 때 installReloadDiagnostics가 이 기록을 콘솔에 재생한다.
  recordChunkReloadDiagnostic(error);
  console.warn(
    '[chunk-recovery] 배포 후 만료된 청크를 감지해 최신 버전을 받기 위해 새로고침합니다. 원인은 진단 로그(__penguincutDiagnostics)에 저장됐습니다:',
    error
  );
  // 새로고침 전에 현재 편집 세션 자동 저장을 마친다. 디바운스(600ms) 대기 중인
  // 편집분까지 흘려보내, 새로고침 후에도 작업이 그대로 복원되게 한다.
  // (예전에는 저장 자체가 없어 "내보내기 눌렀더니 다 날아갔다"로 보였다.)
  void flushPendingSessionSave(2000)
    .catch(() => undefined)
    .finally(() => {
      window.location.reload();
    });
  return true;
}

/**
 * 청크 로드 실패라면 새 배포를 받아오도록 새로고침을 예약하고 true를 반환한다.
 * 청크 실패가 아니거나 이미 복구 시도를 소진했다면 false를 반환한다.
 */
export function recoverFromChunkLoadError(error: unknown): boolean {
  if (!isChunkLoadError(error)) return false;
  const scheduled = reloadOnceForFreshChunks(error);
  if (!scheduled) {
    // 자동 새로고침 횟수를 소진한 경우에도 원인을 남긴다 (이전에는 무로그로 묻혔다).
    recordDiagnostic('chunk-load-exhausted', describeDiagnosticError(error));
    console.warn(
      '[chunk-recovery] 청크 로드 실패를 감지했지만 자동 새로고침 횟수를 소진했습니다. 수동 새로고침이 필요합니다:',
      error
    );
  }
  return scheduled;
}

/** 앱 부트스트랩 전에 한 번 호출해 동적 import 실패를 전역에서 감지한다. */
export function installChunkLoadRecovery(): void {
  if (typeof window === 'undefined') return;

  // 오래된 자동 새로고침 기록을 지워, 정상적으로 쓰이던 탭이 다음 배포에서도 복구되게 한다.
  // 재로드 직후라면 기록을 남겨 연속 실패 시 무한 새로고침에 빠지지 않도록 한다.
  try {
    const lastReloadAt = Number(window.sessionStorage.getItem(RELOAD_STORAGE_KEY) || 0);
    if (Number.isFinite(lastReloadAt) && Date.now() - lastReloadAt > RECOVERY_RESET_MS) {
      window.sessionStorage.removeItem(ATTEMPT_STORAGE_KEY);
      window.sessionStorage.removeItem(RELOAD_STORAGE_KEY);
    }
  } catch {
    // sessionStorage가 막힌 환경에서는 자동 복구도 동작하지 않으므로 무시한다.
  }

  // Vite가 프리로드/동적 import 실패 시 보내는 이벤트. payload에는 원래 오류가 담긴다.
  // 복구 새로고침을 예약했다면 defaultPrevented로 Vite의 재throw를 막아
  // React.lazy까지 에러가 전파되지 않게 한다. (새로고침 전 깜빡임 방지)
  window.addEventListener('vite:preloadError', (event) => {
    const payload = (event as Event & { payload?: unknown }).payload;
    if (recoverFromChunkLoadError(payload)) {
      event.preventDefault();
    }
  });

  // 이벤트를 놓친 브라우저·경로를 위한 안전망. 동적 import 실패일 때만 반응한다.
  window.addEventListener('unhandledrejection', (event) => {
    if (recoverFromChunkLoadError(event.reason)) {
      event.preventDefault();
    }
  });
}
