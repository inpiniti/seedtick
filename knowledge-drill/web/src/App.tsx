import { useEffect, useState } from 'react';
import {
  BookIcon,
  FlameIcon,
  MoonIcon,
  SearchIcon,
  SettingsIcon,
  SunIcon,
} from './components/Icons';
import { SearchPalette } from './components/SearchPalette';
import { ToastProvider } from './components/Toast';
import { KnowledgePage } from './pages/KnowledgePage';
import { SettingsPage } from './pages/SettingsPage';
import { navigate, useRoute } from './utils';

type ThemeChoice = 'auto' | 'light' | 'dark';

const NAV = [{ path: '/kb', label: '지식 백과', icon: BookIcon }];

function resolveTheme(choice: ThemeChoice): 'light' | 'dark' {
  if (choice === 'light' || choice === 'dark') return choice;
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

export function App() {
  const route = useRoute();
  const [searchOpen, setSearchOpen] = useState(false);
  const [theme, setTheme] = useState<ThemeChoice>(
    () => (window.localStorage.getItem('kd-theme') as ThemeChoice | null) ?? 'dark'
  );

  useEffect(() => {
    const apply = () => {
      const resolved = resolveTheme(theme);
      document.documentElement.dataset.theme = resolved;
      document.documentElement.style.colorScheme = resolved;
    };
    apply();
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    media.addEventListener('change', apply);
    return () => media.removeEventListener('change', apply);
  }, [theme]);

  useEffect(() => {
    const onTheme = (event: Event) => {
      const choice = (event as CustomEvent<ThemeChoice>).detail;
      if (choice) setTheme(choice);
    };
    window.addEventListener('kd:theme', onTheme);
    return () => window.removeEventListener('kd:theme', onTheme);
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setSearchOpen((current) => !current);
      }
    };
    const onSearch = () => setSearchOpen(true);
    window.addEventListener('keydown', onKey);
    window.addEventListener('kd:search', onSearch);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('kd:search', onSearch);
    };
  }, []);

  // 예전 경로(/drill, /clinic, /dashboard, /tutor, /read/:id 등)는 지식 백과로 보낸다.
  useEffect(() => {
    const [first, second] = route.parts;
    if (!first || first === 'kb' || first === 'settings') return;
    if (first === 'read' && second) {
      navigate(`/kb/${second}`);
      return;
    }
    navigate('/kb');
  }, [route]);

  const cycleTheme = () => {
    const next: ThemeChoice = theme === 'dark' ? 'light' : theme === 'light' ? 'auto' : 'dark';
    setTheme(next);
    window.localStorage.setItem('kd-theme', next);
  };

  const isActive = (path: string) =>
    path === '/kb'
      ? route.path === '/' ||
        route.path === '/kb' ||
        route.path.startsWith('/kb/') ||
        route.path.startsWith('/read/')
      : route.path === path || route.path.startsWith(`${path}/`);

  const parts = route.parts;
  let content: React.ReactNode;
  if (parts[0] === 'settings') content = <SettingsPage />;
  else if (parts[0] === 'kb' || parts[0] === 'read')
    content = <KnowledgePage atomId={parts[1] ? decodeURIComponent(parts[1]) : undefined} />;
  else content = <KnowledgePage />;

  const ThemeIcon = theme === 'dark' ? MoonIcon : theme === 'light' ? SunIcon : FlameIcon;

  return (
    <ToastProvider>
      <div className="app-shell">
        <header className="site-header">
          <div className="header-inner">
            <button
              type="button"
              className="brand"
              onClick={() => navigate('/')}
              aria-label="Knowledge Drill 홈"
            >
              <span className="brand-mark">K</span>
              <span className="brand-text">
                Knowledge Drill
                <em>원문 근거가 붙은 개발 지식 백과</em>
              </span>
            </button>

            <nav className="nav" aria-label="주 메뉴">
              {NAV.map((item) => {
                const Icon = item.icon;
                const active = isActive(item.path);
                return (
                  <button
                    key={item.path}
                    type="button"
                    className={`nav-link ${active ? 'is-active' : ''}`}
                    aria-label={item.label}
                    aria-current={active ? 'page' : undefined}
                    onClick={() => navigate(item.path)}
                  >
                    <Icon width={15} height={15} />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </nav>

            <div className="header-actions">
              <button
                type="button"
                className="top-search"
                onClick={() => setSearchOpen(true)}
                aria-label="지식 검색"
                title="지식 검색 (Ctrl+K)"
              >
                <SearchIcon width={15} height={15} />
                <span className="top-search-label">검색</span>
                <kbd>Ctrl K</kbd>
              </button>
              <button
                type="button"
                className="icon-btn"
                onClick={cycleTheme}
                aria-label={`테마: ${theme}`}
                title={`테마: ${theme === 'auto' ? '시스템' : theme === 'light' ? '라이트' : '다크'}`}
              >
                <ThemeIcon width={18} height={18} />
              </button>
              <button
                type="button"
                className={`icon-btn ${isActive('/settings') ? 'is-active' : ''}`}
                onClick={() => navigate('/settings')}
                aria-label="설정"
                aria-current={isActive('/settings') ? 'page' : undefined}
                title="설정"
              >
                <SettingsIcon width={18} height={18} />
              </button>
            </div>
          </div>
        </header>

        <main className="main-content">{content}</main>
      </div>

      <SearchPalette open={searchOpen} onClose={() => setSearchOpen(false)} />
    </ToastProvider>
  );
}
