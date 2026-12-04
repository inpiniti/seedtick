import {
  DEFAULT_NOTICE,
  parseSceneplay,
  type AnimalSpecies,
  type SceneStep,
  type Sceneplay,
} from '@seedtick/dialogue-engine';
import { SWING_KOREAN_ANIMAL, SWING_SPECIALISTS } from './data/specialists.ts';
import type { Anchor, SwingStepEvent } from './types.ts';

const ALLOWED_SPECIES = new Set(SWING_SPECIALISTS.map((item) => item.species));
const ALLOWED_ANCHORS = new Set<Anchor>([
  'center',
  'left',
  'right',
  'front',
  'back',
  'spread',
  'gather',
]);

const ANCHOR_KOREAN: Record<Anchor, string> = {
  center: '가운데',
  left: '왼쪽',
  right: '오른쪽',
  front: '앞쪽',
  back: '뒤쪽',
  spread: '사방',
  gather: '한가운데',
};

function field(value: string | number | undefined): string {
  return String(value ?? '')
    .replace(/\|/g, '/')
    .replace(/[\r\n]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function castCommitteeRoles(): Record<string, AnimalSpecies> {
  const roles: Record<string, AnimalSpecies> = {};
  // 19명 전원을 고정 순서로 등록해 라이브 스트리밍 중 캔버스가 리마운트되지 않게 한다.
  for (const specialist of SWING_SPECIALISTS) {
    const species = ALLOWED_SPECIES.has(specialist.species)
      ? (specialist.species as AnimalSpecies)
      : 'penguin';
    roles[field(specialist.label)] = species;
  }
  return roles;
}

/** 실시간 도착한 AI 스윙 위원회 발언을 19동물 무대 대본으로 변환한다. */
export function swingStepsToSceneplay(
  steps: SwingStepEvent[],
  symbol: string,
  seasonLabel = '스윙 심의'
): Sceneplay | null {
  const ordered = [...steps].sort((a, b) => a.order - b.order).slice(0, 19);
  if (ordered.length === 0) return null;

  const title = `${field(symbol || '시장')} · ${field(seasonLabel)} · AI 스윙 위원회`;
  const place = 'AI 스윙 위원회 회의장';
  const time = '장 마감 후 심의';
  const roles = castCommitteeRoles();

  const rows: string[] = [`TITLE|${title}`, `SCENE|${place}|${time}`];
  for (const [role, species] of Object.entries(roles)) {
    rows.push(`ROLE|${role}|${species}`);
  }

  for (const step of ordered) {
    const species = ALLOWED_SPECIES.has(step.species) ? step.species : 'penguin';
    const actor = field(step.animal || SWING_KOREAN_ANIMAL[species] || species);
    const anchor: Anchor = ALLOWED_ANCHORS.has(step.anchor) ? step.anchor : 'center';
    const emotion = step.verdict === '경계' ? 'alert' : step.verdict === '우호' ? 'happy' : 'calm';

    rows.push(
      `BEAT|${field(step.deskLabel)} · ${actor}(${field(step.role)})가 ${ANCHOR_KOREAN[anchor]}으로 나옵니다|${actor}:${anchor}`
    );

    const addresseePart = step.addressee ? `TO=${field(step.addressee)}|` : '';
    const lineText = field(step.line) || field(step.handoffNote) || '심의 의견을 남깁니다.';
    rows.push(`LINE|${actor}|${addresseePart}EMOTION=${emotion}|${lineText}`);
  }

  rows.push(`NOTICE|${DEFAULT_NOTICE}`);

  const parsed = parseSceneplay(rows.join('\n'));
  if (!parsed) return null;

  const rawRoles = new Map(
    ordered.map((item) => [
      field(item.animal || SWING_KOREAN_ANIMAL[item.species] || item.species),
      field(item.deskLabel),
    ])
  );
  const patchedSteps: SceneStep[] = parsed.steps.map((sceneStep) => {
    if (sceneStep.kind !== 'line') return sceneStep;
    const deskName = rawRoles.get(sceneStep.role);
    return deskName ? sceneStep : sceneStep;
  });

  return { ...parsed, steps: patchedSteps };
}
