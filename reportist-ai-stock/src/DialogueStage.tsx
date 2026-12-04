import { useEffect, useRef, useState } from 'react';
import {
  buildGrid,
  buildTranscript,
  collectObstacles,
  collectSceneryObstacles,
  createParticles,
  createPenguin,
  currentStep,
  computeSeparation,
  findNearestWalkable,
  findPath,
  getAnimalLabel,
  getSpeciesGait,
  pruneFootprints,
  reconcilePenguin,
  renderScene,
  resolveActorRoles,
  resolvePalette,
  setDestination,
  setFocus,
  stepDurationMs,
  stepParticles,
  stepPenguin,
  withAgentObstacles,
  type AnchorId,
  type AnimalSpecies,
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
  expectedSteps?: number;
}

const TAU = Math.PI * 2;
const MIN_SEPARATION = 30;
const MAX_FOOTPRINTS_PER_AGENT = 18;
// 대화 기록은 아래 패널에 남기고, 무대에는 지금 말하는 사람의 풍선만 둔다.
const MAX_VISIBLE_BUBBLES = 1;
const BUBBLE_OPACITIES = [1];
const NPC_SPEED_SCALE = 0.78;
/** 개체끼리 밀리는 정도. 무대 지시를 방해하지 않게 약하게 둔다. */
const SEP_PUSH = 60;
/** 무대 지시 후 다음 대사로 넘어가기 전에 배우가 자리를 잡을 때까지 기다리는 상한. */
const MAX_ARRIVAL_WAIT_MS = 5000;
/** 순차 재생 큐: 한 칸을 적용한 뒤 최소 이 시간은 다음 칸으로 넘어가지 않는다. */
const LINE_HOLD_MS = 4200;
const BEAT_HOLD_MS = 900;
const SETTLE_SPEED = 3;
/** 다른 배우를 피해 돌아갈 최소 여백. 좁은 무대에서 경로가 끊기지 않게 18px로 둔다. */
const AGENT_CLEARANCE = 18;

