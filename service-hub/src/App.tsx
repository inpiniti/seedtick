import { useCallback, useEffect, useMemo, useState } from 'react';
import { LayoutGrid, Network } from 'lucide-react';
import { ArchitectureView } from './components/ArchitectureView';
import { AuthControl } from './components/AuthControl';
import { DesktopView, type CategoryFilter } from './components/DesktopView';
import { ServiceDialog } from './components/ServiceDialog';
import { SERVICES, SERVICE_BY_ID } from './data/services';
import { describeStatus, useServiceStatus } from './status';

type View = 'desktop' | 'architecture';

function readInitialView(): View {
  return window.location.hash.replace('#', '') === 'architecture' ? 'architecture' : 'desktop';
}

export function App() {
  const [view, setView] = useState<View>(readInitialView);
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<CategoryFilter>('all');
  const [dialogId, setDialogId] = useState<string | null>(null);
  const [archSelectedId, setArchSelectedId] = useState<string | null>(null);
  const { statuses, state: statusState } = useServiceStatus();

  useEffect(() => {
    const nextHash = view === 'architecture' ? '#architecture' : '';
    if (window.location.hash !== nextHash) {
      window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}${nextHash}`);
    }
  }, [view]);

  useEffect(() => {
    const onHashChange = () => {
      setView(window.location.hash.replace('#', '') === 'architecture' ? 'architecture' : 'desktop');
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  const dialogService = dialogId ? SERVICE_BY_ID[dialogId] : undefined;

  const summary = useMemo(() => {
    const serviceCount = SERVICES.filter((s) => s.kind === 'service').length;
    if (statusState !== 'ready' || !statuses) {
      return { serviceCount, ok: 0, issues: 0, ready: false };
    }
    let ok = 0;
    let issues = 0;
    for (const value of Object.values(statuses)) {
      if (value.ok) ok += 1;
      else issues += 1;
    }
    return { serviceCount, ok, issues, ready: true };
  }, [statuses, statusState]);

  const openDialog = useCallback((id: string) => setDialogId(id), []);
  const handleShowInArchitecture = useCallback((id: string) => {
    setDialogId(null);
    setArchSelectedId(id);
    setView('architecture');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  return (
    <div className="app">
      <header className="topbar">
        <div className="topbar-inner">
          <div className="brand">
            <span className="brand-mark" aria-hidden="true">
              <i />
              <i />
              <i />
              <i />
            </span>
            <div className="brand-text">
              <span className="brand-name">Seedtick Service Hub</span>
              <span className="brand-sub">모든 서비스를 아이콘으로, 그리고 아키텍처로</span>
            </div>
          </div>

          <nav className="view-switch" aria-label="보기 방식">
            <button
              type="button"
              className={view === 'desktop' ? 'is-active' : ''}
              aria-pressed={view === 'desktop'}
              onClick={() => setView('desktop')}
            >
              <LayoutGrid size={16} aria-hidden="true" />
              바탕화면
            </button>
            <button
              type="button"
              className={view === 'architecture' ? 'is-active' : ''}
              aria-pressed={view === 'architecture'}
              onClick={() => setView('architecture')}
            >
              <Network size={16} aria-hidden="true" />
              아키텍처
            </button>
          </nav>

          <div className="status-summary" aria-live="polite">
            <span
              className={`status-dot tone-${describeStatus(undefined, statusState).tone}`}
              aria-hidden="true"
            />
            <span>
              {statusState === 'loading' && '상태 확인 중…'}
              {statusState === 'unavailable' && `서비스 ${summary.serviceCount}개`}
              {statusState === 'ready' &&
                `정상 ${summary.ok}개${summary.issues > 0 ? ` · 점검 ${summary.issues}개` : ''}`}
            </span>
          </div>

          <AuthControl />
        </div>
      </header>

      <main className="app-main">
        {view === 'desktop' ? (
          <DesktopView
            query={query}
            category={category}
            statuses={statuses}
            statusState={statusState}
            onQueryChange={setQuery}
            onCategoryChange={setCategory}
            onSelect={openDialog}
          />
        ) : (
          <ArchitectureView
            statuses={statuses}
            statusState={statusState}
            selectedId={archSelectedId}
            onSelect={setArchSelectedId}
            onOpenDetail={openDialog}
          />
        )}
      </main>

      <footer className="app-footer">
        <p>
          아이콘 타일을 누르면 상세 정보가 열려요. 아키텍처 보기에서 노드를 선택하면 연결된 경로만
          강조돼요.
        </p>
        <p className="app-footer-muted">
          서비스 주소·연결은 <code>src/data/services.ts</code> · <code>src/data/connections.ts</code>
          에서 관리해요.
        </p>
      </footer>

      {dialogService && (
        <ServiceDialog
          key={dialogService.id}
          service={dialogService}
          statuses={statuses}
          statusState={statusState}
          onClose={() => setDialogId(null)}
          onOpenNeighbor={openDialog}
          onShowInArchitecture={handleShowInArchitecture}
        />
      )}
    </div>
  );
}
