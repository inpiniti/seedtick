// services/reloadDiagnostics.ts - 예기치 않은 새로고침/종료의 원인을 추적하는 지속 진단 로그.
//
// 배경: 새로고침이 발생하면 콘솔도 함께 비워져 원인 파악이 불가능했다. 특히 배포 후
// 만료된 청크를 물고 있는 탭에서는 chunkLoadRecovery가 window.location.reload()를
// 조용히 호출해 "버튼을 눌렀더니 새로고침됐다"로만 보였다(silent reload).
// 이 서비스는 콘솔 대신 localStorage 링 버퍼에 마지막 이벤트들을 남겨, 새로고침 후에도
// 부팅 시점에 재생(replay)할 수 있게 한다.
//
// 저장 범위(개인정보 배제): 이벤트 타입, 클릭 대상의 태그/라벨/텍스트(60자 절단),
// 오류 메시지, 네비게이션 타입, 힙 사용량(지원 브라우저만). 입력값 자체는 저장하지 않는다.

const STORAGE_KEY = 'penguincut_reload_diagnostics_v1';
const MAX_EVENTS = 80;
const MAX_DETAIL_CHARS = 300;

export interface ReloadDiagnosticEvent {
  at: string;
  type: string;
  detail?: string;
}

let memoryEvents: ReloadDiagnosticEvent[] = [];
let installed = false;
let lastClickDetail: string | null = null;

function truncate(text: string, max = MAX_DETAIL_CHARS): string {
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

function readStoredEvents(): ReloadDiagnosticEvent[] {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return memoryEvents;
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return memoryEvents;
    return parsed.filter(
      (e): e is ReloadDiagnosticEvent =>
        typeof e === 'object' && e !== null && typeof (e as ReloadDiagnosticEvent).type === 'string'
    );
  } catch {
    return memoryEvents;
  }
}

function persistEvents(events: ReloadDiagnosticEvent[]): void {
  memoryEvents = events;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(events));
  } catch {
    // 프라이빗 모드/쿼터 초과 환경에서는 메모리 사본만 유지한다.
  }
}

export function describeDiagnosticError(error: unknown): string {
  if (error instanceof Error) return truncate(`${error.name}: ${error.message}`);
  return truncate(String(error ?? 'unknown error'));
}

function describeElement(el: Element): string {
  const tag = el.tagName.toLowerCase();
  const typeAttr = el.getAttribute('type');
  const id = el.id ? `#${el.id}` : '';
  const className =
    typeof el.className === 'string' && el.className.trim()
      ? `.${el.className.trim().split(/\s+/).slice(0, 3).join('.')}`
      : '';
  const ariaLabel = el.getAttribute('aria-label')?.trim();
  const text = (el.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 60);
  const label = ariaLabel || text;
  return truncate(
    `${tag}${typeAttr ? `[type=${typeAttr}]` : ''}${id}${className}${label ? ` "${label}"` : ''}`,
    200
  );
}

function heapDetail(): string {
  try {
    const memory = (
      performance as unknown as { memory?: { usedJSHeapSize?: number } }
    ).memory;
    if (typeof memory?.usedJSHeapSize === 'number') {
      return `heap=${Math.round(memory.usedJSHeapSize / 1024 / 1024)}MB`;
    }
  } catch {
    // 무시: 힙 정보는 보조 지표다.
  }
  return 'heap=n/a';
}

function pathOnly(url: string): string {
  try {
    return new URL(url).pathname;
  } catch {
    return url.split('?')[0].split('#')[0];
  }
}

function baseName(url: string): string {
  const path = pathOnly(url);
  const idx = path.lastIndexOf('/');
  return idx >= 0 ? path.slice(idx + 1) : path;
}

export function recordDiagnostic(type: string, detail?: string): ReloadDiagnosticEvent[] {
  if (typeof window === 'undefined') return memoryEvents;
  const event: ReloadDiagnosticEvent = {
    at: new Date().toISOString(),
    type,
    ...(detail ? { detail: truncate(detail) } : {}),
  };
  const next = [...readStoredEvents(), event].slice(-MAX_EVENTS);
  persistEvents(next);
  return next;
}

export function getReloadDiagnostics(): ReloadDiagnosticEvent[] {
  if (typeof window === 'undefined') return memoryEvents;
  return [...readStoredEvents()];
}

export function clearReloadDiagnostics(): void {
  memoryEvents = [];
  try {
    window.localStorage.removeItem(STORAGE_KEY);
  } catch {
    // 무시
  }
}

/**
 * chunkLoadRecovery가 자동 새로고침하기 직전에 원인(오류 + 마지막 클릭)을 남긴다.
 * 이전에는 아무 로그도 남기지 않고 reload()만 호출해 원인 추적이 불가능했다.
 */
export function recordChunkReloadDiagnostic(error: unknown): void {
  recordDiagnostic(
    'chunk-reload',
    `${describeDiagnosticError(error)} | lastClick=${lastClickDetail ?? '(none)'} | ${heapDetail()} | url=${window.location.pathname}`
  );
}

