import { describe, expect, test } from 'bun:test';
import { type DocumentInput, extractAtomsFromDocument } from './extractor.ts';
import { getSourceConfig } from './registry.ts';

const interviewSource = getSourceConfig('DopplerHQ/awesome-interview-questions');
if (!interviewSource) throw new Error('fixture missing');
const fixtureSource: NonNullable<typeof interviewSource> = interviewSource;

const body = [
  'JavaScript는 단일 스레드 이벤트 루프 위에서 동작한다. call stack이 비면 microtask queue를 먼저 처리하고, 그다음 macrotask queue의 작업을 하나씩 꺼내 실행한다.',
  '이 구조 때문에 Promise 콜백은 setTimeout보다 먼저 실행되며, CPU를 오래 점유하는 작업은 렌더링과 입력 처리를 막아 latency를 높인다.',
  'trade-off: microtask를 과도하게 생성하면 starvation이 발생하고, macrotask로 쪼개면 처리량은 유지되지만 전체 완료 시간은 늘어난다.',
].join('\n\n');

function input(markdown: string): DocumentInput {
  return {
    repo: fixtureSource.repo,
    path: 'README.md',
    fallbackTitle: 'Interview Questions',
    markdown,
    commit: null,
    source: fixtureSource,
  };
}

describe('extractAtomsFromDocument (sections)', () => {
  test('구시대 프레임워크 섹션은 건너뛴다', () => {
    const result = extractAtomsFromDocument(
      input(`## JavaScript\n\n${body}\n\n## jQuery\n\n${body}\n\n## AngularJS\n\n${body}`)
    );
    const titles = result.atoms.map((atom) => atom.draft.title);
    expect(titles).toContain('JavaScript');
    expect(titles.some((title) => /jQuery|AngularJS/i.test(title))).toBe(false);
    expect(result.outlines.some((outline) => outline.headingPath === 'jQuery')).toBe(false);
  });

  test('잡음 섹션은 감사 사유와 함께 기록한다', () => {
    const result = extractAtomsFromDocument(
      input(`## JavaScript\n\n${body}\n\n## Resources\n\n- a\n- b`)
    );
    const dropped = result.outlines.find((outline) => outline.headingPath === 'Resources');
    expect(dropped?.status).toBe('dropped_noise');
    expect(dropped?.dropReason).toBeTruthy();
  });

  test('일반적인 제목은 문서 제목과 결합한다', () => {
    const result = extractAtomsFromDocument(input(`## Overview\n\n${body}`));
    expect(result.atoms[0]?.draft.title).toBe('Interview Questions — Overview');
  });

  test('원문 출처 앵커와 도메인을 보존한다', () => {
    const result = extractAtomsFromDocument(input(`## Event Loop\n\n${body}`));
    const draft = result.atoms[0]?.draft;
    expect(draft?.sources?.[0]?.repo).toBe('DopplerHQ/awesome-interview-questions');
    expect(draft?.sources?.[0]?.path).toBe('README.md');
    expect(draft?.sources?.[0]?.anchor).toMatch(/^#L\d+$/);
    expect(draft?.quality).toBe('imported');
    expect(draft?.language).toBe('ko');
  });

  test('본문이 12,000자를 넘으면 part로 나눈다', () => {
    const longBody = `${body}\n\n${'추가 설명 '.repeat(2_000)}`;
    const result = extractAtomsFromDocument(input(`## Event Loop\n\n${longBody}`));
    expect(result.atoms.length).toBeGreaterThan(1);
    expect(result.atoms[0]?.draft.title).toContain('(part 1)');
  });
});
