import type { SearchResult } from '@shared/types';
import { useEffect, useRef, useState } from 'react';
import { api, errorMessage } from '../api';
import { difficultyLabel, navigate } from '../utils';
import { SearchIcon } from './Icons';

export function SearchPalette({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<SearchResult[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    setQuery('');
    setResults([]);
    setError(null);
    setActive(0);
    window.setTimeout(() => inputRef.current?.focus(), 30);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const trimmed = query.trim();
    if (trimmed.length < 2) {
      setResults([]);
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    const timer = window.setTimeout(() => {
      api
        .search(trimmed)
        .then((response) => {
          if (cancelled) return;
          setResults(response.results);
          setActive(0);
          setError(null);
        })
        .catch((caught) => {
          if (!cancelled) setError(errorMessage(caught));
        })
        .finally(() => {
          if (!cancelled) setLoading(false);
        });
    }, 220);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [query, open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
      }
      if (event.key === 'ArrowDown') {
        event.preventDefault();
        setActive((current) => Math.min(current + 1, Math.max(0, results.length - 1)));
      }
      if (event.key === 'ArrowUp') {
        event.preventDefault();
        setActive((current) => Math.max(0, current - 1));
      }
      if (event.key === 'Enter' && results[active]) {
        event.preventDefault();
        navigate(`/read/${encodeURIComponent(results[active].atomId)}`);
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, results, active, onClose]);

  if (!open) return null;

  return (
    <div className="palette-backdrop" onMouseDown={onClose}>
      <dialog
        open
        className="palette"
        aria-modal="true"
        aria-label="지식 검색"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <div className="palette-input-row">
          <SearchIcon className="palette-icon" />
          <input
            ref={inputRef}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="개념을 검색해 보세요. 예: MVCC, Event Loop, Raft, epoll"
            aria-label="지식 검색어"
          />
          <kbd>ESC</kbd>
        </div>

        <div className="palette-results">
          {loading && <div className="palette-hint">찾는 중이에요…</div>}
          {!loading && error && <div className="palette-hint palette-error">{error}</div>}
          {!loading && !error && query.trim().length < 2 && (
            <div className="palette-hint">
              두 글자 이상 입력하면 FTS5 색인에서 바로 찾아요. <kbd>↑</kbd> <kbd>↓</kbd> 이동,{' '}
              <kbd>Enter</kbd> 열기
            </div>
          )}
          {!loading && !error && query.trim().length >= 2 && results.length === 0 && (
            <div className="palette-hint">일치하는 개념이 없어요. 다른 용어로 시도해 보세요.</div>
          )}
          {results.map((result, index) => (
            <button
              key={result.atomId}
              type="button"
              className={`palette-item ${index === active ? 'is-active' : ''}`}
              onMouseEnter={() => setActive(index)}
              onClick={() => {
                navigate(`/read/${encodeURIComponent(result.atomId)}`);
                onClose();
              }}
            >
              <span className="palette-item-main">
                <strong>{result.title}</strong>
                <span>{result.elevatorPitch}</span>
              </span>
              <span className="palette-item-meta">
                <span className="tag">{result.domain.split('-')[0]}</span>
                <span>{difficultyLabel(2)}</span>
              </span>
            </button>
          ))}
        </div>
      </dialog>
    </div>
  );
}
