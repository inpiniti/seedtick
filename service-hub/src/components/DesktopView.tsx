import type { CSSProperties } from 'react';
import { Search, X } from 'lucide-react';
import {
  CATEGORY_META,
  CATEGORY_ORDER,
  RUNTIME_META,
  SERVICE_BY_ID,
  type Category,
  type Service,
} from '../data/services';
import { SERVICE_ICONS } from '../icons';
import type { StatusMap, StatusState } from '../status';
import { StatusDot } from './StatusDot';

export type CategoryFilter = Category | 'all';

interface DesktopViewProps {
  query: string;
  category: CategoryFilter;
  statuses: StatusMap | null;
  statusState: StatusState;
  onQueryChange: (value: string) => void;
  onCategoryChange: (value: CategoryFilter) => void;
  onSelect: (serviceId: string) => void;
}

function matchesQuery(service: Service, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  const haystack = [
    service.name,
    service.role,
    service.description,
    service.repoPath ?? '',
    ...service.stack,
    ...service.tags,
  ]
    .join(' ')
    .toLowerCase();
  return q.split(/\s+/).every((token) => haystack.includes(token));
}

export function DesktopView({
  query,
  category,
  statuses,
  statusState,
  onQueryChange,
  onCategoryChange,
  onSelect,
}: DesktopViewProps) {
  const allServices = Object.values(SERVICE_BY_ID).filter((s) => s.kind === 'service');
  const counts = Object.fromEntries(
    CATEGORY_ORDER.map((c) => [c, allServices.filter((s) => s.category === c).length]),
  ) as Record<Category, number>;

  const filtered = allServices.filter(
    (s) => (category === 'all' || s.category === category) && matchesQuery(s, query),
  );
  const sections = CATEGORY_ORDER.map((c) => ({
    category: c,
    items: filtered.filter((s) => s.category === c),
  })).filter((section) => section.items.length > 0);

  return (
    <section className="desktop" aria-label="서비스 바탕화면">
      <div className="desktop-intro">
        <div>
          <h1>바탕화면</h1>
          <p>아이콘을 누르면 서비스 정보와 연결된 아키텍처를 확인할 수 있어요.</p>
        </div>
        <span className="desktop-count">
          서비스 <strong>{allServices.length}</strong>개
        </span>
      </div>

      <div className="desktop-toolbar">
        <label className="search-field">
          <Search size={17} aria-hidden="true" />
          <span className="sr-only">서비스 검색</span>
          <input
            type="search"
            value={query}
            onChange={(e) => onQueryChange(e.target.value)}
            placeholder="서비스·스택·태그 검색 (예: 영상, gateway)"
            autoComplete="off"
          />
          {query && (
            <button
              type="button"
              className="search-clear"
              onClick={() => onQueryChange('')}
              aria-label="검색어 지우기"
            >
              <X size={15} aria-hidden="true" />
            </button>
          )}
        </label>

        <div className="filter-chips" role="group" aria-label="카테고리 필터">
          <button
            type="button"
            className={`chip ${category === 'all' ? 'is-active' : ''}`}
            aria-pressed={category === 'all'}
            onClick={() => onCategoryChange('all')}
          >
            전체 <span className="chip-count">{allServices.length}</span>
          </button>
          {CATEGORY_ORDER.map((c) => (
            <button
              key={c}
              type="button"
              className={`chip ${category === c ? 'is-active' : ''}`}
              aria-pressed={category === c}
              onClick={() => onCategoryChange(c)}
            >
              {CATEGORY_META[c].label} <span className="chip-count">{counts[c]}</span>
            </button>
          ))}
        </div>
      </div>

      {sections.length === 0 ? (
        <div className="empty-state" role="status">
          <p className="empty-title">조건에 맞는 서비스가 없어요.</p>
          <p className="empty-desc">다른 검색어를 입력하거나 필터를 초기화해 보세요.</p>
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => {
              onQueryChange('');
              onCategoryChange('all');
            }}
          >
            검색·필터 초기화
          </button>
        </div>
      ) : (
        sections.map((section) => {
          const meta = CATEGORY_META[section.category];
          return (
            <section key={section.category} className="desktop-section" aria-labelledby={`section-${section.category}`}>
              <header className="section-head">
                <div>
                  <h2 id={`section-${section.category}`}>{meta.label}</h2>
                  <p>{meta.description}</p>
                </div>
                <span className="section-count">{section.items.length}개</span>
              </header>
              <ul className="tile-grid">
                {section.items.map((service) => {
                  const Icon = SERVICE_ICONS[service.icon];
                  const tracked =
                    !service.stopped &&
                    (statusState === 'loading' ||
                      (statusState === 'ready' && Boolean(statuses?.[service.id])));
                  return (
                    <li key={service.id}>
                      <button
                        type="button"
                        className="tile"
                        style={{ '--accent': service.accent } as CSSProperties}
                        onClick={() => onSelect(service.id)}
                      >
                        <span className="tile-icon" aria-hidden="true">
                          <Icon size={26} strokeWidth={1.9} />
                        </span>
                        <span className="tile-body">
                          <span className="tile-name">{service.name}</span>
                          <span className="tile-role">{service.role}</span>
                        </span>
                        <span className="tile-meta">
                          <span className="runtime-badge">{RUNTIME_META[service.runtime].short}</span>
                          {service.stopped ? (
                            <span className="stopped-pill">중지됨</span>
                          ) : tracked ? (
                            <StatusDot status={statuses?.[service.id]} state={statusState} />
                          ) : null}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </section>
          );
        })
      )}
    </section>
  );
}
