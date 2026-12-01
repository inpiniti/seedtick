import { useEffect, useRef, useState } from 'react';
import {
  buildGrid,
  buildTranscript,
  collectObstacles,
  collectSceneryObstacles,
  createParticles,
  createPenguin,
  currentStep,
  findNearestWalkable,
  findPath,
  getAnimalLabel,
  getSpeciesGait,
  pruneFootprints,
  reconcilePenguin,
  renderScene,
  resolveActors,
  resolvePalette,
  setDestination,
  stepDurationMs,
  stepParticles,
  stepPenguin,
  type AnchorId,
  type Footprint,
  type LineStep,
  type NavGrid,
  type Palette,
  type Ping,
  type Rect,
  type Sceneplay,
  type SnowParticle,
  type StageAgent,
  type Vec2,
} from '@seedtick/dialogue-engine';

interface DialogueStageProps {
  play: Sceneplay;
  dark: boolean;
}

const TAU = Math.PI * 2;
const MIN_SEPARATION = 30;
const MAX_FOOTPRINTS_PER_AGENT = 18;
const MAX_VISIBLE_BUBBLES = 5;
const BUBBLE_OPACITIES = [1, 0.82, 0.64, 0.46, 0.3];
const NPC_SPEED_SCALE = 0.78;

/** BEAT의 앵커를 스테이지 로컬 좌표로 바꾼다. 기존 설원 소품과 겹치지 않는 하단부를 쓴다. */
function anchorPosition(anchor: AnchorId, width: number, height: number, index: number, total: number): Vec2 {
  switch (anchor) {
    case 'left':
      return { x: width * 0.26, y: height * 0.67 };
    case 'right':
      return { x: width * 0.74, y: height * 0.67 };
    case 'front':
      return { x: width * 0.5, y: height * 0.81 };
    case 'back':
      return { x: width * 0.5, y: height * 0.5 };
    case 'spread': {
      const angle = (index / Math.max(total, 1)) * TAU - Math.PI / 2;
      return {
        x: width * 0.5 + Math.cos(angle) * width * 0.28,
        y: height * 0.61 + Math.sin(angle) * height * 0.15,
      };
    }
    case 'gather':
    case 'center':
    default:
      return {
        x: width * 0.5 + (index - (total - 1) / 2) * 32,
        y: height * 0.69 + (index % 2) * 7,
      };
  }
}

function refreshBubbleOpacities(agents: StageAgent[]): void {
  const speaking = agents
    .filter((agent) => agent.bubble)
    .sort((a, b) => (b.bubble?.bornAt ?? 0) - (a.bubble?.bornAt ?? 0));
  speaking.forEach((agent, index) => {
    if (!agent.bubble) return;
    if (index >= MAX_VISIBLE_BUBBLES) {
      agent.bubble = undefined;
      return;
    }
    agent.bubble = { ...agent.bubble, opacity: BUBBLE_OPACITIES[index] ?? 0.3 };
  });
}