/** BEAT의 앵커를 스테이지 로컬 좌표로 바꾼다. 기존 설원 소품과 겹치지 않는 하단부를 쓴다. */
function anchorPosition(anchor: AnchorId, width: number, height: number, index: number, total: number): Vec2 {
  const gap = Math.min(44, (width * 0.72) / Math.max(total, 1));
  const rowShift = (index % 2) * 14 - 7;
  switch (anchor) {
    case 'left':
      return { x: width * 0.26, y: height * 0.67 + rowShift };
    case 'right':
      return { x: width * 0.74, y: height * 0.67 + rowShift };
    case 'front':
      return { x: width * 0.5 + (index - (total - 1) / 2) * gap, y: height * 0.8 + (index % 2) * 10 };
    case 'back':
      return { x: width * 0.5 + (index - (total - 1) / 2) * gap, y: height * 0.5 + (index % 2) * 10 };
    case 'spread': {
      const angle = (index / Math.max(total, 1)) * TAU - Math.PI / 2;
      const radiusX = total > 14 ? 0.34 : 0.28;
      const radiusY = total > 14 ? 0.17 : 0.15;
      return {
        x: width * 0.5 + Math.cos(angle) * width * radiusX,
        y: height * 0.61 + Math.sin(angle) * height * radiusY,
      };
    }
    case 'gather':
    case 'center':
    default:
      return {
        x: width * 0.5 + (index - (total - 1) / 2) * gap,
        y: height * 0.68 + (index % 2) * 10,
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

export function DialogueStage({ play, dark, expectedSteps = 24 }: DialogueStageProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const expectedStepsRef = useRef(expectedSteps);
  expectedStepsRef.current = expectedSteps;
  const resetRef = useRef<() => void>(() => undefined);
  const pausedRef = useRef(false);
  const [cursor, setCursor] = useState(0);
  const [ended, setEnded] = useState(false);
  const [paused, setPaused] = useState(false);
  const [beatText, setBeatText] = useState('');
  const [transcript, setTranscript] = useState<LineStep[]>([]);
  const [showTranscript, setShowTranscript] = useState(false);
  /** 라이브 릴레이: 역할이 바뀔 때만 배우를 다시 세운다. (12명 고정이라 릴레이 중엔 변하지 않는다) */
  const rolesKey = JSON.stringify(play.roles);
  const playRef = useRef(play);
  playRef.current = play;
  const applyStepRef = useRef<(now: number) => void>(() => undefined);
  const appliedStepsRef = useRef(0);
  const resetStageRef = useRef<() => void>(() => undefined);
  const finishRef = useRef<() => void>(() => undefined);
  /** 새 단계가 도착했을 때 대기 중인 무대 루프를 깨우는 함수. */
  const kickRef = useRef<() => void>(() => undefined);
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
    /** 역할 이름 → 동물 배우. unique species가 아니라 역할마다 배우를 하나 둔다. */
    const cast = Object.entries(playRef.current.roles);
    const agentsRef: { current: StageAgent[] } = { current: [] };
    const gridRef: { current: NavGrid | null } = { current: null };
    const footprintsRef = new Map<number, Footprint[]>();
    const particlesRef: SnowParticle[] = createParticles(800, 500);
    const pingRef: { current: Ping | null } = { current: null };
    const domObstaclesRef: { current: Rect[] } = { current: [] };
    const previewRef: { current: Rect | null } = { current: null };
    const sizeRef = { width: 0, height: 0 };
    /** 발언 중인 배우만 강조한다. 대사가 없으면 아무도 선택하지 않는다. */
    const selectedRef: { species: AnimalSpecies | null } = { species: null };

    const cursorRef = { value: 0 };
    const endedRef = { value: false };
    /** 0이면 대기 없음. 무대 지시를 적용한 시각 + 최대 대기 시각을 담는다. */
    const arrivalRef = { until: 0 };
    /** 현재 발언 중인 배우 id와 `TO`로 지정된 수신자 id. -1이면 미지정. */
    const speakingRef = { id: -1, addresseeId: -1 };
    pausedRef.current = false;
    // 실시간 릴레이는 새 대사가 도착할 때만 커서를 넘긴다. (자동 줄넘김 없음)
    let nextStepAt = Number.POSITIVE_INFINITY;
    /** 일시정지가 시작된 시각. 재생 재개 시 밀린 시간만큼 타이머를 보정한다. */
    let pausedAt = 0;
    let replayTimer = 0;
    /** '처음부터' 빠른 재생 중에는 RAF가 같은 칸을 중복 적용하지 않는다. */
    let manualReplay = false;

    kickRef.current = () => {
      if (endedRef.value || manualReplay) return;
      if (nextStepAt === Number.POSITIVE_INFINITY) nextStepAt = performance.now();
    };

    appliedStepsRef.current = 0;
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
        agentsRef.current = cast.map(([role, species], index) => {
          const raw = anchorPosition('spread', width, height, index, cast.length);
          const point = findNearestWalkable(grid, raw);
          const physics = createPenguin(point.x, point.y, now);
          physics.heading = Math.PI / 2;
          // 대본이 정한 블로킹만 지킨다. 자동 배회로 장면이 흐트러지지 않게 한다.
          physics.nextWanderAt = Number.POSITIVE_INFINITY;
          return {
            id: index,
            role,
            species,
            physics,
            isWandering: false,
            nextWanderAt: Number.POSITIVE_INFINITY,
            wanderGoal: null,
          };
        });
        particlesRef.splice(0, particlesRef.length, ...createParticles(width, height));
      } else {
        for (const agent of agentsRef.current) {
          reconcilePenguin(agent.physics, grid, performance.now());
        }
        if (previous.width > 0 && previous.height > 0) {
          for (const particle of particlesRef) {
            particle.x = (particle.x / previous.width) * width;
            particle.y = (particle.y / previous.height) * height;
          }
        }
      }
    };
    remeasure();

    // 리사이즈가 연속으로 들어오면 격자 재구축을 한 번으로 모은다.
    let lastMeasureAt = 0;
    let remeasureTimer = 0;
    const observer = new ResizeObserver(() => {
      if (performance.now() - lastMeasureAt < 120) {
        window.clearTimeout(remeasureTimer);
        remeasureTimer = window.setTimeout(() => {
          remeasure();
          lastMeasureAt = performance.now();
        }, 120);
        return;
      }
      remeasure();
      lastMeasureAt = performance.now();
    });
    observer.observe(host);

    /** 이동 지시를 적용하고, 길을 찾지 못한 배우가 있으면 true를 돌려 화면에 알린다. */
    const moveActors = (actor: string, anchor: AnchorId): boolean => {
      const grid = gridRef.current;
      if (!grid) return true;
      const targets = resolveActorRoles(playRef.current, actor);
      const now = performance.now();
      let blocked = false;
      let moved = 0;
      agentsRef.current
        .filter((agent) => targets.includes(agent.role ?? ''))
        .forEach((agent, index) => {
          const raw = anchorPosition(anchor, grid.width, grid.height, index, Math.max(targets.length, 1));
          const goal = findNearestWalkable(grid, raw);
          const from = { x: agent.physics.x, y: agent.physics.y };
          // 다른 배우를 임시 장애물로 두어 경로가 그냥 통과하지 않게 한다.
          const others = agentsRef.current
            .filter((other) => other !== agent)
            .map((other) => ({ x: other.physics.x, y: other.physics.y }));
          const localGrid = withAgentObstacles(grid, others, AGENT_CLEARANCE);
          let waypoints = findPath(localGrid, from, goal);
          if (waypoints.length === 0) waypoints = findPath(grid, from, goal); // 목적지가 붙어 있으면 직통 허용
          if (waypoints.length === 0) {
            blocked = true;
            agent.physics.waypoints.length = 0;
            agent.physics.target = null;
            return;
          }
          const alreadyThere =
            agent.physics.target !== null &&
            agent.physics.waypoints.length === 0 &&
            Math.hypot(agent.physics.target.x - goal.x, agent.physics.target.y - goal.y) < 4;
          if (!alreadyThere) {
            setDestination(agent.physics, waypoints, goal, now);
            agent.physics.nextWanderAt = Number.POSITIVE_INFINITY;
            agent.isWandering = false;
            moved += 1;
          }
        });
      // 다음 칸은 최소 2.2초 후 + 배우가 도착할 때까지(최대 5초) 기다린다.
      arrivalRef.until = moved > 0 ? now + MAX_ARRIVAL_WAIT_MS : 0;
      pingRef.current = {
        x: anchorPosition(anchor, grid.width, grid.height, 0, Math.max(targets.length, 1)).x,
        y: anchorPosition(anchor, grid.width, grid.height, 0, Math.max(targets.length, 1)).y,
        bornAt: now,
      };
      return blocked;
    };

    /** 대화가 끝나면 모두 정면을 다시 바라보게 한다. */
    const clearFocus = (): void => {
      speakingRef.id = -1;
      speakingRef.addresseeId = -1;
      selectedRef.species = null;
      for (const agent of agentsRef.current) setFocus(agent.physics, null);
    };

    /** 배우·발자국·눈을 최초 배치로 되돌린다. 대본 위치까지 함께 리셋한다. */
    const restoreCast = (): void => {
      clearFocus();
      const grid = gridRef.current;
      if (!grid) return;
      const now = performance.now();
      agentsRef.current.forEach((agent, index) => {
        const raw = anchorPosition('spread', grid.width, grid.height, index, agentsRef.current.length);
        const point = findNearestWalkable(grid, raw);
        agent.physics = createPenguin(point.x, point.y, now);
        agent.physics.heading = Math.PI / 2;
        agent.physics.nextWanderAt = Number.POSITIVE_INFINITY;
        agent.isWandering = false;
        agent.nextWanderAt = Number.POSITIVE_INFINITY;
        agent.wanderGoal = null;
        agent.bubble = undefined;
      });
      particlesRef.splice(0, particlesRef.length, ...createParticles(grid.width, grid.height));
    };

    /** 이미 도착한 대본을 처음부터 다시 보여준다. (무대 초기화 버튼) */
    const replayAvailable = (index: number): void => {
      if (!running || index >= playRef.current.steps.length) {
        manualReplay = false;
        kickRef.current();
        return;
      }
      manualReplay = true;
      applyStep(performance.now());
      nextStepAt = Number.POSITIVE_INFINITY;
      replayTimer = window.setTimeout(() => replayAvailable(index + 1), 240);
    };

    const reset = (): void => {
      window.clearTimeout(replayTimer);
      cursorRef.value = 0;
      endedRef.value = false;
      pausedRef.current = false;
      pausedAt = 0;
      nextStepAt = Number.POSITIVE_INFINITY;
      arrivalRef.until = 0;
      pingRef.current = null;
      footprintsRef.clear();
      appliedStepsRef.current = 0;
      restoreCast();
      setCursor(0);
      setEnded(false);
      setPaused(false);
      setBeatText('');
      setTranscript([]);
      replayTimer = window.setTimeout(() => replayAvailable(0), 120);
    };
    resetRef.current = reset;
    resetStageRef.current = reset;

    /** 12명의 바통이 모두 도착하면 요약 풍선을 띄운다. */
    const finish = (now: number): void => {
      if (endedRef.value) return;
      endedRef.value = true;
      arrivalRef.until = 0;
      selectedRef.species = null;
      setEnded(true);
      for (const agent of agentsRef.current) agent.bubble = undefined;
      const lead = agentsRef.current[0];
      if (lead) {
        lead.bubble = {
          text: playRef.current.summary,
          header: '정리',
          bornAt: now,
          durationMs: 6100,
          persistent: true,
        };
        refreshBubbleOpacities(agentsRef.current);
      }
    };
    finishRef.current = () => finish(performance.now());

    /** 현재 칸을 적용한다. 라이브 재생에서는 새 대사가 도착할 때만 호출한다. */
    const applyStep = (now: number): void => {
      const step = currentStep(playRef.current, {
        cursor: cursorRef.value,
        ended: endedRef.value,
        paused: false,
      });
      if (!step) {
        // 아직 오지 않은 대사가 있으면 끝으로 처리하지 않고 기다린다.
        if (playRef.current.steps.length < expectedStepsRef.current) return;
        finish(now);
        return;
      }

      if (step.kind === 'line') {
        arrivalRef.until = 0;
        // 역할을 먼저 찾고, 없으면 같은 동물 배우로 폴백한다. 엉뚱한 배우에게 돌리지 않는다.
        const target =
          agentsRef.current.find((agent) => agent.role === step.role) ??
          agentsRef.current.find((agent) => agent.species === step.speaker);
        if (target) {
          // 새 발언이 시작되면 이전 풍선을 지운다. 대화 기록은 transcript 패널에 남는다.
          for (const agent of agentsRef.current) agent.bubble = undefined;
          target.bubble = {
            text: step.text,
            header: `${step.role} · ${getAnimalLabel(step.speaker, 'ko')}`,
            bornAt: now,
            durationMs: stepDurationMs(step),
            persistent: false,
          };
          selectedRef.species = step.speaker;
          speakingRef.id = target.id;
          speakingRef.addresseeId = step.addressee
            ? (agentsRef.current.find(
                (agent) => agent.role === step.addressee || agent.species === step.addressee
              )?.id ?? -1)
            : -1;
          refreshBubbleOpacities(agentsRef.current);
        }
        setBeatText('');
        setTranscript((previous) => [...previous, step].slice(-40));
      } else {
        clearFocus();
        const blocked = moveActors(step.actor, step.anchor);
        setBeatText(blocked ? `${step.text} · 일부 배우가 이동할 수 없어 장면을 이어갑니다` : step.text);
      }

      cursorRef.value += 1;
      appliedStepsRef.current = cursorRef.value;
      setCursor(cursorRef.value);
      // 여러 칸을 한 틱에 덮어쓰지 않는다. 남은 칸이 있으면 한 마리씩 홀드를 두고 넘어간다.
      nextStepAt =
        manualReplay || cursorRef.value >= playRef.current.steps.length
          ? Number.POSITIVE_INFINITY
          : now + (step.kind === 'line' ? LINE_HOLD_MS : BEAT_HOLD_MS);
    };
    applyStepRef.current = applyStep;

    let raf = 0;
    let running = false;
    let last = 0;

    /** 모든 배우가 목적지에 도착해 거의 멈춘 상태인지. */
    const agentsSettled = (): boolean =>
      agentsRef.current.every(
        (agent) =>
          agent.physics.waypoints.length === 0 &&
          Math.hypot(agent.physics.vx, agent.physics.vy) < SETTLE_SPEED
      );

    /** 정지 중에도 팔레트 변경 등이 반영되도록 같은 장면을 그린다. */
    const draw = (grid: NavGrid, renderNow: number): void => {
      renderScene(ctx, {
        width: grid.width,
        height: grid.height,
        now: renderNow,
        agents: agentsRef.current,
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

      if (pausedRef.current) {
        if (pausedAt === 0) pausedAt = now;
        draw(grid, pausedAt);
        return;
      }
      if (pausedAt > 0) {
        // 정지한 동안 흐른 시간을 모든 시간 기반 상태에서 빼서 자연스럽게 이어간다.
        const gap = now - pausedAt;
        nextStepAt += gap;
        if (arrivalRef.until > 0) arrivalRef.until += gap;
        for (const list of footprintsRef.values()) {
          for (const footprint of list) footprint.bornAt += gap;
        }
        if (pingRef.current) pingRef.current.bornAt += gap;
        for (const agent of agentsRef.current) {
          if (agent.bubble) agent.bubble.bornAt += gap;
        }
        pausedAt = 0;
      }

      if (!manualReplay && !endedRef.value && now >= nextStepAt) {
        // 최소 지시 시간이 지나도 배우가 걷고 있으면 대사를 조금 미룬다.
        const waiting = arrivalRef.until > 0;
        if (!waiting || now >= arrivalRef.until || agentsSettled()) applyStep(now);
      }
      if (
        !manualReplay &&
        !endedRef.value &&
        cursorRef.value >= playRef.current.steps.length &&
        playRef.current.steps.length >= expectedStepsRef.current
      ) {
        finish(now);
      }

      const agents = agentsRef.current;
      if (speakingRef.id >= 0) {
        const speaker = agents.find((agent) => agent.id === speakingRef.id);
        const listeners = speaker ? agents.filter((agent) => agent !== speaker) : [];
        if (speaker) {
          // TO로 수신자를 지정하면 그 사람을, 없으면 가장 가까운 청자를 바라본다.
          const addressed =
            speakingRef.addresseeId >= 0
              ? agents.find((agent) => agent.id === speakingRef.addresseeId)
              : undefined;
          const nearest =
            addressed ??
            listeners.reduce<StageAgent | null>((best, listener) => {
              if (!best) return listener;
              const distance = (agent: StageAgent): number =>
                Math.hypot(agent.physics.x - speaker.physics.x, agent.physics.y - speaker.physics.y);
              return distance(listener) < distance(best) ? listener : best;
            }, null);
          if (nearest) setFocus(speaker.physics, { x: nearest.physics.x, y: nearest.physics.y });
          for (const listener of listeners) {
            setFocus(listener.physics, { x: speaker.physics.x, y: speaker.physics.y });
          }
        }
      }
      for (const agent of agents) {
        // 분리는 자신에게만 적용하는 순수 계산. 이동 중인 배우가 쉬는 배우를 밀지 않는다.
        const separation: Vec2 = computeSeparation(agent, agents, MIN_SEPARATION, SEP_PUSH);
        const fresh = stepPenguin(
          agent.physics,
          dt,
          now,
          grid,
          getSpeciesGait(agent.species),
          separation,
          NPC_SPEED_SCALE,
          false // 대본 재연: 정체 복구가 자동 배회를 다시 켜지 않게 한다
        );
        const list = footprintsRef.get(agent.id) ?? [];
        list.push(...fresh);
        while (list.length > MAX_FOOTPRINTS_PER_AGENT) list.shift();
        pruneFootprints(list, now);
        footprintsRef.set(agent.id, list);
      }

      stepParticles(particlesRef, dt, grid.width, grid.height, reducedMotion);
      if (pingRef.current && now - pingRef.current.bornAt > 450) pingRef.current = null;

      draw(grid, now);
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
      window.clearTimeout(remeasureTimer);
      window.clearTimeout(replayTimer);
      observer.disconnect();
      document.removeEventListener('visibilitychange', onVisibility);
    };
    // 역할이 바뀔 때만 배우·격자를 다시 세운다. 새 대사는 아래 effect가 이어 붙인다.
  }, [rolesKey]);

  /**
   * 새 스텝이 도착하면 무대 루프를 깨운다. 동기 루프로 밀린 칸을 한 틱에 적용하지 않고,
   * 현재 배우가 걸어가 말풍선을 충분히 유지한 뒤 다음 배우가 나가도록 큐처럼 넘긴다.
   */
  useEffect(() => {
    const total = play.steps.length;
    const applied = appliedStepsRef.current;
    if (total === 0) return;
    if (total < applied) {
      resetStageRef.current();
      return;
    }
    if (total === applied) return;
    kickRef.current();
  }, [play.steps.length]);

  useEffect(() => {
    pausedRef.current = paused;
  }, [paused]);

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
