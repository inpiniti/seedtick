import type { DashboardData } from '@shared/types';
import { useEffect, useState } from 'react';
import { api } from './api';
import {
  BookIcon,
  FlameIcon,
  HomeIcon,
  MenuIcon,
  MoonIcon,
  PulseIcon,
  SearchIcon,
  SettingsIcon,
  SunIcon,
} from './components/Icons';
import { SearchPalette } from './components/SearchPalette';
import { ToastProvider } from './components/Toast';
import { ClinicPage } from './pages/ClinicPage';
import { DashboardPage } from './pages/DashboardPage';
import { DrillPage } from './pages/DrillPage';
import { KnowledgePage } from './pages/KnowledgePage';
import { SettingsPage } from './pages/SettingsPage';
import { TutorPage } from './pages/TutorPage';
import { navigate, useRoute } from './utils';

type ThemeChoice = 'auto' | 'light' | 'dark';

const NAV = [
  { path: '/', label: '홈', icon: HomeIcon },
  { path: '/kb', label: '지식 백과', icon: BookIcon, shortcut: 'Ctrl K' },
  { path: '/clinic', label: '취약 클리닉', icon: PulseIcon },
  { path: '/settings', label: '설정', icon: SettingsIcon },
];

function resolveTheme(choice: ThemeChoice): 'light' | 'dark' {
  if (choice === 'light' || choice === 'dark') return choice;
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

export function App() {
  const route = useRoute();
  const [searchOpen, setSearchOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [theme, setTheme] = useState<ThemeChoice>(
    () => (window.localStorage.getItem('kd-theme') as ThemeChoice | null) ?? 'auto'
  );
  const [dashboard, setDashboard] = useState<DashboardData | null>(null);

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

  // biome-ignore lint/correctness/useExhaustiveDependencies: 경로가 바뀔 때마다 메뉴를 닫고 맨 위로 스크롤한다.
  useEffect(() => {
    setMenuOpen(false);
    window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
  }, [route.path]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: 화면 이동 시 대시보드 요약을 새로 가져온다.
  useEffect(() => {
    api
      .dashboard()
      .then(setDashboard)
      .catch(() => setDashboard(null));
  }, [route.path]);

  const cycleTheme = () => {
    const next: ThemeChoice = theme === 'auto' ? 'light' : theme === 'light' ? 'dark' : 'auto';
    setTheme(next);
    window.localStorage.setItem('kd-theme', next);
  };

  const isActive = (path: string) =>
    path === '/' ? route.path === '/' : route.path.startsWith(path);

  const parts = route.parts;
  let content: React.ReactNode;
  if (parts.length === 0) content = <DashboardPage />;
  else if (parts[0] === 'drill') content = <DrillPage search={route.query.toString()} />;
  else if (parts[0] === 'tutor' && parts[1])
    content = <TutorPage sessionId={decodeURIComponent(parts[1])} />;
  else if (parts[0] === 'kb')
    content = <KnowledgePage atomId={parts[1] ? decodeURIComponent(parts[1]) : undefined} />;
  else if (parts[0] === 'clinic') content = <ClinicPage />;
  else if (parts[0] === 'settings') content = <SettingsPage />;
  else content = <DashboardPage />;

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
                <em>이해할 때까지 훈련하는 지식 드릴</em>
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
                    onClick={() => navigate(item.path)}
                  >
                    <Icon width={17} height={17} />
                    <span>{item.label}</span>
                    {item.path === '/clinic' && dashboard && dashboard.leechCount > 0 && (
                      <span className="nav-badge">{dashboard.leechCount}</span>
                    )}
                    {item.path === '/kb' && <kbd>{item.shortcut}</kbd>}
                  </button>
                );
              })}
            </nav>

            <div className="header-actions">
              <button
                type="button"
                className="icon-btn"
                onClick={() => setSearchOpen(true)}
                aria-label="지식 검색"
                title="지식 검색 (Ctrl+K)"
              >
                <SearchIcon />
              </button>
              <button
                type="button"
                className="icon-btn"
                onClick={cycleTheme}
                aria-label={`테마: ${theme}`}
                title={`테마: ${theme === 'auto' ? '시스템' : theme === 'light' ? '라이트' : '다크'}`}
              >
                <ThemeIcon />
              </button>
              <button
                type="button"
                className="icon-btn menu-btn"
                onClick={() => setMenuOpen((current) => !current)}
                aria-label="메뉴 열기"
                aria-expanded={menuOpen}
              >
                <MenuIcon />
              </button>
            </div>
          </div>

          {menuOpen && (
            <nav className="mobile-nav" aria-label="모바일 메뉴">
              {NAV.map((item) => {
                const Icon = item.icon;
                return (
                  <button
                    key={item.path}
                    type="button"
                    className={`mobile-nav-link ${isActive(item.path) ? 'is-active' : ''}`}
                    onClick={() => navigate(item.path)}
                  >
                    <Icon width={18} height={18} /> {item.label}
                  </button>
                );
              })}
            </nav>
          )}
        </header>

        <main className="main-content">{content}</main>

        <footer className="site-footer">
          <span>Knowledge Drill · local-first · FSRS v6 · 10개 지식 레포 원문 근거</span>
          <span>LLM은 선택이에요. 없어도 템플릿 문제와 규칙 기반 채점으로 동작해요.</span>
        </footer>
      </div>

      <SearchPalette open={searchOpen} onClose={() => setSearchOpen(false)} />
    </ToastProvider>
  );
}
