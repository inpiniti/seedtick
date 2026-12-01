import { ANIMAL_LABELS, ANIMAL_SPECIES, type AnimalSpecies } from './species.ts';

/**
 * 기록된 장면 재연을 위한 파이프 프로토콜.
 *
 * ```
 * TITLE|논어 · 학이편
 * SCENE|큰 나무 아래|봄날 오전
 * ROLE|penguin|공자
 * ROLE|fox|자로
 * LINE|공자|학이시습지 불역열호
 * BEAT|all|gather|제자들이 스승 주위에 모여 앉는다
 * SOURCE|논어 학이편 1
 * SUMMARY|배움과 벗, 그리고 남이 알아주지 않아도 흔들리지 않는 마음.
 * ```
 *
 * 뉴스용 `episode-parser.mjs`와 같은 철학을 쓰되, 목적이 "창작"이 아니라
 * "기록 재연"이므로 `SOURCE`(근거 구절)를 필수로 검증하고, 화자를
 * `ROLE`로 먼저 등록해야 `LINE`이 연결되도록 한다.
 */

/** 배우가 무대 지시로 이동할 수 있는 미리 정해진 자리. */
export const ANCHORS = ['center', 'left', 'right', 'front', 'back', 'spread', 'gather'] as const;
export type AnchorId = (typeof ANCHORS)[number];

export interface BeatStep {
  kind: 'beat';
  /** 'all'이면 출연자 전체. 그 외에는 ROLE 이름 또는 동물 id. */
  actor: string;
  anchor: AnchorId;
  text: string;
}

export interface LineStep {
  kind: 'line';
  speaker: AnimalSpecies;
  role: string;
  text: string;
  /** `TO|역할`로 지정한 대화 상대. 없으면 가장 가까운 청자를 바라본다. */
  addressee?: string;
}

export type SceneStep = BeatStep | LineStep;

export interface Sceneplay {
  title: string;
  /** 원문에 등장하는 장소. 실제 무대는 기존 설원 소품을 그대로 쓴다. */
  place: string;
  time: string;
  /** 역할 이름 → 동물 배우. */
  roles: Record<string, AnimalSpecies>;
  steps: SceneStep[];
  /** 근거가 되는 구절. 화면에 항상 노출한다. */
  source: string;
  summary: string;
  /** 재연임을 밝히는 고정 라벨. */
  notice: string;
}

export const DEFAULT_NOTICE = '기록을 바탕으로 재구성한 가상 대화입니다. 번역과 표현은 원문과 다를 수 있어요.';

const SPECIES_SET = new Set<string>(ANIMAL_SPECIES);

function normalize(value: string): string {
  return value.trim().replace(/\s+/g, ' ').toLowerCase();
}

/** ROLE에 등록된 이름, 동물 id, 동물 한글 이름을 모두 화자로 인식한다. */
function resolveSpeaker(raw: string, roles: Map<string, AnimalSpecies>): AnimalSpecies | null {
  const key = raw.trim();
  const direct = roles.get(key) ?? roles.get(normalize(key));
  if (direct) return direct;
  const lower = normalize(key);
  if (SPECIES_SET.has(lower)) return lower as AnimalSpecies;
  const byLabel = ANIMAL_SPECIES.find((species) => ANIMAL_LABELS[species] === key);
  return byLabel ?? null;
}

function resolveAnchor(raw: string | undefined): AnchorId {
  const value = normalize(raw ?? '');
  return (ANCHORS as readonly string[]).includes(value) ? (value as AnchorId) : 'center';
}

/**
 * 대본 문자열을 Sceneplay로 변환한다. 형식이 어긋난 줄은 무시하고,
 * 최소 요건(제목·역할 2개 이상·대사 2개 이상·근거)을 못 채우면 null.
 */
