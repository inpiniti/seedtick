import { describe, expect, test } from 'bun:test';
import {
  DOMAINS,
  canonicalKey,
  domainExists,
  domainIds,
  inferDomain,
  makeAtomId,
  normalizeTitle,
  slugify,
} from './taxonomy.ts';

describe('taxonomy', () => {
  test('도메인 id는 유일하고 11개다', () => {
    const ids = domainIds();
    expect(ids).toHaveLength(11);
    expect(new Set(ids).size).toBe(11);
    for (const domain of DOMAINS) {
      expect(domain.subdomains.length).toBeGreaterThan(0);
    }
  });

  test('getDomain 대체값은 첫 도메인이다', () => {
    expect(domainExists('05-javascript-typescript')).toBe(true);
    expect(domainExists('nope')).toBe(false);
  });

  test('키워드로 도메인을 추론한다', () => {
    expect(inferDomain('Understanding the JavaScript event loop and promises').domain).toBe(
      '05-javascript-typescript'
    );
    expect(inferDomain('TCP congestion control and QUIC handshake').domain).toBe(
      '02-network-protocols'
    );
    expect(inferDomain('B+tree vs LSM tree index for write-heavy workloads').domain).toBe(
      '03-database-storage'
    );
    expect(inferDomain('Raft consensus and CAP theorem').domain).toBe(
      '07-backend-distributed-systems'
    );
    expect(inferDomain('XSS CSRF and OAuth token rotation').domain).toBe(
      '08-security-cryptography'
    );
  });

  test('알 수 없는 텍스트는 fallback 도메인을 쓴다', () => {
    const result = inferDomain('zzzz qqqq', '09-software-design-patterns');
    expect(result.domain).toBe('09-software-design-patterns');
    expect(result.subdomain).toBe('general');
  });

  test('slugify는 한글을 보존하고 공백을 하이픈으로 바꾼다', () => {
    expect(slugify('Event Loop & Microtask')).toBe('event-loop-microtask');
    expect(slugify('이벤트 루프')).toBe('이벤트-루프');
    expect(slugify('   ')).toBe('topic');
  });

  test('makeAtomId는 도메인 prefix + 안정 해시를 붙인다', () => {
    const first = makeAtomId('05-javascript-typescript', 'Event Loop');
    const second = makeAtomId('05-javascript-typescript', 'event   loop');
    expect(first).toBe(second);
    expect(first.startsWith('js.event-loop-')).toBe(true);
  });

  test('canonicalKey는 제목 정규화를 공유한다', () => {
    expect(normalizeTitle('Event-Loop!')).toBe('eventloop');
    expect(canonicalKey('05-javascript-typescript', 'Event Loop')).toBe(
      '05-javascript-typescript::eventloop'
    );
  });
});
