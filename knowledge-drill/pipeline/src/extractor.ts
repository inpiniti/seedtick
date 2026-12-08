import type { AtomInput } from '../../server/src/db/atoms.ts';
import { inferDomain, shortHash } from '../../server/src/domain/taxonomy.ts';
import { keywords } from '../../server/src/quiz/text.ts';
import { gateContent } from './gatekeeper.ts';
import {
  extractCodeBlocks,
  extractFirstTable,
  isCjkHeavy,
  isKoreanHeavy,
  markdownExcerpt,
  parseFrontmatter,
  splitLongBody,
  splitMarkdownSections,
} from './markdown.ts';
import type { SourceConfig } from './registry.ts';

export interface DocumentInput {
  repo: string;
  path: string;
  fallbackTitle: string;
  markdown: string;
  commit: string | null;
  source: SourceConfig;
}

export interface ExtractedAtom {
  draft: AtomInput;
  anchor: string;
  sectionTitle: string;
}

export interface OutlineRecord {
  headingPath: string;
  level: number;
  status: 'mapped' | 'dropped_noise';
  atomIndexes: number[];
  dropReason: string | null;
}

export interface ExtractionResult {
  atoms: ExtractedAtom[];
  outlines: OutlineRecord[];
  documentDropReason: string | null;
  documentGateScore: number | null;
}

const GENERIC_HEADINGS = new Set(
  [
    'introduction',
    'overview',
    'summary',
    'conclusion',
    'example',
    'examples',
    'usage',
    'syntax',
    'notes',
    'note',
    'references',
    'further reading',
    'related',
    'see also',
    'definition',
    'motivation',
    'background',
    'problem',
    'solution',
    'questions',
    'answers',
    'exercise',
    'exercises',
    'resources',
    'links',
    'credits',
    'contributors',
    'wrap up',
    'wrap-up',
    'recap',
    'key takeaways',
    'frequently asked questions',
    'faq',
    'faqs',
    'test your knowledge',
    'articles',
    'related concepts',
    'common misconceptions',
    'misconceptions',
    'quick reference',
    'best practices',
    'common mistakes',
    'classic interview questions',
    'interview questions',
    'practice questions',
    'comparison table',
    'comparison',
    'summary table',
    'cheat sheet',
    'how it works',
    'how to use',
    'when to use',
    'why use',
    'pros and cons',
    'advantages',
    'disadvantages',
    'browser support',
    'compatibility',
    'specifications',
    'further exploration',
    'more examples',
    'practical example',
    'real world example',
    'real-world example',
    'use cases',
    'common use cases',
    'quiz',
    'challenge',
    'challenges',
    'key concepts',
    'important notes',
    'gotchas',
    'the big picture',
    'mental model',
    'at a glance',
    '도입',
    '개요',
    '요약',
    '결론',
    '예제',
    '사용법',
    '참고',
    '문제',
    '해설',
  ].map((item) => item.toLowerCase())
);

