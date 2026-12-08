export interface DomainDef {
  id: string;
  prefix: string;
  name: string;
  shortName: string;
  subdomains: string[];
}

export const DOMAINS: DomainDef[] = [
  {
    id: '01-cs-os-architecture',
    prefix: 'os',
    name: '컴퓨터 구조 & 운영체제',
    shortName: 'OS',
    subdomains: [
      'cpu-cache-pipeline',
      'process-thread',
      'scheduling',
      'concurrency-sync',
      'virtual-memory',
      'filesystem-io',
      'linker-loader',
    ],
  },
  {
    id: '02-network-protocols',
    prefix: 'net',
    name: '컴퓨터 네트워크 & 프로토콜',
    shortName: 'Network',
    subdomains: [
      'osi-tcp-ip',
      'tcp-congestion-flow',
      'http-1-2-3-quic',
      'dns-tls-https',
      'socket-epoll-io',
      'cdn-load-balancing',
      'web-caching',
    ],
  },
  {
    id: '03-database-storage',
    prefix: 'db',
    name: '데이터베이스 & 스토리지 엔진',
    shortName: 'Database',
    subdomains: [
      'b-tree-lsm-index',
      'acid-mvcc-isolation',
      'query-optimizer',
      'replication-sharding',
      'nosql-kv-column',
      'caching-redis',
      'transactions-locks',
    ],
  },
  {
    id: '04-data-structures-algorithms',
    prefix: 'algo',
    name: '자료구조 & 알고리즘',
    shortName: 'Algorithm',
    subdomains: [
      'complexity-big-o',
      'arrays-strings-hashing',
      'trees-graphs-heaps',
      'dp-greedy-backtracking',
      'sorting-searching',
      'probabilistic-structures',
    ],
  },
  {
    id: '05-javascript-typescript',
    prefix: 'js',
    name: 'JavaScript & TypeScript 내부 원리',
    shortName: 'JavaScript',
    subdomains: [
      'engine-v8-memory-gc',
      'execution-context-scope-closure',
      'event-loop-async',
      'prototype-oop-this',
      'modules-proxy-meta',
      'type-system',
    ],
  },
  {
    id: '06-frontend-browser-web',
    prefix: 'fe',
    name: '브라우저 & 프론트엔드 아키텍처',
    shortName: 'Frontend',
    subdomains: [
      'browser-rendering-pipeline',
      'dom-events-observers',
      'css-layout-bfc-stacking',
      'web-storage-networking',
      'web-performance-cwv',
      'accessibility-semantics',
      'fe-system-design',
    ],
  },
  {
    id: '07-backend-distributed-systems',
    prefix: 'be',
    name: '백엔드 & 분산 시스템',
    shortName: 'Backend',
    subdomains: [
      'consensus-raft-paxos',
      'consistency-cap-pacelc',
      'time-clocks-ordering',
      'messaging-queues',
      'resilience-circuit-breaker',
      'api-design-auth',
      'system-design-cases',
    ],
  },
  {
    id: '08-security-cryptography',
    prefix: 'sec',
    name: '보안 & 암호학',
    shortName: 'Security',
    subdomains: [
      'web-security-xss-csrf-cors',
      'auth-oauth-jwt-session',
      'tls-pki-hashing-crypto',
      'system-linux-hardening',
      'injection-owasp',
    ],
  },
  {
    id: '09-software-design-patterns',
    prefix: 'design',
    name: '소프트웨어 공학 & 디자인 패턴',
    shortName: 'Design',
    subdomains: [
      'solid-oop-fp',
      'gof-patterns',
      'concurrency-patterns',
      'testing-tdd-qa',
      'refactoring-clean-code',
      'languages-cpp-python-go',
    ],
  },
  {
    id: '10-linux-shell-devops',
    prefix: 'linux',
    name: '리눅스·셸·컨테이너 내부 원리',
    shortName: 'Linux',
    subdomains: [
      'linux-kernel-proc-signals',
      'shell-streams-pipelines',
      'container-namespaces-cgroups',
      'git-internals',
      'observability-debugging',
    ],
  },
  {
    id: '11-classic-cs-papers',
    prefix: 'paper',
    name: '고전 CS 논문 핵심 해부',
    shortName: 'Papers',
    subdomains: [
      'distributed-storage-papers',
      'consensus-papers',
      'os-vm-papers',
      'compiler-pl-papers',
      'networking-papers',
    ],
  },
];

