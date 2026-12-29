import { useEffect, useRef, type CSSProperties } from 'react';
import { ArrowUpRight, FolderGit2, Network, Terminal, X } from 'lucide-react';
import { CONNECTION_KIND_META, connectionsFor } from '../data/connections';
import {
  CATEGORY_META,
  RUNTIME_META,
  SERVICE_BY_ID,
  type Service,
} from '../data/services';
import { SERVICE_ICONS } from '../icons';
import type { StatusMap, StatusState } from '../status';
import { StatusPill } from './StatusDot';

interface ServiceDialogProps {
  service: Service;
  statuses: StatusMap | null;
  statusState: StatusState;
  onClose: () => void;
  onOpenNeighbor: (serviceId: string) => void;
  onShowInArchitecture: (serviceId: string) => void;
}

export function ServiceDialog({
  service,
  statuses,
  statusState,
  onClose,
  onOpenNeighbor,
  onShowInArchitecture,
}: ServiceDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const Icon = SERVICE_ICONS[service.icon];
  const connections = connectionsFor(service.id);
  const tracked =
    !service.stopped &&
    (statusState === 'loading' || (statusState === 'ready' && Boolean(statuses?.[service.id])));

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (!dialog.open) dialog.showModal();
    // 언마운트 시 <dialog>가 DOM에서 제거되며 자동으로 닫히므로 close()를 부르지 않는다.
    // (개발 StrictMode의 effect 재실행 때 비동기 close 이벤트가 onClose를 오발동시키는 것을 막는다.)
  }, []);

  return (
    <dialog
      ref={dialogRef}
      className="service-dialog"
      aria-labelledby={`dialog-title-${service.id}`}
      onClose={onClose}
      onClick={(e) => {
        if (e.target === dialogRef.current) onClose();
      }}
    >
      <div className="dialog-inner">
        <button type="button" className="dialog-close" onClick={onClose} aria-label="닫기">
          <X size={18} aria-hidden="true" />
        </button>

        <header className="dialog-head" style={{ '--accent': service.accent } as CSSProperties}>
          <span className="dialog-icon" aria-hidden="true">
            <Icon size={28} strokeWidth={1.85} />
          </span>
          <div className="dialog-titles">
            <p className="dialog-eyebrow">
              {CATEGORY_META[service.category].label} · {RUNTIME_META[service.runtime].label}
            </p>
            <h2 id={`dialog-title-${service.id}`}>{service.name}</h2>
            <p className="dialog-role">{service.role}</p>
          </div>
        </header>

        <div className="dialog-badges">
          {service.stopped ? (
            <span className="stopped-pill">중지됨</span>
          ) : (
            tracked && <StatusPill status={statuses?.[service.id]} state={statusState} />
          )}
          {service.tags.map((tag) => (
            <span key={tag} className="tag">
              #{tag}
            </span>
          ))}
        </div>

        <p className="dialog-desc">{service.description}</p>
        {service.note && <p className="dialog-note">{service.note}</p>}

        <div className="dialog-actions">
          {service.url && (
            <a className="btn btn-primary" href={service.url} target="_blank" rel="noopener noreferrer">
              서비스 열기
              <ArrowUpRight size={15} aria-hidden="true" />
            </a>
          )}
          {service.diagram && (
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => onShowInArchitecture(service.id)}
            >
              <Network size={15} aria-hidden="true" />
              아키텍처에서 보기
            </button>
          )}
        </div>

        <section className="dialog-section" aria-label="기술 스택">
          <h3>기술 스택</h3>
          <ul className="stack-list">
            {service.stack.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        </section>

        <section className="dialog-section" aria-label="연결된 서비스">
          <h3>연결된 서비스</h3>
          {connections.length === 0 ? (
            <p className="muted">공유 아키텍처에 표시된 연결이 없어요.</p>
          ) : (
            <ul className="dialog-connections">
              {connections.map((conn) => {
                const outgoing = conn.from === service.id;
                const neighborId = outgoing ? conn.to : conn.from;
                const neighbor = SERVICE_BY_ID[neighborId];
                if (!neighbor) return null;
                return (
                  <li key={`${conn.from}->${conn.to}`}>
                    <button
                      type="button"
                      className="dialog-conn"
                      onClick={() => onOpenNeighbor(neighborId)}
                    >
                      <span
                        className="conn-kind-dot"
                        style={{ backgroundColor: CONNECTION_KIND_META[conn.kind].color }}
                        aria-hidden="true"
                      />
                      <span className="dialog-conn-main">
                        <span className="dialog-conn-name">
                          <span aria-hidden="true">{outgoing ? '→' : '←'}</span> {neighbor.name}
                        </span>
                        <span className="dialog-conn-label">{conn.label}</span>
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        <section className="dialog-section" aria-label="저장소 정보">
          <h3>저장소 · 실행</h3>
          <dl className="repo-meta">
            {service.repoPath && (
              <div>
                <dt>
                  <FolderGit2 size={14} aria-hidden="true" /> 경로
                </dt>
                <dd>
                  <code>{service.repoPath}/</code>
                </dd>
              </div>
            )}
            {service.localDev && (
              <div>
                <dt>
                  <Terminal size={14} aria-hidden="true" /> 로컬 실행
                </dt>
                <dd>
                  <code>{service.localDev}</code>
                </dd>
              </div>
            )}
          </dl>
        </section>
      </div>
    </dialog>
  );
}
