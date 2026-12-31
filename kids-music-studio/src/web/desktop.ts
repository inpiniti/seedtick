// Tauri 데스크탑 환경 감지 및 네이티브 명령 래퍼.
// 브라우저(개발용 dev:web)에서는 아무 동작도 하지 않고 데스크탑(Tauri)에서만 동작한다.

type InvokeFn = <T = unknown>(cmd: string, args?: Record<string, unknown>) => Promise<T>;

interface TauriWindow extends Window {
  __TAURI_INTERNALS__?: { invoke: InvokeFn };
}

export class DesktopUnavailableError extends Error {
  constructor() {
    super('데스크탑 앱에서만 사용할 수 있어요.');
    this.name = 'DesktopUnavailableError';
  }
}

function tauriInvoke(): InvokeFn | null {
  if (typeof window === 'undefined') return null;
  const w = window as TauriWindow;
  return w.__TAURI_INTERNALS__?.invoke ?? null;
}

function errorMessage(error: unknown, fallback: string): string {
  if (typeof error === 'string' && error.trim()) return error;
  if (error instanceof Error && error.message.trim()) return error.message;
  if (error && typeof error === 'object' && 'message' in error) {
    const message = (error as { message?: unknown }).message;
    if (typeof message === 'string' && message.trim()) return message;
  }
  return fallback;
}

export function isDesktopApp(): boolean {
  return tauriInvoke() !== null;
}

/** Tauri IPC를 호출한다. 실패하면 Rust가 돌려준 오류 메시지를 그대로 전파한다. */
async function invoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  if (typeof window === 'undefined') throw new DesktopUnavailableError();
  const internals = (window as TauriWindow).__TAURI_INTERNALS__;
  if (!internals?.invoke) throw new DesktopUnavailableError();
  try {
    return await internals.invoke<T>(cmd, args);
  } catch (error) {
    throw new Error(errorMessage(error, '앱 요청을 처리하지 못했어요.'));
  }
}

/** 데이터 폴더(data/)를 탐색기/파인더로 연다. 브라우저에서는 false를 돌려준다. */
export async function openDataDir(): Promise<boolean> {
  if (!isDesktopApp()) return false;
  await invoke<null>('open_data_dir');
  return true;
}

/** 프로젝트의 outputs 폴더(완성된 MP4·썸네일)를 탐색기/파인더로 연다. 브라우저에서는 false를 돌려준다. */
export async function openOutputsDir(projectId: string): Promise<boolean> {
  if (!isDesktopApp()) return false;
  await invoke<null>('open_outputs_dir', { projectId });
  return true;
}

/**
 * 완성된 MP4를 저장 대화상자로 저장한다.
 * 사용자가 취소하면 null, 저장하면 선택한 경로를 돌려주고 실패하면 오류를 던진다.
 */
export async function saveOutputFile(
  projectId: string,
  fileName: string,
  suggestedName: string
): Promise<string | null> {
  if (!isDesktopApp()) return null;
  const saved = await invoke<string | null>('save_output_file', { projectId, fileName, suggestedName });
  return typeof saved === 'string' && saved.length > 0 ? saved : null;
}
