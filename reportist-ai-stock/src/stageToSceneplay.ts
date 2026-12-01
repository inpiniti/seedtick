import {
  DEFAULT_NOTICE,
  parseSceneplay,
  type AnimalSpecies,
  type SceneStep,
  type Sceneplay,
} from '@seedtick/dialogue-engine';
import { KOREAN_ANIMAL, SPECIALISTS } from './data/specialists.ts';
import type { Anchor, RelayStepEvent } from './types.ts';

const ALLOWED_SPECIES = new Set(Object.values(SPECIALISTS).map((item) => item.species));
const ALLOWED_ANCHORS = new Set<Anchor>([
  'center', 'left', 'right', 'front', 'back', 'spread', 'gather',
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

/** 프로토콜 구분자(|)와 줄바꿈을 정리해 대본 한 줄로 만든다. */
function field(value: string | number | undefined): string {
  return String(value ?? '')
    .replace(/\|/g, '/')
    .replace(/[\r\n]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function castRoles(): Record<string, AnimalSpecies> {
  const roles: Record<string, AnimalSpecies> = {};
  // 첫 단계부터 12명 전원을 고정 순서로 등록한다. 도착한 단계 수와 무관하게
  // play.roles가 항상 같아야 무대(canvas)가 다시 만들어지지 않는다.
  for (const specialist of SPECIALISTS) {
    const species = ALLOWED_SPECIES.has(specialist.species)
      ? (specialist.species as AnimalSpecies)
      : 'penguin';
    roles[field(specialist.label)] = species;
  }
  return roles;
}

/** 실시간으로 도착한 릴레이 단계를 동물 무대 대본으로 바꾼다. */
export function stepsToSceneplay(
  steps: RelayStepEvent[],
  query: string,
  symbol: string
): Sceneplay | null {
  const ordered = [...steps].sort((a, b) => a.order - b.order).slice(0, 12);
  if (ordered.length === 0) return null;

  const title = `${field(symbol || query || '종목')} · AI 단타 전문가 12인 릴레이`;
  const place = '실시간 분석 릴레이';
  const time = '지금 이 순간';
  const roles = castRoles();

  const rows: string[] = [
    `TITLE|${title}`,
    `SCENE|${place}|${time}`,
  ];
  for (const [label, species] of Object.entries(roles)) {
    rows.push(`ROLE|${species}|${label}`);
  }

  const timeline: SceneStep[] = [];
  let previousLabel = '';
  ordered.forEach((step, index) => {
    const species = ALLOWED_SPECIES.has(step.species)
      ? (step.species as AnimalSpecies)
      : 'penguin';
    const label = KOREAN_ANIMAL[species] ?? '펭귄';
    const anchor: Anchor = ALLOWED_ANCHORS.has(step.anchor) ? step.anchor : 'center';
    const text = field(step.line) || '잠시 생각을 정리하고 있어요.';

    if (index === 0) {
      timeline.push({
        kind: 'beat',
        actor: 'all',
        anchor: 'gather',
        text: '전문가들이 설원 무대에 모여 첫 바통을 기다린다',
      });
    } else {
      timeline.push({
        kind: 'beat',
        actor: label,
        anchor,
        text: `${label}이 ${ANCHOR_KOREAN[anchor]} 자리로 옮겨 ${previousLabel}의 바통을 받는다`,
      });
    }
    timeline.push({
      kind: 'line',
      speaker: species,
      role: label,
      text,
      ...(index > 0 ? { addressee: previousLabel } : {}),
    });
    previousLabel = label;
  });

  for (const step of timeline) {
    if (step.kind === 'beat') {
      rows.push(`BEAT|${field(step.actor)}|${step.anchor}|${field(step.text)}`);
    } else {
      if (step.addressee) rows.push(`TO|${field(step.addressee)}`);
      rows.push(`LINE|${field(step.role)}|${field(step.text)}`);
    }
  }

  const tools = Array.from(new Set(ordered.map((step) => field(step.tool)).filter(Boolean)));
  const source = `실시간 Analyzer Tool 데이터 · ${title.split(' · ')[0]} · ${tools.join(', ')}`;
  const last = ordered[ordered.length - 1];
  const summary = field(last?.handoffNote) || field(query) || '릴레이 정리';
  rows.push(`SOURCE|${source}`);
  rows.push(`SUMMARY|${summary}`);

  const parsed = parseSceneplay(rows.join('\n'));
  if (parsed) return parsed;

  // 엔진 파서는 대사 2개 이상을 최소 요건으로 한다. 토끼 한 명만 도착한 첫 순간에도
  // 무대를 보여주기 위해 같은 대본을 직접 조립한다. (이후 파싱 결과와 동일한 구조)
  return {
    title,
    place,
    time,
    roles,
    steps: timeline,
    source,
    summary,
    notice: DEFAULT_NOTICE,
  };
}