function getNavigationType(): string {
  try {
    const entries = performance.getEntriesByType('navigation');
    const entry = entries[0] as PerformanceNavigationTiming | undefined;
    return entry?.type ?? 'unknown';
  } catch {
    return 'unknown';
  }
}

interface DiagnosticsWindow {
  __penguincutDiagnostics?: () => ReloadDiagnosticEvent[];
  __penguincutDiagnosticsClear?: () => void;
}

/**
 * 앱 부트스트랩 가장 먼저 호출한다 (chunkLoadRecovery보다 먼저 등록해야
 * unhandledrejection을 복구 핸들러보다 먼저 기록할 수 있다).
 */
export function installReloadDiagnostics(): void {
  if (installed || typeof window === 'undefined') return;
  installed = true;

  // --- 부팅 기록 + 이전 탭 종료 흔적 재생 -------------------------------
  const navType = getNavigationType();
  const previousEvents = readStoredEvents();
  const previousLast = previousEvents[previousEvents.length - 1];
  recordDiagnostic(
    'boot',
    `nav=${navType} url=${window.location.pathname} ${heapDetail()}`
  );
  // reload로 시작했거나, 이전 세션이 chunk-reload/pagehide로 끝났다면
  // 콘솔에 이전 기록을 재생해 다음 콘솔 확인 시 원인을 바로 볼 수 있게 한다.
  if (
    navType === 'reload' ||
    previousLast?.type === 'chunk-reload' ||
    previousLast?.type === 'pagehide'
  ) {
    console.warn(
      '[PenguinCut diagnostics] 새로고침/복원이 감지됐습니다. 이전 탭의 마지막 기록:',
      previousEvents.slice(-15)
    );
  }

  // --- 클릭 breadcrumb (capture: React 핸들러보다 먼저 원본 대상 기록) --
  document.addEventListener(
    'click',
    (event) => {
      const target = event.target instanceof Element ? event.target : null;
      const actionable = target?.closest(
        'button, a, [role="button"], input, select, summary'
      );
      if (!actionable) return;
      lastClickDetail = describeElement(actionable);
      recordDiagnostic('click', lastClickDetail);
    },
    { capture: true }
  );

  // --- submit (버블 단계: React 핸들러의 preventDefault 적용 이후 판정) --
  document.addEventListener('submit', (event) => {
    const form = event.target instanceof HTMLFormElement ? event.target : null;
    recordDiagnostic(
      'submit',
      `prevented=${event.defaultPrevented} form=${
        form ? describeElement(form) : '?'
      } action=${form ? pathOnly(form.action) : '?'}`
    );
  });

  // --- 스크립트/스타일 리소스 로드 실패 (동적 import 청크 404 증거) -----
  window.addEventListener(
    'error',
    (event) => {
      const target = (event as ErrorEvent).target;
      if (!(target instanceof Element)) return;
      if (target.tagName !== 'SCRIPT' && target.tagName !== 'LINK') return;
      const url =
        target instanceof HTMLScriptElement
          ? target.src
          : target instanceof HTMLLinkElement
            ? target.href
            : '';
      if (url) recordDiagnostic('resource-error', `${target.tagName} ${baseName(url)}`);
    },
    { capture: true }
  );

  // --- 전역 스크립트 오류 ----------------------------------------------
  window.addEventListener('error', (event) => {
    if (!event.message) return;
    lastClickDetail = lastClickDetail ?? '(none)';
    recordDiagnostic(
      'error',
      `${truncate(event.message, 200)} @ ${event.filename ? baseName(event.filename) : '?'}:${event.lineno ?? '?'} | lastClick=${lastClickDetail}`
    );
  });

  // --- 처리되지 않은 Promise 거부 (동적 import 실패의 흔한 경로) -------
  window.addEventListener('unhandledrejection', (event) => {
    recordDiagnostic(
      'unhandledrejection',
      `${describeDiagnosticError(event.reason)} | lastClick=${lastClickDetail ?? '(none)'}`
    );
  });

  // --- 페이지 이탈/복원 흔적 ------------------------------------------
  window.addEventListener('pagehide', (event) => {
    recordDiagnostic(
      'pagehide',
      `persisted=${event.persisted} visibility=${document.visibilityState} lastClick=${lastClickDetail ?? '(none)'}`
    );
  });
  window.addEventListener('pageshow', (event) => {
    if (event.persisted) {
      recordDiagnostic('pageshow-bfcache', `url=${window.location.pathname}`);
    }
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      recordDiagnostic('hidden', `lastClick=${lastClickDetail ?? '(none)'}`);
    }
  });

  // 콘솔에서 수동 조회/초기화할 수 있게 노출한다.
  const diagWindow = window as unknown as DiagnosticsWindow;
  diagWindow.__penguincutDiagnostics = () => getReloadDiagnostics();
  diagWindow.__penguincutDiagnosticsClear = () => clearReloadDiagnostics();
}
