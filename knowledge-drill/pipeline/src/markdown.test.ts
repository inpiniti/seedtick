import { describe, expect, test } from 'bun:test';
import {
  cleanHeading,
  extractCodeBlocks,
  extractFirstTable,
  isCjkHeavy,
  markdownExcerpt,
  parseFrontmatter,
  splitLongBody,
  splitMarkdownSections,
} from './markdown.ts';

describe('parseFrontmatter', () => {
  test('YAML frontmatter를 분리한다', () => {
    const result = parseFrontmatter('---\ntitle: "Event Loop"\ndashedName: event-loop\n---\n본문');
    expect(result.data.title).toBe('Event Loop');
    expect(result.data.dashedName).toBe('event-loop');
    expect(result.body.trim()).toBe('본문');
  });

  test('frontmatter가 없으면 원문을 그대로 둔다', () => {
    const result = parseFrontmatter('# 제목\n본문');
    expect(result.data).toEqual({});
    expect(result.body).toBe('# 제목\n본문');
  });
});

describe('splitMarkdownSections', () => {
  test('H2/H3 섹션과 headingPath를 만든다', () => {
    const sections = splitMarkdownSections(
      '# 문서\n\n## 프로세스\n본문\n\n### 스레드\n공유 메모리\n\n## 스케줄링\n본문2'
    );
    const thread = sections.find((section) => section.heading === '스레드');
    expect(thread).toBeDefined();
    expect(thread?.level).toBe(3);
    expect(thread?.headingPath).toBe('문서 > 프로세스 > 스레드');
    expect(sections.map((section) => section.heading)).toContain('스케줄링');
  });

  test('코드 펜스 안의 #은 제목으로 보지 않는다', () => {
    const sections = splitMarkdownSections(
      '## 예제\n```bash\n# 주석입니다\necho hi\n```\n\n## 다음\n본문'
    );
    expect(sections.map((section) => section.heading)).toEqual(['예제', '다음']);
    expect(sections[0].body).toContain('# 주석입니다');
  });

  test('목차 제목은 무시한다', () => {
    const sections = splitMarkdownSections('## Table of Contents\n- a\n\n## 실제 내용\n본문');
    expect(sections.map((section) => section.heading)).toEqual(['실제 내용']);
  });
});

describe('cleanHeading', () => {
  test('링크·번호·마크다운 장식을 제거한다', () => {
    expect(cleanHeading('## 3. [Event Loop](https://x.y) `원리`')).toBe('Event Loop 원리');
    expect(cleanHeading('一、进程与线程：')).toBe('进程与线程');
  });
});

describe('extractCodeBlocks / extractFirstTable', () => {
  test('코드 블록의 언어와 본문을 추출한다', () => {
    const blocks = extractCodeBlocks('```ts\nconst a = 1;\n```\n\n```\nplain\n```');
    expect(blocks).toHaveLength(2);
    expect(blocks[0]).toEqual({ language: 'ts', code: 'const a = 1;' });
    expect(blocks[1]).toEqual({ language: '', code: 'plain' });
  });

  test('첫 번째 표만 추출하고 3줄 미만은 버린다', () => {
    const table = extractFirstTable('| a | b |\n| --- | --- |\n| 1 | 2 |');
    expect(table).toContain('| a | b |');
    expect(extractFirstTable('| a | b |')).toBeNull();
  });
});

describe('splitLongBody', () => {
  test('길이 한도 안이면 그대로 둔다', () => {
    expect(splitLongBody('짧은 본문', 100)).toEqual(['짧은 본문']);
  });

  test('문단 경계에서 나눈다', () => {
    const body = `${'a'.repeat(60)}\n\n${'b'.repeat(60)}\n\n${'c'.repeat(60)}`;
    const chunks = splitLongBody(body, 100);
    expect(chunks.length).toBe(3);
    expect(chunks.every((chunk) => chunk.length <= 100)).toBe(true);
  });

  test('문단 하나가 한도보다 크면 강제로 자른다', () => {
    const chunks = splitLongBody('x'.repeat(250), 100);
    expect(chunks).toHaveLength(3);
    expect(chunks.join('')).toHaveLength(250);
  });
});

describe('언어 판별 / 발췌', () => {
  test('CJK 비중을 판별한다', () => {
    expect(isCjkHeavy('进程与线程的内存模型和调度算法以及虚拟内存分页机制缓存索引事务锁')).toBe(
      true
    );
    expect(isCjkHeavy('plain english text about event loop and memory')).toBe(false);
  });

  test('markdownExcerpt는 링크·배지를 제거하고 자른다', () => {
    const excerpt = markdownExcerpt(
      '![badge](https://img)\n\n## 제목\n\n[링크](https://x.y) `코드` 로 시작하는 충분히 긴 첫 문단입니다. '.repeat(
        3
      ),
      50
    );
    expect(excerpt.length).toBeLessThanOrEqual(50);
    expect(excerpt).not.toContain('![');
    expect(excerpt).not.toContain('https://');
  });
});
