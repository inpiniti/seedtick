import { describe, expect, test } from 'bun:test';
import { gateContent } from './gatekeeper.ts';

const technicalBody = [
  '이벤트 루프는 call stack이 비면 microtask queue를 먼저 비우고, 그다음 macrotask queue에서 다음 작업을 꺼내 실행한다.',
  '이 구조 때문에 setTimeout의 지연 시간은 최소 보장일 뿐이며, microtask가 무한히 생성되면 렌더링이 starvation 상태에 빠진다.',
  'latency와 throughput의 trade-off가 있으며, queue에 작업이 쌓일수록 메모리 사용량과 평균 대기 시간이 증가한다.',
  'V8 런타임은 힙을 세대별로 나누고 GC pause를 줄이기 위해 incremental marking과 concurrent sweeping을 사용한다.',
  '캐시 지역성이 좋은 코드는 CPU cache miss를 줄여 처리량을 높이지만, 코드 복잡도와 유지보수 비용이 증가한다.',
  '결국 이벤트 루프 설계는 concurrency 모델, 공정성, tail latency 사이의 트레이드오프를 이해하는 문제로 귀결된다.',
].join('\n\n');

describe('gateContent', () => {
  test('원리·메커니즘·트레이드오프가 있는 문서는 통과한다', () => {
    const result = gateContent({
      title: 'Event Loop',
      markdown: technicalBody,
      requireTechnical: true,
    });
    expect(result.keep).toBe(true);
    expect(result.score).toBeGreaterThanOrEqual(3);
    expect(result.metrics.technicalHits).toBeGreaterThanOrEqual(3);
  });

  test('라이선스·채용·목차 제목은 즉시 탈락한다', () => {
    for (const title of ['License', 'Contributing', '招聘', 'Table of Contents']) {
      const result = gateContent({ title, markdown: technicalBody, requireTechnical: false });
      expect(result.keep).toBe(false);
      expect(result.reason).toContain('비지식');
    }
  });

  test('링크 목록 문서는 탈락한다', () => {
    const links = Array.from(
      { length: 40 },
      (_, index) =>
        `- [Resource ${index} about testing and architecture](https://example.com/${index})`
    ).join('\n');
    const result = gateContent({ title: 'Awesome List', markdown: links, requireTechnical: false });
    expect(result.keep).toBe(false);
    expect(result.metrics.listRatio).toBeGreaterThan(0.7);
    expect(result.reason).toContain('링크');
  });

  test('짧은 문서는 탈락한다', () => {
    const result = gateContent({ title: 'Tiny', markdown: '짧은 설명', requireTechnical: false });
    expect(result.keep).toBe(false);
    expect(result.reason).toContain('너무 짧');
  });

  test('릴리스 노트·버전 변경은 반감기가 짧아 탈락한다', () => {
    const body = `${'release notes version 2.1.0 migration guide breaking changes '.repeat(8)}`;
    const result = gateContent({ title: 'Release notes', markdown: body, requireTechnical: false });
    expect(result.keep).toBe(false);
    expect(result.reason).toContain('반감기');
  });

  test('설치법 위주의 도구 매뉴얼은 탈락한다', () => {
    const body = 'npm install some-package\npip install another\nyarn add third\n'.repeat(10);
    const result = gateContent({ title: 'Install guide', markdown: body, requireTechnical: false });
    expect(result.keep).toBe(false);
    expect(result.reason).toContain('도구 매뉴얼');
  });

  test('기술 용어가 거의 없는 일반론은 requireTechnical에서 탈락한다', () => {
    const body = '우리는 좋은 제품을 만들기 위해 열심히 노력합니다. '.repeat(20);
    const result = gateContent({ title: 'Our vision', markdown: body, requireTechnical: true });
    expect(result.keep).toBe(false);
    expect(result.reason).toContain('일반론');
  });
});
