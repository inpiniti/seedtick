// Tauri 데스크탑 환경 감지 및 네이티브 명령 래퍼.
// 브라우저(개발용 dev:web)에서는 아무 동작도 하지 않고 데스크탑(Tauri)에서만 동작한다.

type InvokeFn = <T = unknown>(cmd: string, args?: Record<string, unknown>) => Promise<T>;

interface TauriWindow extends Window {
  __TAURI_INTERNALS__?: { invoke: InvokeFn };
}

export function isDesktopApp(): boolean {
  const w = window as TauriWindow;
  return Boolean(w.__TAURI_INTERNALS__?.invoke);
}

async function invoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T | null> {
  const w = window as TauriWindow;
  if (!w.__TAURI_INTERNALS__?.invoke) return null;
  try {
    return await w.__TAURI_INTERNALS__.invoke<T>(cmd, args);
  } catch {
    return null;
  }
}

/** 데이터 폴더(data/)를 탐색기/파인더로 연다 */
export async function openDataDir(): Promise<boolean> {
  return (await invoke('open_data_dir')) !== null;
}

/** 프로젝트의 outputs 폴더(완성된 MP4·썸네일)를 탐색기/파인더로 연다 */
export async function openOutputsDir(projectId: string): Promise<boolean> {
  return (await invoke('open_outputs_dir', { projectId })) !== null;
}
