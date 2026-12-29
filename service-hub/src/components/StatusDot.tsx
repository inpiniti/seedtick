import { describeStatus, type HealthStatus, type StatusState } from '../status';

interface StatusProps {
  status?: HealthStatus;
  state: StatusState;
  className?: string;
}

export function StatusDot({ status, state, className = '' }: StatusProps) {
  const info = describeStatus(status, state);
  return (
    <span
      className={`status-dot tone-${info.tone} ${className}`.trim()}
      role="img"
      aria-label={`상태: ${info.label}`}
      title={`상태: ${info.label}`}
    />
  );
}

export function StatusPill({ status, state, className = '' }: StatusProps) {
  const info = describeStatus(status, state);
  return (
    <span className={`status-pill tone-${info.tone} ${className}`.trim()}>
      <span className={`status-dot tone-${info.tone}`} aria-hidden="true" />
      <span>{info.label}</span>
    </span>
  );
}