export function DialogueStage({ play, dark }: DialogueStageProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const remeasureRef = useRef<() => void>(() => undefined);
  const resetRef = useRef<() => void>(() => undefined);
  const pausedRef = useRef(false);
  const [cursor, setCursor] = useState(0);
  const [ended, setEnded] = useState(false);
  const [paused, setPaused] = useState(false);
  const [beatText, setBeatText] = useState('');
  const [transcript, setTranscript] = useState<LineStep[]>([]);
  const [showTranscript, setShowTranscript] = useState(false);
  const allLines = buildTranscript(play);
  const paletteRef = useRef<Palette>(resolvePalette(dark));

  /** 테마만 바꾼다. 장면 재생 상태(커서·배우 위치·대본)는 건드리지 않는다. */
  useEffect(() => {
    paletteRef.current = resolvePalette(dark);
  }, [dark]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const host = hostRef.current;
    if (!canvas || !host) return;
    const ctx = canvas.getContext('2d', { alpha: true });
    if (!ctx) return;

    const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
    const cast = Array.from(new Set(Object.values(play.roles)));
    const agentsRef: { current: StageAgent[] } = { current: [] };
    const gridRef: { current: NavGrid | null } = { current: null };
    const footprintsRef = new Map<number, Footprint[]>();
    const particlesRef: SnowParticle[] = createParticles(800, 500);
    const pingRef: { current: Ping | null } = { current: null };
    const domObstaclesRef: { current: Rect[] } = { current: [] };
    const previewRef: { current: Rect | null } = { current: null };
    const sizeRef = { width: 0, height: 0 };
    const selectedRef = { species: cast[0] };

    const cursorRef = { value: 0 };
    const endedRef = { value: false };
    pausedRef.current = false;
    let nextStepAt = 0;

    setCursor(0);
    setEnded(false);
    setPaused(false);
    setBeatText('');
    setTranscript([]);

    /** 캔버스·격자·배우 위치를 다시 계산한다. (리사이즈·패널 토글 시 호출) */
    const remeasure = (): void => {
      const rect = host.getBoundingClientRect();
      if (rect.width < 1 || rect.height < 1) return;
      const { width, height } = rect;
      const previous = sizeRef;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      const domObstacles = collectObstacles(host, rect);
      // 기존 엔진의 해빙 웅덩이 소품을 무대 중앙 뒤쪽에 배치한다. (새 오브젝트 추가 없음)
      const preview: Rect = {
        left: width * 0.35,
        top: height * 0.11,
        right: width * 0.65,
        bottom: height * 0.3,
      };
      const scenery = collectSceneryObstacles(width, height, preview, domObstacles);
      const grid = buildGrid(width, height, [...domObstacles, ...scenery]);
      sizeRef.width = width;
      sizeRef.height = height;
      gridRef.current = grid;
      domObstaclesRef.current = domObstacles;
      previewRef.current = preview;

      if (agentsRef.current.length === 0) {
        const now = performance.now();
        agentsRef.current = cast.map((species, index) => {
          const raw = anchorPosition('spread', width, height, index, cast.length);
          const point = findNearestWalkable(grid, raw);
          const physics = createPenguin(point.x, point.y, now);
          physics.heading = Math.PI / 2;
          // 대본이 정한 블로킹만 지킨다. 자동 배회로 장면이 흐트러지지 않게 한다.
          physics.nextWanderAt = Number.POSITIVE_INFINITY;
          return {
            id: index,
            species,
            physics,
            isWandering: false,
            nextWanderAt: Number.POSITIVE_INFINITY,
            wanderGoal: null,
          };
        });
        particlesRef.splice(0, particlesRef.length, ...createParticles(width, height));
      } else {
        for (const agent of agentsRef.current) reconcilePenguin(agent.physics, grid);
        if (previous.width > 0 && previous.height > 0) {
          for (const particle of particlesRef) {
            particle.x = (particle.x / previous.width) * width;
            particle.y = (particle.y / previous.height) * height;
          }
        }
      }
    };
    remeasureRef.current = remeasure;
    remeasure();

    const observer = new ResizeObserver(() => remeasure());
    observer.observe(host);

    const moveActors = (actor: string, anchor: AnchorId): void => {
      const grid = gridRef.current;
      if (!grid) return;
      const targets = resolveActors(play, actor);
      const now = performance.now();
      agentsRef.current
        .filter((agent) => targets.includes(agent.species))
        .forEach((agent, index) => {
          const raw = anchorPosition(anchor, grid.width, grid.height, index, Math.max(targets.length, 1));
          const goal = findNearestWalkable(grid, raw);
          const waypoints = findPath(grid, { x: agent.physics.x, y: agent.physics.y }, goal);
          if (waypoints.length === 0) return;
          setDestination(agent.physics, waypoints, goal, now);
          agent.physics.nextWanderAt = Number.POSITIVE_INFINITY;
          agent.isWandering = false;
        });
      pingRef.current = {
        x: anchorPosition(anchor, grid.width, grid.height, 0, Math.max(targets.length, 1)).x,
        y: anchorPosition(anchor, grid.width, grid.height, 0, Math.max(targets.length, 1)).y,
        bornAt: now,
      };
    };

    const reset = (): void => {
      cursorRef.value = 0;
      endedRef.value = false;
      pausedRef.current = false;
      nextStepAt = 0;
      pingRef.current = null;
      for (const agent of agentsRef.current) agent.bubble = undefined;
      footprintsRef.clear();
      setCursor(0);
      setEnded(false);
      setPaused(false);
      setBeatText('');
      setTranscript([]);
    };
    resetRef.current = reset;

    /** 현재 칸을 적용하고 다음 칸의 시작 시각을 예약한다. */
    const applyStep = (now: number): void => {
      const step = currentStep(play, { cursor: cursorRef.value, ended: endedRef.value, paused: false });
      if (!step) {
        endedRef.value = true;
        setEnded(true);
        const lead = agentsRef.current[0];
        if (lead) {
          lead.bubble = {
            text: play.summary,
            header: '정리',
            bornAt: now,
            durationMs: 6100,
            persistent: true,
          };
          refreshBubbleOpacities(agentsRef.current);
        }
        return;
      }

      if (step.kind === 'line') {
        const target =
          agentsRef.current.find((agent) => agent.species === step.speaker) ?? agentsRef.current[0];
        if (target) {
          target.bubble = {
            text: step.text,
            header: `${step.role} · ${getAnimalLabel(step.speaker, 'ko')}`,
            bornAt: now,
            durationMs: stepDurationMs(step),
            persistent: true,
          };
          selectedRef.species = step.speaker;
          refreshBubbleOpacities(agentsRef.current);
        }
        setBeatText('');
        setTranscript((previous) => [...previous, step].slice(-24));
      } else {
        moveActors(step.actor, step.anchor);
        setBeatText(step.text);
      }

      cursorRef.value += 1;
      setCursor(cursorRef.value);
      nextStepAt = now + stepDurationMs(step);
    };

    let raf = 0;
    let running = false;
    let last = 0;

    const frame = (timestamp: number): void => {
      if (!running) return;
      raf = requestAnimationFrame(frame);
      if (document.hidden) {
        running = false;
        cancelAnimationFrame(raf);
        return;
      }
      if (last === 0) last = timestamp;
      const dt = Math.min(Math.max((timestamp - last) / 1000, 0), 0.05);
      last = timestamp;
      const grid = gridRef.current;
      if (!grid) return;
      const now = performance.now();

      if (!pausedRef.current && !endedRef.value && now >= nextStepAt) applyStep(now);

      const agents = agentsRef.current;
      for (const agent of agents) {
        const separation: Vec2 = { x: 0, y: 0 };
        for (const other of agents) {
          if (other === agent) continue;
          let dx = agent.physics.x - other.physics.x;
          let dy = agent.physics.y - other.physics.y;
          let distance = Math.hypot(dx, dy);
          if (distance < MIN_SEPARATION) {
            if (distance < 0.001) {
              const angle = ((agent.id - other.id + cast.length) % cast.length) * (TAU / Math.max(cast.length, 1));
              dx = Math.cos(angle);
              dy = Math.sin(angle);
              distance = 1;
            }
            const push = (1 - distance / MIN_SEPARATION) * 90;
            separation.x += (dx / distance) * push;
            separation.y += (dy / distance) * push;
          }
        }
        const fresh = stepPenguin(
          agent.physics,
          dt,
          now,
          grid,
          getSpeciesGait(agent.species),
          separation,
          NPC_SPEED_SCALE
        );
        const list = footprintsRef.get(agent.id) ?? [];
        list.push(...fresh);
        while (list.length > MAX_FOOTPRINTS_PER_AGENT) list.shift();
        pruneFootprints(list, now);
        footprintsRef.set(agent.id, list);
      }

      stepParticles(particlesRef, dt, grid.width, grid.height, reducedMotion);
      if (pingRef.current && now - pingRef.current.bornAt > 450) pingRef.current = null;

      renderScene(ctx, {
        width: grid.width,
        height: grid.height,
        now,
        agents,
        footprints: Array.from(footprintsRef.values()).flat(),
        particles: particlesRef,
        ping: pingRef.current,
        palette: paletteRef.current,
        reducedMotion,
        selectedSpecies: selectedRef.species,
        obstacles: domObstaclesRef.current,
        previewRect: previewRef.current,
      });
    };

    const onVisibility = (): void => {
      if (!document.hidden && !running) {
        last = 0;
        running = true;
        raf = requestAnimationFrame(frame);
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    running = true;
    raf = requestAnimationFrame(frame);

    return () => {
      running = false;
      cancelAnimationFrame(raf);
      observer.disconnect();
      document.removeEventListener('visibilitychange', onVisibility);
    };
    // 장면이 바뀔 때만 무대를 다시 세운다. 다크모드는 위 effect에서 팔레트만 갱신한다.
  }, [play]);

  useEffect(() => {
    pausedRef.current = paused;
  }, [paused]);
  useEffect(() => {
    remeasureRef.current();
  }, [showTranscript]);

  const stepIndex = Math.min(cursor, Math.max(play.steps.length - 1, 0));
  const progress = play.steps.length === 0 ? 0 : Math.round((cursor / play.steps.length) * 100);

  return (
    <div className="dt-stage" ref={hostRef}>
      <canvas className="dt-canvas" ref={canvasRef} aria-hidden="true" />

      <div className="dt-scene-banner">
        <div className="dt-eyebrow">{play.place || '기록된 장면'} · {play.time || '시간 미상'}</div>
        <h2 className="dt-title">{play.title}</h2>
        <p className="dt-notice">{play.notice}</p>
      </div>

      {beatText && !ended ? <div className="dt-beat">{beatText}</div> : null}

      <div className="dt-source">
        <span className="dt-source-label">근거</span>
        <span>{play.source}</span>
      </div>

      <div className="dt-controls">
        <button
          type="button"
          className="dt-button dt-button-ghost"
          onClick={() => {
            resetRef.current();
          }}
        >
          처음부터
        </button>
        <button
          type="button"
          className="dt-button dt-button-primary"
          onClick={() => setPaused((value) => !value)}
          disabled={ended}
        >
          {paused ? '이어서 보기' : '잠시 멈춤'}
        </button>
        <button
          type="button"
          className="dt-button dt-button-ghost"
          onClick={() => setShowTranscript((value) => !value)}
        >
          {showTranscript ? '대화 기록 닫기' : '대화 기록'}
        </button>
        <div className="dt-progress" aria-label={`재생 진행 ${progress}%`}>
          <div className="dt-progress-fill" style={{ width: `${progress}%` }} />
        </div>
      </div>

      {showTranscript ? (
        <aside className="dt-transcript">
          <div className="dt-transcript-head">
            대화 기록 <span>{allLines.length}개 발언</span>
          </div>
          <ol>
            {allLines.map((line, index) => (
              <li
                key={`${line.role}-${index}`}
                className={index < transcript.length ? 'dt-line-seen' : 'dt-line-pending'}
              >
                <strong>{line.role}</strong>
                <span>{line.text}</span>
              </li>
            ))}
          </ol>
          <div className="dt-transcript-source">근거: {play.source}</div>
        </aside>
      ) : null}

      <div className="dt-step-counter" aria-live="polite">
        {ended ? '장면 끝' : `${stepIndex + 1} / ${play.steps.length}`}
      </div>
    </div>
  );
}
