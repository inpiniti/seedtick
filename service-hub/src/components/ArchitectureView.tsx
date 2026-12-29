import { useCallback, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { ArrowUpRight, X } from 'lucide-react';
import {
  CONNECTIONS,
  CONNECTION_KIND_META,
  connectionsFor,
  type Connection,
} from '../data/connections';
import {
  RUNTIME_META,
  SERVICE_BY_ID,
  TIER_META,
  type Service,
  type Tier,
} from '../data/services';
import { SERVICE_ICONS } from '../icons';
import type { StatusMap, StatusState } from '../status';
import { StatusDot, StatusPill } from './StatusDot';

interface ArchitectureViewProps {
  statuses: StatusMap | null;
  statusState: StatusState;
  selectedId: string | null;
  onSelect: (serviceId: string | null) => void;
  onOpenDetail: (serviceId: string) => void;
}

interface EdgePath {
  key: string;
  d: string;
  kind: Connection['kind'];
  active: boolean;
  dim: boolean;
  midX: number;
  midY: number;
  label: string;
}

interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
  cx: number;
  cy: number;
}

const TIERS: Tier[] = [0, 1, 2, 3];
const ANCHOR_GAP = 7;

function isTracked(serviceId: string, statuses: StatusMap | null, statusState: StatusState): boolean {
  if (statusState === 'loading') return true;
  if (statusState !== 'ready') return false;
  return Boolean(statuses?.[serviceId]);
}

