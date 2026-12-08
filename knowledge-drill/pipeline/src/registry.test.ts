import { describe, expect, test } from 'bun:test';
import {
  SOURCE_REGISTRY,
  getSourceConfig,
  scoreCandidatePath,
  selectDocumentPaths,
} from './registry.ts';

const fcc = getSourceConfig('freeCodeCamp/freeCodeCamp');
const thirtySeconds = getSourceConfig('Chalarangelo/30-seconds-of-code');

if (!fcc || !thirtySeconds) throw new Error('registry fixtures missing');

describe('SOURCE_REGISTRY', () => {
  test('10개 소스가 중복 없이 등록되어 있다', () => {
    expect(SOURCE_REGISTRY).toHaveLength(10);
    expect(new Set(SOURCE_REGISTRY.map((source) => source.id)).size).toBe(10);
  });

  test('sparsePaths에 중복이 없다', () => {
    for (const source of SOURCE_REGISTRY) {
      expect(new Set(source.sparsePaths).size).toBe(source.sparsePaths.length);
    }
  });

  test('모든 소스에 include 규칙과 예산이 있다', () => {
    for (const source of SOURCE_REGISTRY) {
      expect(source.include.length).toBeGreaterThan(0);
      expect(source.maxDocs).toBeGreaterThan(0);
      expect(['sections', 'document', 'fcc']).toContain(source.extractMode);
    }
  });
});

describe('selectDocumentPaths', () => {
  test('include/exclude 규칙과 예산을 지킨다', () => {
    const paths = [
      'content/snippets/js/s/array-map.md',
      'content/snippets/js/s/array-filter.md',
      'content/snippets/css/s/flexbox.md',
      'content/snippets/update-logs/v1.md',
      'README.md',
      'content/snippets/js/s/notes.txt',
    ];
    const selected = selectDocumentPaths(paths, thirtySeconds, 2);
    expect(selected).toHaveLength(2);
    expect(selected.every((path) => path.endsWith('.md'))).toBe(true);
    expect(selected).not.toContain('content/snippets/update-logs/v1.md');
    expect(selected).not.toContain('README.md');
  });

  test('freeCodeCamp는 블록당 최대 2개만 고른다', () => {
    const paths = [
      'curriculum/challenges/english/blocks/lecture-intro/a.md',
      'curriculum/challenges/english/blocks/lecture-intro/b.md',
      'curriculum/challenges/english/blocks/lecture-intro/c.md',
      'curriculum/challenges/english/blocks/lecture-intro/d.md',
      'curriculum/challenges/english/blocks/lecture-intro/e.md',
      'curriculum/challenges/english/blocks/lab-widget/f.md',
      'curriculum/challenges/english/blocks/lab-widget/g.md',
    ];
    const selected = selectDocumentPaths(paths, fcc, 10);
    expect(selected).toHaveLength(4);
    const counts = new Map<string, number>();
    for (const path of selected) {
      const block = path.split('/')[4] ?? '';
      counts.set(block, (counts.get(block) ?? 0) + 1);
    }
    for (const count of counts.values()) expect(count).toBeLessThanOrEqual(2);
  });

  test('freeCodeCamp 언어 학습 블록은 제외한다', () => {
    const paths = [
      'curriculum/challenges/english/blocks/en-b1-grammar/a.md',
      'curriculum/challenges/english/blocks/learn-greetings/b.md',
      'curriculum/challenges/english/blocks/lecture-css/c.md',
    ];
    const selected = selectDocumentPaths(paths, fcc, 10);
    expect(selected).toEqual(['curriculum/challenges/english/blocks/lecture-css/c.md']);
  });

  test('lecture가 workshop보다 우선한다', () => {
    const lecture = scoreCandidatePath('curriculum/challenges/english/blocks/lecture-js/a.md', fcc);
    const workshop = scoreCandidatePath(
      'curriculum/challenges/english/blocks/workshop-js/b.md',
      fcc
    );
    expect(lecture).toBeGreaterThan(workshop);
  });

  test('README와 index 점수 차이가 난다', () => {
    const source = getSourceConfig('huihut/interview');
    if (!source) throw new Error('huihut/interview 소스를 찾지 못했어요.');
    const readme = scoreCandidatePath('docs/concepts/README.md', source);
    const index = scoreCandidatePath('docs/concepts/index.md', source);
    expect(readme).toBeGreaterThan(index);
  });
});

describe('구시대 프레임워크 제외', () => {
  test('awesome-interview-questions의 headingDrop에 jQuery·AngularJS가 있다', () => {
    const source = getSourceConfig('DopplerHQ/awesome-interview-questions');
    expect(source?.headingDrop?.test('jQuery')).toBe(true);
    expect(source?.headingDrop?.test('AngularJS')).toBe(true);
    expect(source?.headingDrop?.test('BackboneJS')).toBe(true);
    expect(source?.headingDrop?.test('JavaScript')).toBe(false);
  });
});
