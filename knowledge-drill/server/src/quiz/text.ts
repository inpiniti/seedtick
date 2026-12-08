const STOPWORDS = new Set([
  'the',
  'and',
  'for',
  'with',
  'that',
  'this',
  'from',
  'into',
  'when',
  'what',
  'why',
  'how',
  'are',
  'is',
  'of',
  'to',
  'in',
  'on',
  'it',
  'as',
  'by',
  'or',
  'be',
  'can',
  'will',
  'not',
  '사용',
  '경우',
  '때문',
  '그리고',
  '또는',
  '하는',
  '있는',
  '되는',
  '이다',
  '한다',
  '합니다',
  '있습니다',
  '습니다',
]);

export function stripMarkdown(markdown: string): string {
  return markdown
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/<[^>]+>/g, ' ')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/^>\s?/gm, '')
    .replace(/[*_~|]/g, ' ')
    .replace(/\r/g, '')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function firstParagraph(markdown: string, maxLength = 320): string {
  const cleaned = stripMarkdown(markdown);
  const paragraphs = cleaned
    .split(/\n{2,}/)
    .map((paragraph) => paragraph.trim())
    .filter((paragraph) => paragraph.length >= 40);
  const text = paragraphs[0] ?? cleaned;
  return truncate(text, maxLength);
}

export function truncate(text: string, maxLength: number): string {
  const normalized = text.replace(/\s+/g, ' ').trim();
  if (normalized.length <= maxLength) return normalized;
  return `${normalized.slice(0, maxLength - 1).trimEnd()}…`;
}

export function normalizeAnswer(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFKC')
    .replace(/[\s\-_.,:;!?'"`()[\]{}<>/\\|*~^+=]/g, '')
    .trim();
}

export function answersMatch(
  userAnswer: string,
  correctAnswer: string,
  aliases: string[] = []
): boolean {
  const user = normalizeAnswer(userAnswer);
  if (!user) return false;
  const candidates = [correctAnswer, ...aliases].map(normalizeAnswer).filter(Boolean);
  return candidates.some((candidate) => {
    if (user === candidate) return true;
    if (user.includes(candidate) || candidate.includes(user)) {
      return Math.min(user.length, candidate.length) >= Math.max(3, candidate.length * 0.6);
    }
    return levenshtein(user, candidate) <= Math.max(1, Math.floor(candidate.length * 0.18));
  });
}

export function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  if (a.length === 0) return b.length;
  if (b.length === 0) return a.length;
  let previous = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i += 1) {
    const current = [i];
    for (let j = 1; j <= b.length; j += 1) {
      current[j] = Math.min(
        previous[j] + 1,
        current[j - 1] + 1,
        previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)
      );
    }
    previous = current;
  }
  return previous[b.length];
}

export function keywords(text: string, limit = 12): string[] {
  const tokens = stripMarkdown(text)
    .toLowerCase()
    .split(/[^a-z0-9\uac00-\ud7a3+#.-]+/g)
    .map((token) => token.replace(/^[.-]+|[.-]+$/g, ''))
    .filter((token) => token.length >= 2)
    .filter((token) => !STOPWORDS.has(token))
    .filter((token) => !/^\d+$/.test(token));
  const unique: string[] = [];
  for (const token of tokens) {
    if (!unique.includes(token)) unique.push(token);
    if (unique.length >= limit) break;
  }
  return unique;
}

export function splitSentences(text: string): string[] {
  return stripMarkdown(text)
    .split(/(?<=[.!?。！？])\s+|\n+/g)
    .map((sentence) => sentence.trim())
    .filter((sentence) => sentence.length > 0);
}

export function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}