export function ArchitectureView({
  statuses,
  statusState,
  selectedId,
  onSelect,
  onOpenDetail,
}: ArchitectureViewProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const nodeRefs = useRef(new Map<string, HTMLButtonElement>());
  const [edges, setEdges] = useState<EdgePath[]>([]);

  const diagramServices = useMemo(
    () => Object.values(SERVICE_BY_ID).filter((service) => service.diagram),
    [],
  );

  const layers = useMemo(
    () =>
      TIERS.map((tier) => ({
        tier,
        nodes: diagramServices.filter((service) => service.tier === tier),
      })).filter((layer) => layer.nodes.length > 0),
    [diagramServices],
  );

  const neighborIds = useMemo(() => {
    const ids = new Set<string>();
    if (!selectedId) return ids;
    for (const conn of connectionsFor(selectedId)) {
      ids.add(conn.from === selectedId ? conn.to : conn.from);
    }
    return ids;
  }, [selectedId]);

  const selectedService = selectedId ? SERVICE_BY_ID[selectedId] : undefined;

  const recompute = useCallback(() => {
    const container = containerRef.current;
    if (!container) return;
    const containerRect = container.getBoundingClientRect();
    const boxes = new Map<string, Box>();

    nodeRefs.current.forEach((el, id) => {
      const rect = el.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) return;
      const left = rect.left - containerRect.left;
      const top = rect.top - containerRect.top;
      boxes.set(id, {
        left,
        top,
        right: left + rect.width,
        bottom: top + rect.height,
        cx: left + rect.width / 2,
        cy: top + rect.height / 2,
      });
    });

    const next: EdgePath[] = [];
    for (const conn of CONNECTIONS) {
      const a = boxes.get(conn.from);
      const b = boxes.get(conn.to);
      if (!a || !b) continue;

      let sx: number;
      let sy: number;
      let ex: number;
      let ey: number;
      let c1x: number;
      let c1y: number;
      let c2x: number;
      let c2y: number;

      if (a.right + 4 < b.left) {
        // 왼쪽 → 오른쪽
        sx = a.right + ANCHOR_GAP;
        sy = a.cy;
        ex = b.left - ANCHOR_GAP;
        ey = b.cy;
        const dx = Math.max(26, Math.min(110, (ex - sx) * 0.5));
        c1x = sx + dx;
        c1y = sy;
        c2x = ex - dx;
        c2y = ey;
      } else if (b.right + 4 < a.left) {
        // 오른쪽 → 왼쪽
        sx = a.left - ANCHOR_GAP;
        sy = a.cy;
        ex = b.right + ANCHOR_GAP;
        ey = b.cy;
        const dx = Math.max(26, Math.min(110, (sx - ex) * 0.5));
        c1x = sx - dx;
        c1y = sy;
        c2x = ex + dx;
        c2y = ey;
      } else if (a.bottom <= b.top) {
        // 위 → 아래
        sx = a.cx;
        sy = a.bottom + ANCHOR_GAP;
        ex = b.cx;
        ey = b.top - ANCHOR_GAP;
        const dy = Math.max(22, Math.min(80, (ey - sy) * 0.5));
        c1x = sx;
        c1y = sy + dy;
        c2x = ex;
        c2y = ey - dy;
      } else {
        // 아래 → 위
        sx = a.cx;
        sy = a.top - ANCHOR_GAP;
        ex = b.cx;
        ey = b.bottom + ANCHOR_GAP;
        const dy = Math.max(22, Math.min(80, (sy - ey) * 0.5));
        c1x = sx;
        c1y = sy - dy;
        c2x = ex;
        c2y = ey + dy;
      }

      const d = `M ${sx.toFixed(1)} ${sy.toFixed(1)} C ${c1x.toFixed(1)} ${c1y.toFixed(1)}, ${c2x.toFixed(1)} ${c2y.toFixed(1)}, ${ex.toFixed(1)} ${ey.toFixed(1)}`;
      const midX = (sx + 3 * c1x + 3 * c2x + ex) / 8;
      const midY = (sy + 3 * c1y + 3 * c2y + ey) / 8;
      const active = selectedId !== null && (conn.from === selectedId || conn.to === selectedId);

      next.push({
        key: `${conn.from}->${conn.to}`,
        d,
        kind: conn.kind,
        active,
        dim: selectedId !== null && !active,
        midX,
        midY,
        label: conn.label,
      });
    }
    setEdges(next);
  }, [selectedId]);

  useLayoutEffect(() => {
    recompute();
    const container = containerRef.current;
    if (!container) return;
    const observer = new ResizeObserver(() => recompute());
    observer.observe(container);
    nodeRefs.current.forEach((el) => observer.observe(el));
    const raf = requestAnimationFrame(recompute);
    window.addEventListener('resize', recompute);
    const handleFonts = () => recompute();
    document.fonts?.ready.then(handleFonts).catch(() => undefined);
    return () => {
      cancelAnimationFrame(raf);
      observer.disconnect();
      window.removeEventListener('resize', recompute);
    };
  }, [recompute]);

  const registerNode = (id: string) => (el: HTMLButtonElement | null) => {
    if (el) nodeRefs.current.set(id, el);
    else nodeRefs.current.delete(id);
  };

  return (
    <section className="arch" aria-label="서비스 아키텍처 맵">
      <div className="arch-main">
        <div className="arch-toolbar">
          <div className="arch-legend" aria-label="연결 종류 범례">
            {(Object.keys(CONNECTION_KIND_META) as Connection['kind'][]).map((kind) => (
              <span key={kind} className="legend-item">
                <span
                  className="legend-line"
                  style={{ backgroundColor: CONNECTION_KIND_META[kind].color }}
                  aria-hidden="true"
                />
                {CONNECTION_KIND_META[kind].label}
              </span>
            ))}
          </div>
          <p className="arch-hint">노드를 누르면 연결된 경로만 강조돼요.</p>
        </div>

        <div className="arch-canvas">
          <div className="arch-canvas-inner" ref={containerRef}>
            <svg className="arch-edges" aria-hidden="true" focusable="false">
              {edges.map((edge) => (
                <path
                  key={edge.key}
                  d={edge.d}
                  className={`edge-path ${edge.active ? 'is-active' : ''} ${edge.dim ? 'is-dim' : ''}`}
                  style={{ stroke: CONNECTION_KIND_META[edge.kind].color }}
                />
              ))}
            </svg>

            {edges
              .filter((edge) => edge.active)
              .map((edge) => (
                <span
                  key={`label-${edge.key}`}
                  className="edge-label"
                  style={{ left: edge.midX, top: edge.midY, borderColor: CONNECTION_KIND_META[edge.kind].color }}
                >
                  {edge.label}
                </span>
              ))}

            <div className="arch-layers">
              {layers.map((layer, index) => {
                const meta = TIER_META[layer.tier];
                return (
                  <div key={layer.tier} className="arch-layer">
                    <header className="layer-head">
                      <span className="layer-step" aria-hidden="true">
                        {index + 1}
                      </span>
                      <div>
                        <h2>{meta.label}</h2>
                        <p>{meta.hint}</p>
                      </div>
                    </header>
                    <div className={`layer-grid ${layer.tier === 0 ? 'is-wide' : ''}`}>
                      {layer.nodes.map((service) => (
                        <ArchNode
                          key={service.id}
                          service={service}
                          selected={selectedId === service.id}
                          dimmed={selectedId !== null && selectedId !== service.id && !neighborIds.has(service.id)}
                          showStatus={
                            !service.stopped && isTracked(service.id, statuses, statusState)
                          }
                          statuses={statuses}
                          statusState={statusState}
                          registerRef={registerNode(service.id)}
                          onSelect={() => onSelect(selectedId === service.id ? null : service.id)}
                        />
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>

      <aside className="arch-panel" aria-live="polite">
        {selectedService ? (
          <div className="panel-card" style={{ '--accent': selectedService.accent } as CSSProperties}>
            <div className="panel-head">
              <span className="panel-icon" aria-hidden="true">
                {(() => {
                  const Icon = SERVICE_ICONS[selectedService.icon];
                  return <Icon size={22} strokeWidth={1.9} />;
                })()}
              </span>
              <div className="panel-title">
                <h2>{selectedService.name}</h2>
                <p>{selectedService.role}</p>
              </div>
              <button
                type="button"
                className="icon-button"
                onClick={() => onSelect(null)}
                aria-label="선택 해제"
                title="선택 해제"
              >
                <X size={16} aria-hidden="true" />
              </button>
            </div>

            <div className="panel-meta">
              <span className="runtime-badge">{RUNTIME_META[selectedService.runtime].short}</span>
              {selectedService.stopped ? (
                <span className="stopped-pill">중지됨</span>
              ) : (
                isTracked(selectedService.id, statuses, statusState) && (
                  <StatusPill status={statuses?.[selectedService.id]} state={statusState} />
                )
              )}
            </div>

            <p className="panel-desc">{selectedService.description}</p>

            <div className="panel-actions">
              <button type="button" className="btn btn-primary" onClick={() => onOpenDetail(selectedService.id)}>
                상세 정보 열기
              </button>
              {selectedService.url && (
                <a
                  className="btn btn-secondary"
                  href={selectedService.url}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  서비스 열기
                  <ArrowUpRight size={15} aria-hidden="true" />
                </a>
              )}
            </div>

            <ConnectionList currentId={selectedService.id} onSelect={onSelect} />
          </div>
        ) : (
          <div className="panel-card">
            <div className="panel-head">
              <div className="panel-title">
                <h2>연결 한눈에 보기</h2>
                <p>노드를 선택하면 연결된 경로만 강조돼요.</p>
              </div>
            </div>
            <div className="conn-list" role="list">
              {CONNECTIONS.map((conn) => {
                const from = SERVICE_BY_ID[conn.from];
                const to = SERVICE_BY_ID[conn.to];
                if (!from || !to) return null;
                return (
                  <button
                    key={`${conn.from}->${conn.to}`}
                    type="button"
                    className="conn-row"
                    role="listitem"
                    onClick={() => onSelect(conn.from)}
                  >
                    <span
                      className="conn-kind-dot"
                      style={{ backgroundColor: CONNECTION_KIND_META[conn.kind].color }}
                      aria-hidden="true"
                    />
                    <span className="conn-route">
                      {from.name} <span aria-hidden="true">→</span> {to.name}
                    </span>
                    <span className="conn-label">{conn.label}</span>
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </aside>
    </section>
  );
}

interface ArchNodeProps {
  service: Service;
  selected: boolean;
  dimmed: boolean;
  showStatus: boolean;
  statuses: StatusMap | null;
  statusState: StatusState;
  registerRef: (el: HTMLButtonElement | null) => void;
  onSelect: () => void;
}

function ArchNode({
  service,
  selected,
  dimmed,
  showStatus,
  statuses,
  statusState,
  registerRef,
  onSelect,
}: ArchNodeProps) {
  const Icon = SERVICE_ICONS[service.icon];
  const status = statuses?.[service.id];
  return (
    <button
      type="button"
      ref={registerRef}
      className={`arch-node ${selected ? 'is-selected' : ''} ${dimmed ? 'is-dimmed' : ''}`}
      style={{ '--accent': service.accent } as CSSProperties}
      aria-pressed={selected}
      onClick={onSelect}
    >
      <span className="arch-node-icon" aria-hidden="true">
        <Icon size={16} strokeWidth={2} />
      </span>
      <span className="arch-node-text">
        <span className="arch-node-name">{service.name}</span>
        <span className="arch-node-role">{service.role}</span>
      </span>
      {showStatus && <StatusDot status={status} state={statusState} className="arch-node-dot" />}
      {service.stopped && <span className="arch-node-stop">중지</span>}
    </button>
  );
}

function ConnectionList({
  currentId,
  onSelect,
}: {
  currentId: string;
  onSelect: (serviceId: string) => void;
}) {
  const connections = connectionsFor(currentId);
  if (connections.length === 0) {
    return <p className="panel-empty">이 서비스에는 표시된 연결이 없어요.</p>;
  }
  return (
    <div className="panel-section">
      <h3>연결된 서비스</h3>
      <div className="conn-list" role="list">
        {connections.map((conn) => {
          const outgoing = conn.from === currentId;
          const neighborId = outgoing ? conn.to : conn.from;
          const neighbor = SERVICE_BY_ID[neighborId];
          if (!neighbor) return null;
          return (
            <button
              key={`${conn.from}->${conn.to}`}
              type="button"
              className="conn-row"
              role="listitem"
              onClick={() => onSelect(neighborId)}
            >
              <span
                className="conn-kind-dot"
                style={{ backgroundColor: CONNECTION_KIND_META[conn.kind].color }}
                aria-hidden="true"
              />
              <span className="conn-route">
                <span aria-hidden="true">{outgoing ? '→' : '←'}</span> {neighbor.name}
              </span>
              <span className="conn-label">{conn.label}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
