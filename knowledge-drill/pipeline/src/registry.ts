import type { SourceDefinition } from '../../server/src/db/sources.ts';

export type ExtractMode = 'sections' | 'document' | 'fcc';

export interface SourceConfig extends SourceDefinition {
  repo: string;
  language: string;
  note: string;
  maxDocs: number;
  maxPerBlock?: number;
  extractMode: ExtractMode;
  include: RegExp[];
  exclude: RegExp[];
  priorityPrefixes: string[];
  headingDrop?: RegExp;
  titleNoise?: RegExp;
  requireTechnical?: boolean;
}

const MARKDOWN = /\.(md|mdx)$/i;

export const SOURCE_REGISTRY: SourceConfig[] = [
  {
    id: 'huihut/interview',
    repo: 'huihut/interview',
    name: 'huihut/interview — C/C++ · CS 인터뷰 지식',
    tier: 'A',
    repoUrl: 'https://github.com/huihut/interview',
    defaultBranch: 'master',
    sparsePaths: ['README.md', 'STL', 'DesignPattern', 'Problems', 'docs'],
    domain: '01-cs-os-architecture',
    enabled: true,
    language: 'zh',
    note: 'C/C++ 언어 내부, STL, OS, 네트워크, DB, 디자인 패턴을 한 문서에 압축한 중국어 원문.',
    maxDocs: 40,
    extractMode: 'sections',
    include: [MARKDOWN, /^(README|docs\/|STL\/|DesignPattern\/|Problems\/)/],
    exclude: [/README_en\.md$/, /_navbar\.md$/, /_sidebar\.md$/, /docs\/en\.md$/],
    priorityPrefixes: ['README.md', 'STL/', 'DesignPattern/', 'Problems/', 'docs/'],
    headingDrop:
      /^(目录|书籍|推荐|面试题目|面试经验|招聘|内推|贡献|致谢|赞助|license|references?|目录结构|如何贡献|about)$/i,
    titleNoise: /^(书籍|招聘|内推|贡献者|赞助|license|目录)$/i,
    requireTechnical: true,
  },
  {
    id: 'leonardomso/33-js-concepts',
    repo: 'leonardomso/33-js-concepts',
    name: '33-js-concepts — JavaScript 내부 원리 62편',
    tier: 'A',
    repoUrl: 'https://github.com/leonardomso/33-js-concepts',
    defaultBranch: 'master',
    sparsePaths: ['docs/concepts', 'docs/beyond/concepts'],
    domain: '05-javascript-typescript',
    enabled: true,
    language: 'en',
    note: 'Call Stack, Event Loop, Closure, Prototype, GC 등 JS 내부 원리 심층 문서.',
    maxDocs: 90,
    extractMode: 'sections',
    include: [/^docs\/(beyond\/)?concepts\/.*\.mdx?$/i],
    exclude: [/TRANSLATIONS\.md$/i, /README\.md$/i],
    priorityPrefixes: ['docs/concepts/', 'docs/beyond/concepts/'],
    headingDrop:
      /^(references?|further reading|contributors?|table of contents|resources?|credits?)$/i,
    titleNoise: /^(references?|further reading|contributors?|table of contents)$/i,
    requireTechnical: true,
  },
  {
    id: 'yangshun/front-end-interview-handbook',
    repo: 'yangshun/front-end-interview-handbook',
    name: 'front-end-interview-handbook — FE 시스템 디자인 & 질문',
    tier: 'A',
    repoUrl: 'https://github.com/yangshun/front-end-interview-handbook',
    defaultBranch: 'main',
    sparsePaths: ['website/contents', 'questions'],
    domain: '06-frontend-browser-web',
    enabled: true,
    language: 'en',
    note: 'RADIO 프레임워크 기반 FE 시스템 디자인, HTML/CSS/JS 질문과 모범 답안.',
    maxDocs: 100,
    extractMode: 'sections',
    include: [/^(website\/contents|questions)\/.*\.md$/i],
    exclude: [/companies\//i, /resume\.md$/i, /behavioral\.md$/i, /translations\//i],
    priorityPrefixes: [
      'website/contents/front-end-system-design',
      'website/contents/',
      'questions/',
    ],
    headingDrop: /^(further reading|references?|contributors?|table of contents)$/i,
    titleNoise: /^(further reading|references?|contributors?|table of contents)$/i,
    requireTechnical: true,
  },
  {
    id: 'Chalarangelo/30-seconds-of-code',
    repo: 'Chalarangelo/30-seconds-of-code',
    name: '30-seconds-of-code — 코드 패턴 & 원리 아티클',
    tier: 'A',
    repoUrl: 'https://github.com/Chalarangelo/30-seconds-of-code',
    defaultBranch: 'master',
    sparsePaths: ['content/snippets'],
    domain: '09-software-design-patterns',
    enabled: true,
    language: 'en',
    note: 'JS/CSS/HTML/React/Python/Git 스니펫 중 원리 설명이 있는 항목만 게이트키퍼 통과.',
    maxDocs: 280,
    extractMode: 'sections',
    include: [/^content\/snippets\/(articles|css|git|html|js|react|python)\/.*\.md$/i],
    exclude: [/update-logs\//i, /demo\//i, /\.github\//i],
    priorityPrefixes: [
      'content/snippets/articles/',
      'content/snippets/git/',
      'content/snippets/css/',
      'content/snippets/react/',
      'content/snippets/python/',
      'content/snippets/html/',
      'content/snippets/js/',
    ],
    headingDrop: /^(references?|see also|further reading|contributors?)$/i,
    titleNoise: /^(references?|see also|further reading)$/i,
    requireTechnical: true,
  },
  {
    id: 'freeCodeCamp/freeCodeCamp',
    repo: 'freeCodeCamp/freeCodeCamp',
    name: 'freeCodeCamp — 커리큘럼 개념 강의',
    tier: 'A',
    repoUrl: 'https://github.com/freeCodeCamp/freeCodeCamp',
    defaultBranch: 'main',
    sparsePaths: ['curriculum/challenges/english/blocks'],
    domain: '06-frontend-browser-web',
    enabled: true,
    language: 'en',
    note: '1,000+ 블록 중 개념 강의(lecture)·랩·워크숍을 블록당 2개씩 표본 수집.',
    maxDocs: 520,
    maxPerBlock: 2,
    extractMode: 'fcc',
    include: [/^curriculum\/challenges\/english\/blocks\/.+\/[^/]+\.md$/i],
    exclude: [
      /\/blocks\/(en-b1-|learn-greetings|learn-determiners|learn-how-to-use|learn-about-speculation|learn-how-to-express|learn-common-phrasal|learn-present-perfect|learn-english)/i,
      /\/blocks\/(daily-coding-challenges|rosetta-code)/i,
    ],
    priorityPrefixes: ['curriculum/challenges/english/blocks/'],
    titleNoise: /^(introduction|overview|summary|conclusion|what is .{0,3})$/i,
    requireTechnical: true,
  },
  {
    id: 'florinpop17/app-ideas',
    repo: 'florinpop17/app-ideas',
    name: 'app-ideas — 91개 앱 스펙에서 설계 요구사항 추출',
    tier: 'A',
    repoUrl: 'https://github.com/florinpop17/app-ideas',
    defaultBranch: 'master',
    sparsePaths: ['Projects'],
    domain: '07-backend-distributed-systems',
    enabled: true,
    language: 'en',
    note: '앱 아이디어 자체가 아니라 상태 머신·브라우저 API·실시간 동기화·엣지 케이스 요구사항을 추출.',
    maxDocs: 110,
    extractMode: 'document',
    include: [/^Projects\/.*\.md$/i],
    exclude: [/README\.md$/i],
    priorityPrefixes: ['Projects/3-Advanced/', 'Projects/2-Intermediate/', 'Projects/1-Beginner/'],
    headingDrop: /^(useful links|links|credits?|acknowledgements?)$/i,
    titleNoise: /^(useful links|links|credits?)$/i,
    requireTechnical: false,
  },
  {
    id: 'papers-we-love/papers-we-love',
    repo: 'papers-we-love/papers-we-love',
    name: 'papers-we-love — 고전 CS 논문 해부',
    tier: 'B',
    repoUrl: 'https://github.com/papers-we-love/papers-we-love',
    defaultBranch: 'main',
    sparsePaths: ['distributed_systems', 'datastores', 'caching', 'concurrency'],
    domain: '11-classic-cs-papers',
    enabled: true,
    language: 'en',
    note: 'Dynamo, Raft, Paxos, MapReduce, Bigtable, LSM-Tree 등 논문의 문제·아이디어·트레이드오프.',
    maxDocs: 120,
    extractMode: 'sections',
    include: [/^[^/]+\/README\.md$/i],
    exclude: [
      /^(sports_analytics|gamification|affective_computing|computational_creativity)\//i,
      /^README\.md$/i,
    ],
    priorityPrefixes: [
      'distributed_systems/',
      'datastores/',
      'consensus/',
      'caching/',
      'concurrency/',
      'networks/',
      'operating_systems/',
      'data_structures/',
      'cryptography/',
      'security/',
      'memory_management/',
      'garbage_collection/',
      'languages-theory/',
      'virtual_machines/',
      'faults_and_verification/',
    ],
    headingDrop: /^(papers?|resources?|contributing|license|table of contents|other)$/i,
    titleNoise: /^(papers?|resources?|contributing|license|table of contents|other)$/i,
    requireTechnical: false,
  },
  {
    id: 'trimstray/the-book-of-secret-knowledge',
    repo: 'trimstray/the-book-of-secret-knowledge',
    name: 'the-book-of-secret-knowledge — 셸·리눅스·보안 실전 원리',
    tier: 'B',
    repoUrl: 'https://github.com/trimstray/the-book-of-secret-knowledge',
    defaultBranch: 'master',
    sparsePaths: ['README.md'],
    domain: '10-linux-shell-devops',
    enabled: true,
    language: 'en',
    note: '4,443줄 README 중 셸 원라이너·함수·개념 가이드만 남기고 도구/뉴스/채널 목록은 감사 기록 후 제외.',
    maxDocs: 1,
    extractMode: 'sections',
    include: [/^README\.md$/i],
    exclude: [],
    priorityPrefixes: ['README.md'],
    headingDrop:
      /^(cli tools|gui tools|web tools|your daily knowledge|blogs|podcasts|videos|contributors?|license|other|contents?)$/i,
    titleNoise: /^(cli tools|gui tools|web tools|blogs|podcasts|videos|license)$/i,
    requireTechnical: true,
  },
  {
    id: 'sindresorhus/awesome',
    repo: 'sindresorhus/awesome',
    name: 'awesome — 큐레이션 링크 인덱스(감사 대상)',
    tier: 'C',
    repoUrl: 'https://github.com/sindresorhus/awesome',
    defaultBranch: 'main',
    sparsePaths: ['readme.md'],
    domain: null,
    enabled: true,
    language: 'en',
    note: '목록성 README. 링크 밀도 게이트키퍼로 대부분 탈락시키고, 탈락 사유를 감사 로그에 남긴다.',
    maxDocs: 1,
    extractMode: 'sections',
    include: [/^readme(\.md)?$/i],
    exclude: [],
    priorityPrefixes: ['readme.md'],
    titleNoise: /^(contents?|contributing|license|footnotes?)$/i,
    requireTechnical: false,
  },
  {
    id: 'DopplerHQ/awesome-interview-questions',
    repo: 'DopplerHQ/awesome-interview-questions',
    name: 'awesome-interview-questions — 질문 링크 인덱스(감사 대상)',
    tier: 'C',
    repoUrl: 'https://github.com/DopplerHQ/awesome-interview-questions',
    defaultBranch: 'master',
    sparsePaths: ['README.md'],
    domain: null,
    enabled: true,
    language: 'en',
    note: '357개 링크 목록. 링크 밀도 게이트키퍼로 목록성 섹션을 제외하고, 구시대 프레임워크는 명시적으로 차단.',
    maxDocs: 1,
    extractMode: 'sections',
    include: [/^README\.md$/i],
    exclude: [],
    priorityPrefixes: ['README.md'],
    headingDrop:
      /^(angularjs|backbonejs|emberjs|knockoutjs|jquery|coffeescript|flash|less|contributing|license|table of contents)$/i,
    titleNoise: /^(angularjs|backbonejs|emberjs|knockoutjs|jquery|coffeescript|flash|less)$/i,
    requireTechnical: false,
  },
];

export function getSourceConfig(id: string): SourceConfig | null {
  return SOURCE_REGISTRY.find((source) => source.id === id) ?? null;
}

export function enabledSources(): SourceConfig[] {
  return SOURCE_REGISTRY.filter((source) => source.enabled);
}

const FCC_CS_PATTERN =
  /javascript|python|css|html|react|node|express|sql|database|relational|security|regex|algorithm|data-structure|typescript|web|accessib|api|backend|frontend|git|bash|linux|docker|testing|debug|http|async|dom|event|function|object|class|array|string|number|loop|condition|error|module|json|quality|a11y|semantic|flexbox|grid|box-model|variable|animation|form/i;

const FCC_LANGUAGE_PATTERN =
  /(^|\/)(en-b1-|learn-(greetings|determiners|how-to-use|about-speculation|how-to-express|common-phrasal|present-perfect|english))/i;

export function scoreCandidatePath(path: string, source: SourceConfig): number {
  let score = 1000;
  const prefixIndex = source.priorityPrefixes.findIndex((prefix) => path.startsWith(prefix));
  if (prefixIndex >= 0) score -= (source.priorityPrefixes.length - prefixIndex) * 12;
  const depth = path.split('/').length;
  score -= depth * 2;
  if (source.extractMode === 'fcc') {
    const block = path.split('/')[4] ?? '';
    if (/^lecture-/.test(block)) score += 120;
    else if (/^lab-/.test(block)) score += 90;
    else if (/^workshop-/.test(block)) score += 80;
    else if (/^review-|^quiz-/.test(block)) score += 60;
    if (FCC_CS_PATTERN.test(block)) score += 100;
    if (FCC_LANGUAGE_PATTERN.test(block)) score -= 500;
  }
  if (/README\.md$/i.test(path)) score += 20;
  if (/index\.md$/i.test(path)) score -= 10;
  if (/(changelog|contributing|code_of_conduct|security\.md|license)/i.test(path)) score -= 80;
  return score;
}

export function selectDocumentPaths(
  paths: string[],
  source: SourceConfig,
  maxDocs = source.maxDocs
): string[] {
  const candidates = paths
    .filter((path) => MARKDOWN.test(path))
    .filter((path) => source.include.some((pattern) => pattern.test(path)))
    .filter((path) => !source.exclude.some((pattern) => pattern.test(path)))
    .map((path) => ({ path, score: scoreCandidatePath(path, source) }))
    .sort((a, b) => b.score - a.score || a.path.localeCompare(b.path));

  if (!source.maxPerBlock) {
    return candidates.slice(0, maxDocs).map((item) => item.path);
  }

  const perBlock = new Map<string, number>();
  const selected: string[] = [];
  for (const candidate of candidates) {
    const block = candidate.path.split('/')[4] ?? candidate.path;
    const count = perBlock.get(block) ?? 0;
    if (count >= source.maxPerBlock) continue;
    perBlock.set(block, count + 1);
    selected.push(candidate.path);
    if (selected.length >= maxDocs) break;
  }
  return selected;
}
