import {
  DEFAULT_NOTICE,
  parseSceneplay,
  type AnimalSpecies,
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

function field(value: string | number | undefined | null): string {
  return String(value ?? '')
    .replace(/\|/g, '/')
    .replace(/[\r\n]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function castCommitteeRoles(): Record<string, AnimalSpecies> {
  const roles: Record<string, AnimalSpecies> = {};
  // 19명 전원을 고정 순서로 등록해 라이브 스트리밍 중 캔버스가 리마운트되지 않게 한다.
  // 주의: dialogue-engine 파서는 ROLE|<species>|<역할이름> 순서를 기대한다.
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

  const evidence = ordered
    .flatMap((step) => step.evidence ?? [])
    .filter(Boolean)
    .slice(0, 6)
    .join(' · ');
  const rows: string[] = [
    `TITLE|${title}`,
    `SCENE|${place}|${time}`,
    ...Object.entries(roles).map(([role, species]) => `ROLE|${species}|${role}`),
    // SOURCE는 파서의 필수 항목이다. 근거 칩이 없으면 심의 자체를 출처로 명시한다.
    `SOURCE|${evidence || 'AI 스윙 위원회 실시간 심의 근거'}`,
    `SUMMARY|${field(ordered[0]?.line) || title}`,
  ];

  for (const step of ordered) {
    const species = ALLOWED_SPECIES.has(step.species) ? step.species : 'penguin';
    const actor = field(step.animal || SWING_KOREAN_ANIMAL[species] || species);
    const anchor: Anchor = ALLOWED_ANCHORS.has(step.anchor) ? step.anchor : 'center';
    const addressee = field(step.addressee);
    const lineText =
      field(step.line) || field(step.handoffNote) || '심의 의견을 남깁니다.';

    // 파서 규격: BEAT|배우|앵커|지시문 / TO|수신자 / LINE|화자|대사
    rows.push(
      `BEAT|${actor}|${anchor}|${field(step.deskLabel)} · ${actor}(${field(step.role)})가 ${ANCHOR_KOREAN[anchor]}으로 나옵니다`
    );
    if (addressee) rows.push(`TO|${addressee}`);
    rows.push(`LINE|${actor}|${lineText}`);
  }

  rows.push(`NOTICE|${DEFAULT_NOTICE}`);

  return parseSceneplay(rows.join('\n'));
}
