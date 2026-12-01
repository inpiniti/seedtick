import { parseSceneplay, type Sceneplay } from '@seedtick/dialogue-engine';
import { KOREAN_ANIMAL } from './data/specialists.ts';
import type { Anchor, RelayStepEvent } from './types.ts';

const ALLOWED_SPECIES = new Set(Object.keys(KOREAN_ANIMAL));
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

/**
 * 실시간으로 도착한 릴레이 단계를 동물 무대 대본으로 바꾼다.
 * 단계가 2개 미만이면 파서의 최소 요건(역할 2·대사 2)을 못 채우므로 null.
 */
export function stepsToSceneplay(
  steps: RelayStepEvent[],
  query: string,
  symbol: string
): Sceneplay | null {
  if (steps.length < 2) return null;
  const ordered = [...steps].sort((a, b) => a.order - b.order).slice(0, 12);
  if (ordered.length < 2) return null;

  const titleName = field(symbol || query || '종목');
  const rows: string[] = [
    `TITLE|${titleName} · AI 단타 전문가 12인 릴레이`,
    'SCENE|실시간 분석 릴레이|지금 이 순간',
  ];

  for (const step of ordered) {
    const species = ALLOWED_SPECIES.has(step.species) ? step.species : 'penguin';
    rows.push(`ROLE|${species}|${KOREAN_ANIMAL[species]}`);
  }

  let previousLabel = '';
  ordered.forEach((step, index) => {
    const species = ALLOWED_SPECIES.has(step.species) ? step.species : 'penguin';
    const label = KOREAN_ANIMAL[species] ?? '펭귄';
    const anchor: Anchor = ALLOWED_ANCHORS.has(step.anchor) ? step.anchor : 'center';
    if (index === 0) {
      rows.push('BEAT|all|gather|전문가들이 설원 무대에 모여 첫 바통을 기다린다');
    } else {
      rows.push(
        `BEAT|${label}|${anchor}|${label}이 ${ANCHOR_KOREAN[anchor]} 자리로 옮겨 ${previousLabel}의 바통을 받는다`
      );
      rows.push(`TO|${previousLabel}`);
    }
    rows.push(`LINE|${label}|${field(step.line) || '잠시 생각을 정리하고 있어요.'}`);
    previousLabel = label;
  });

  const tools = Array.from(new Set(ordered.map((step) => field(step.tool)).filter(Boolean)));
  rows.push(`SOURCE|실시간 Analyzer Tool 데이터 · ${titleName} · ${tools.join(', ')}`);
  const last = ordered[ordered.length - 1];
  rows.push(`SUMMARY|${field(last?.handoffNote) || field(query) || '릴레이 정리'}`);

  return parseSceneplay(rows.join('\n'));
}