function normalizeTitle(value: string): string {
  return value
    .toLowerCase()
    .replace(/[\s\-_.,:;!?()[\]{}'"`~@#$%^&*+=|\\/<>]+/g, '')
    .trim();
}

function docTitleFromMarkdown(markdown: string, fallback: string): string {
  const heading = markdown.match(/^#\s+(.+)$/m);
  if (heading) return heading[1].replace(/[*_`#]/g, '').trim();
  return fallback;
}

function isGenericHeading(title: string): boolean {
  const normalized = title.toLowerCase().trim();
  if (GENERIC_HEADINGS.has(normalized)) return true;
  if (normalized.length <= 3) return true;
  return false;
}

function collectEnglishTerm(title: string, body: string): string {
  const tokens = `${title} ${body}`
    .match(/\b[A-Z][A-Za-z0-9+#.-]{2,}(?:\s+[A-Z][A-Za-z0-9+#.-]{2,}){0,2}\b/g)
    ?.slice(0, 2);
  if (tokens && tokens.length > 0) return tokens.join(', ').slice(0, 120);
  return /^[\x20-\x7E\s]+$/.test(title) ? title.slice(0, 120) : '';
}

function detectLanguage(text: string): string {
  if (isKoreanHeavy(text)) return 'ko';
  if (isCjkHeavy(text)) return 'zh';
  return 'en';
}

function difficultyFor(body: string, codeCount: number): 1 | 2 | 3 | 4 | 5 {
  let score = 2;
  if (body.length > 1200) score += 1;
  if (body.length > 3500) score += 1;
  if (codeCount > 0) score += 1;
  return Math.max(1, Math.min(5, score)) as 1 | 2 | 3 | 4 | 5;
}

function rubricFor(title: string): string[] {
  return [
    `‘${title}’의 정의와 핵심 용어를 자기 말로 설명할 수 있는가`,
    `‘${title}’의 내부 동작을 순서대로 설명할 수 있는가`,
    `‘${title}’을 언제 쓰고, 어떤 비용·트레이드오프가 있는지 설명할 수 있는가`,
  ];
}

function buildTags(source: SourceConfig, title: string, body: string): string[] {
  const pathTags = source.repo
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .split('-')
    .filter(Boolean);
  const tokens = keywords(`${title} ${body}`, 10);
  return [...new Set([...pathTags, ...tokens])].slice(0, 14);
}

function atomDraft(input: {
  title: string;
  headingPath: string;
  body: string;
  source: SourceConfig;
  path: string;
  commit: string | null;
  line: number;
  language: string;
  index: number;
  totalParts: number;
}): ExtractedAtom {
  const { title, body, source, path, commit, line } = input;
  const finalTitle = input.totalParts > 1 ? `${title} (part ${input.index + 1})` : title;
  const paragraph = markdownExcerpt(body, 420);
  const fallback = markdownExcerpt(body, 260) || title;
  const elevatorPitch =
    paragraph.length >= 24 ? paragraph : `${title} — ${fallback}`.slice(0, 420).trim();
  const inferred = inferDomain(`${finalTitle} ${input.headingPath} ${body.slice(0, 1200)}`);
  const domain =
    source.domain && source.id !== 'florinpop17/app-ideas' ? source.domain : inferred.domain;
  const subdomain =
    inferred.domain === domain ? inferred.subdomain : (source.sparsePaths[0] ?? 'general');
  const codeBlocks = extractCodeBlocks(body);
  const comparisonMd = extractFirstTable(body);
  const codeExampleMd =
    codeBlocks.length > 0 ? `\`\`\`${codeBlocks[0].language}\n${codeBlocks[0].code}\n\`\`\`` : null;
  const language = detectLanguage(body);
  return {
    anchor: `#L${line}`,
    sectionTitle: title,
    draft: {
      title: finalTitle,
      englishTerm: collectEnglishTerm(title, body),
      domain,
      subdomain,
      difficulty: difficultyFor(body, codeBlocks.length),
      frequency: 1,
      elevatorPitch,
      whyNeeded: `‘${finalTitle}’은(는) ${source.repo}의 \`${path}\` 원문 “${input.headingPath}”에서 다뤄요. 원문의 맥락을 그대로 보존한 근거 카드입니다.`,
      mechanismMd: body.trim().slice(0, 24_000),
      comparisonMd,
      codeExampleMd,
      misconceptions: [],
      edgeCasesMd: null,
      rubric: rubricFor(finalTitle),
      sources: [
        {
          repo: source.repo,
          path,
          commit: commit ?? undefined,
          anchor: `#L${line}`,
        },
      ],
      tags: buildTags(source, finalTitle, body),
      language,
      quality: 'imported',
      verifiedGrounding: true,
    },
  };
}

function flattenForFcc(markdown: string): { title: string; body: string } {
  const frontmatter = parseFrontmatter(markdown);
  let body = frontmatter.body;
  const questionsIndex = body.search(/^#\s+--questions--$/m);
  if (questionsIndex >= 0) body = body.slice(0, questionsIndex);
  body = body
    .replace(/^#\s+--interactive--$/gm, '')
    .replace(/^:::\w+/gm, '')
    .replace(/^:::$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  const title =
    frontmatter.data.title?.trim() ||
    body.match(/^#\s+(.+)$/m)?.[1]?.trim() ||
    frontmatter.data.dashedName?.replaceAll('-', ' ') ||
    '개념 강의';
  return { title, body };
}

function extractFccDocument(input: DocumentInput): ExtractionResult {
  const { title, body } = flattenForFcc(input.markdown);
  const gate = gateContent({
    title,
    markdown: body,
    requireTechnical: input.source.requireTechnical ?? true,
    minChars: 220,
  });
  if (!gate.keep) {
    return {
      atoms: [],
      outlines: [
        {
          headingPath: title,
          level: 1,
          status: 'dropped_noise',
          atomIndexes: [],
          dropReason: gate.reason,
        },
      ],
      documentDropReason: gate.reason,
      documentGateScore: gate.score,
    };
  }
  const parts = splitLongBody(body, 12_000);
  const atoms = parts.map((part, index) =>
    atomDraft({
      title,
      headingPath: title,
      body: part,
      source: input.source,
      path: input.path,
      commit: input.commit,
      line: 1,
      language: 'en',
      index,
      totalParts: parts.length,
    })
  );
  return {
    atoms,
    outlines: [
      {
        headingPath: title,
        level: 1,
        status: 'mapped',
        atomIndexes: atoms.map((_, index) => index),
        dropReason: null,
      },
    ],
    documentDropReason: null,
    documentGateScore: gate.score,
  };
}

function extractDocument(input: DocumentInput): ExtractionResult {
  const frontmatter = parseFrontmatter(input.markdown);
  const title =
    frontmatter.data.title?.trim() || docTitleFromMarkdown(frontmatter.body, input.fallbackTitle);
  const body = frontmatter.body.trim();
  const gate = gateContent({
    title,
    markdown: body,
    requireTechnical: input.source.requireTechnical ?? false,
    minChars: 240,
  });
  if (!gate.keep) {
    return {
      atoms: [],
      outlines: [
        {
          headingPath: title,
          level: 1,
          status: 'dropped_noise',
          atomIndexes: [],
          dropReason: gate.reason,
        },
      ],
      documentDropReason: gate.reason,
      documentGateScore: gate.score,
    };
  }
  const parts = splitLongBody(body, 12_000);
  const prefix = input.source.id === 'florinpop17/app-ideas' ? `${title} — 설계 요구사항` : title;
  const atoms = parts.map((part, index) =>
    atomDraft({
      title: prefix,
      headingPath: title,
      body: part,
      source: input.source,
      path: input.path,
      commit: input.commit,
      line: 1,
      language: detectLanguage(part),
      index,
      totalParts: parts.length,
    })
  );
  return {
    atoms,
    outlines: [
      {
        headingPath: title,
        level: 1,
        status: 'mapped',
        atomIndexes: atoms.map((_, index) => index),
        dropReason: null,
      },
    ],
    documentDropReason: null,
    documentGateScore: gate.score,
  };
}

function extractSections(input: DocumentInput): ExtractionResult {
  const frontmatter = parseFrontmatter(input.markdown);
  const docTitle =
    input.fallbackTitle ||
    frontmatter.data.title?.trim() ||
    docTitleFromMarkdown(frontmatter.body, input.path.split('/').at(-1) ?? input.path);
  const sections = splitMarkdownSections(frontmatter.body)
    .filter((section) => section.level === 2 || section.level === 3)
    .filter((section) => section.heading.length >= 3 && section.heading.length <= 180)
    .filter((section) => !input.source.headingDrop?.test(section.heading))
    .filter((section) => !input.source.titleNoise?.test(section.heading));

  if (sections.length === 0) {
    return extractDocument(input);
  }

  const atoms: ExtractedAtom[] = [];
  const outlines: OutlineRecord[] = [];
  const seenTitles = new Map<string, number>();
  for (const section of sections) {
    const generic = isGenericHeading(section.heading);
    const baseTitle = generic ? `${docTitle} — ${section.heading}` : section.heading;
    const key = normalizeTitle(baseTitle);
    const seen = seenTitles.get(key) ?? 0;
    seenTitles.set(key, seen + 1);
    const title = seen === 0 ? baseTitle : `${baseTitle} (${seen + 1})`;

    const gate = gateContent({
      title,
      markdown: section.body,
      requireTechnical: input.source.requireTechnical ?? false,
      minChars: 200,
      isSection: true,
    });
    if (!gate.keep) {
      outlines.push({
        headingPath: section.headingPath,
        level: section.level,
        status: 'dropped_noise',
        atomIndexes: [],
        dropReason: gate.reason,
      });
      continue;
    }
    const parts = splitLongBody(section.body, 12_000);
    const startIndex = atoms.length;
    for (let index = 0; index < parts.length; index += 1) {
      atoms.push(
        atomDraft({
          title,
          headingPath: section.headingPath,
          body: parts[index],
          source: input.source,
          path: input.path,
          commit: input.commit,
          line: section.line,
          language: detectLanguage(parts[index]),
          index,
          totalParts: parts.length,
        })
      );
    }
    outlines.push({
      headingPath: section.headingPath,
      level: section.level,
      status: 'mapped',
      atomIndexes: atoms.map((_, index) => index).slice(startIndex),
      dropReason: null,
    });
  }

  return {
    atoms,
    outlines,
    documentDropReason:
      atoms.length === 0 ? '문서의 모든 섹션이 링크 목록·잡음으로 판정됐어요.' : null,
    documentGateScore: atoms.length > 0 ? 3 : 1,
  };
}

export function extractAtomsFromDocument(input: DocumentInput): ExtractionResult {
  if (input.source.extractMode === 'fcc') return extractFccDocument(input);
  if (input.source.extractMode === 'document') return extractDocument(input);
  return extractSections(input);
}

export function extractionFingerprint(atom: ExtractedAtom): string {
  const source = atom.draft.sources?.[0];
  return `${source?.repo ?? ''}:${source?.path ?? ''}:${shortHash(
    normalizeTitle(atom.sectionTitle),
    10
  )}`;
}