export function parseSceneplay(raw: string): Sceneplay | null {
  const rows = String(raw ?? '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  let title = '';
  let place = '';
  let time = '';
  let source = '';
  let summary = '';
  /** 바로 뒤 LINE의 수신자. `TO|역할`로 지정한다. */
  let pendingAddressee = '';
  const roleEntries: Array<{ species: AnimalSpecies; role: string }> = [];
  type RawStep =
    | BeatStep
    | { kind: 'pending-line'; speaker: string; text: string; addressee?: string };
  const timeline: Array<{ index: number; step: RawStep }> = [];

  for (const [index, row] of rows.entries()) {
    const [tag, ...rest] = row.split('|');
    const parts = rest.map((part) => part.trim());
    if (!tag) continue;
    switch (tag.toUpperCase()) {
      case 'TITLE':
        title ||= parts[0] ?? '';
        break;
      case 'SCENE':
        place ||= parts[0] ?? '';
        time ||= parts[1] ?? '';
        break;
      case 'ROLE': {
        const species = normalize(parts[0] ?? '');
        const role = parts[1] ?? '';
        if (role && SPECIES_SET.has(species)) {
          roleEntries.push({ species: species as AnimalSpecies, role });
        }
        break;
      }
      case 'SOURCE':
        source ||= parts.join('|').trim();
        break;
      case 'SUMMARY':
        summary ||= parts.join('|').trim();
        break;
      case 'TO':
        pendingAddressee = parts[0] ?? '';
        break;
      case 'BEAT': {
        const actor = parts[0] ?? 'all';
        const text = parts.slice(2).join('|').trim() || parts[1] || '';
        if (text) {
          timeline.push({
            index,
            step: { kind: 'beat', actor, anchor: resolveAnchor(parts[1]), text },
          });
        }
        break;
      }
      case 'LINE': {
        const speaker = parts[0] ?? '';
        const text = parts.slice(1).join('|').trim();
        if (speaker && text) {
          timeline.push({
            index,
            step: {
              kind: 'pending-line',
              speaker,
              text,
              addressee: pendingAddressee || undefined,
            },
          });
          pendingAddressee = '';
        }
        break;
      }
      default:
        // 미래 확장용 태그는 조용히 무시한다. (잘린 출력에서도 완성된 줄은 살린다)
        break;
    }
  }

  if (!title || !source) return null;

  // ROLE은 대본 어디에 있어도 먼저 등록된다. (순서 독립)
  const roles: Record<string, AnimalSpecies> = {};
  const roleLookup = new Map<string, AnimalSpecies>();
  for (const { species, role } of roleEntries) {
    roles[role] = species;
    roleLookup.set(normalize(role), species);
  }
  if (roleLookup.size < 2) return null;

  const steps: SceneStep[] = [];
  for (const item of timeline) {
    if (item.step.kind === 'beat') {
      steps.push(item.step);
      continue;
    }
    const pending = item.step;
    const species = resolveSpeaker(pending.speaker, roleLookup);
    if (!species || !pending.text) continue;
    const role =
      Object.keys(roles).find(
        (name) => roles[name] === species && normalize(name) === normalize(pending.speaker)
      ) ??
      Object.keys(roles).find((name) => roles[name] === species) ??
      ANIMAL_LABELS[species];
    steps.push({
      kind: 'line',
      speaker: species,
      role,
      text: pending.text,
      ...(pending.addressee ? { addressee: pending.addressee } : {}),
    });
  }

  if (steps.filter((step) => step.kind === 'line').length < 2) return null;

  return {
    title,
    place,
    time,
    roles,
    steps,
    source,
    summary: summary || steps.find((s): s is LineStep => s.kind === 'line')?.text || title,
    notice: DEFAULT_NOTICE,
  };
}

/** 한 줄이 화면에 머무는 시간. 대사는 길이와 문장부호에 맞춰, 무대 지시는 짧게 유지한다. */
export function stepDurationMs(step: SceneStep): number {
  if (step.kind === 'beat') return 2200;
  const characters = (step.text.match(/\S/gu) ?? []).length;
  const pauses = (step.text.match(/[,.!?…、，。！？]/gu) ?? []).length * 240;
  return Math.min(10000, Math.max(5000, 3200 + characters * 140 + pauses));
}

/** 대사만 뽑아 대화 기록 패널에 보여줄 형식으로 만든다. */
export function buildTranscript(play: Sceneplay): Array<{ role: string; speaker: AnimalSpecies; text: string }> {
  return play.steps
    .filter((step): step is LineStep => step.kind === 'line')
    .map(({ role, speaker, text }) => ({ role, speaker, text }));
}

/** BEAT의 actor가 가리키는 동물 배우 목록. */
export function resolveActors(play: Sceneplay, actor: string): AnimalSpecies[] {
  if (normalize(actor) === 'all' || !actor) return Array.from(new Set(Object.values(play.roles)));
  const species = resolveSpeaker(actor, new Map(Object.entries(play.roles).map(([k, v]) => [normalize(k), v])));
  return species ? [species] : [];
}

/**
 * BEAT의 actor가 가리키는 역할 이름 목록. 같은 동물 배우를 쓰는 역할도 따로 움직인다.
 * 역할 이름 → 동물 id → 같은 동물을 맡은 모든 역할 순으로 해석한다.
 */
export function resolveActorRoles(play: Sceneplay, actor: string): string[] {
  const roles = Object.keys(play.roles);
  const key = normalize(actor);
  if (!actor || key === 'all') return roles;
  const byName = roles.find((name) => name === actor.trim() || normalize(name) === key);
  if (byName) return [byName];
  const species = resolveSpeaker(
    actor,
    new Map(roles.map((role) => [normalize(role), play.roles[role] as AnimalSpecies]))
  );
  return species ? roles.filter((role) => play.roles[role] === species) : [];
}
