import type { ReactNode } from 'react';
import { RefreshIcon } from './Icons';

const SKELETON_WIDTHS = [100, 92, 84, 76, 68, 60];

export function Skeleton({ rows = 3 }: { rows?: number }) {
  return (
    <div className="skeleton-stack" aria-label="불러오는 중">
      {SKELETON_WIDTHS.slice(0, Math.min(rows, SKELETON_WIDTHS.length)).map((width, index) => (
        <div
          key={width}
          className="skeleton"
          style={{ width: `${width}%`, height: index === 0 ? 28 : 16 }}
        />
      ))}
    </div>
  );
}

export function EmptyState({
  title,
  description,
  action,
  icon,
}: {
  title: string;
  description: string;
  action?: ReactNode;
  icon?: ReactNode;
}) {
  return (
    <div className="empty-state">
      {icon && <div className="empty-icon">{icon}</div>}
      <h3>{title}</h3>
      <p>{description}</p>
      {action}
    </div>
  );
}

export function ErrorBanner({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div className="error-banner" role="alert">
      <span>{message}</span>
      {onRetry && (
        <button type="button" className="btn btn-ghost btn-sm" onClick={onRetry}>
          <RefreshIcon width={16} height={16} /> 다시 시도
        </button>
      )}
    </div>
  );
}

export function Stat({
  label,
  value,
  hint,
  tone = 'default',
}: {
  label: string;
  value: string | number;
  hint?: string;
  tone?: 'default' | 'accent' | 'success' | 'danger' | 'warning';
}) {
  return (
    <div className={`stat stat-${tone}`}>
      <span className="stat-label">{label}</span>
      <strong className="stat-value">{value}</strong>
      {hint && <span className="stat-hint">{hint}</span>}
    </div>
  );
}

export function SectionHeader({
  title,
  subtitle,
  action,
}: {
  title: string;
  subtitle?: string;
  action?: ReactNode;
}) {
  return (
    <div className="section-head">
      <div>
        <h2>{title}</h2>
        {subtitle && <p>{subtitle}</p>}
      </div>
      {action}
    </div>
  );
}

export function Bar({
  value,
  tone = 'accent',
}: {
  value: number | null;
  tone?: 'accent' | 'success' | 'warning' | 'danger';
}) {
  const width = value == null ? 0 : Math.max(2, Math.min(100, value * 100));
  return (
    <div className={`bar bar-${tone}`} role="presentation">
      <span style={{ width: `${width}%` }} />
    </div>
  );
}