const byId = new Map(DOMAINS.map((domain) => [domain.id, domain]));

export function getDomain(id: string): DomainDef {
  return byId.get(id) ?? DOMAINS[0];
}

export function domainPrefix(id: string): string {
  return getDomain(id).prefix;
}

export function domainName(id: string): string {
  return getDomain(id).name;
}

export function domainExists(id: string): boolean {
  return byId.has(id);
}

export function domainIds(): string[] {
  return DOMAINS.map((domain) => domain.id);
}

const DOMAIN_HINTS: { pattern: RegExp; domain: string; subdomain: string }[] = [
  {
    pattern: /os|operating|process|thread|memory|virtual|deadlock|scheduler|kernel|cache/i,
    domain: '01-cs-os-architecture',
    subdomain: 'process-thread',
  },
  {
    pattern: /network|tcp|udp|http|dns|tls|socket|epoll|quic|cors|cdn/i,
    domain: '02-network-protocols',
    subdomain: 'osi-tcp-ip',
  },
  {
    pattern: /database|sql|index|btree|b-tree|lsm|transaction|mvcc|redis|storage|replication/i,
    domain: '03-database-storage',
    subdomain: 'b-tree-lsm-index',
  },
  {
    pattern:
      /algorithm|data structure|big-o|complexity|sort|search|graph|dynamic programming|heap|hash table/i,
    domain: '04-data-structures-algorithms',
    subdomain: 'complexity-big-o',
  },
  {
    pattern:
      /javascript|typescript|prototype|closure|event loop|promise|async|generator|v8|esm|node/i,
    domain: '05-javascript-typescript',
    subdomain: 'execution-context-scope-closure',
  },
  {
    pattern:
      /browser|dom|css|html|render|react|frontend|front-end|accessibility|web performance|reflow|stacking/i,
    domain: '06-frontend-browser-web',
    subdomain: 'browser-rendering-pipeline',
  },
  {
    pattern:
      /distributed|consensus|raft|paxos|cap|microservice|queue|kafka|idempot|circuit|backend|system design/i,
    domain: '07-backend-distributed-systems',
    subdomain: 'consistency-cap-pacelc',
  },
  {
    pattern: /security|xss|csrf|injection|oauth|jwt|encryption|crypto|hash|password|owasp/i,
    domain: '08-security-cryptography',
    subdomain: 'web-security-xss-csrf-cors',
  },
  {
    pattern: /design pattern|solid|testing|tdd|refactor|clean code|architecture|oop|functional/i,
    domain: '09-software-design-patterns',
    subdomain: 'solid-oop-fp',
  },
  {
    pattern: /linux|shell|bash|container|docker|kubernetes|namespace|cgroup|git |devops/i,
    domain: '10-linux-shell-devops',
    subdomain: 'linux-kernel-proc-signals',
  },
  {
    pattern: /paper|research|acm|ieee|sigcomm|sosp|osdi/i,
    domain: '11-classic-cs-papers',
    subdomain: 'distributed-storage-papers',
  },
];

export function inferDomain(
  text: string,
  fallback = '09-software-design-patterns'
): {
  domain: string;
  subdomain: string;
} {
  for (const hint of DOMAIN_HINTS) {
    if (hint.pattern.test(text)) return { domain: hint.domain, subdomain: hint.subdomain };
  }
  return { domain: fallback, subdomain: 'general' };
}

export function slugify(text: string, maxLength = 64): string {
  const ascii = text
    .normalize('NFC')
    .toLowerCase()
    .replace(/[^a-z0-9\uac00-\ud7a3]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .replace(/-{2,}/g, '-');
  if (ascii.length <= maxLength) return ascii || 'topic';
  return ascii.slice(0, maxLength).replace(/-+$/g, '');
}

export function normalizeTitle(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFKC')
    .replace(/[\s\-_.,:;!?()[\]{}'"`~@#$%^&*+=|\\/<>]+/g, '')
    .trim();
}

export function shortHash(text: string, length = 6): string {
  let hash = 2166136261;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36).padStart(6, '0').slice(0, length);
}

export function makeAtomId(domain: string, title: string): string {
  const prefix = domainPrefix(domain);
  return `${prefix}.${slugify(title)}-${shortHash(normalizeTitle(title), 4)}`;
}

export function canonicalKey(domain: string, title: string): string {
  return `${domain}::${normalizeTitle(title)}`;
}
