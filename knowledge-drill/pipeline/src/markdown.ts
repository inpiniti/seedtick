export interface FrontmatterResult {
  data: Record<string, string>;
  body: string;
  bodyStartLine: number;
}

export interface MarkdownSection {
  heading: string;
  headingPath: string;
  level: number;
  body: string;
  line: number;
}

export function parseFrontmatter(markdown: string): FrontmatterResult {
  const normalized = markdown.replace(/\r\n/g, '\n');
  if (!normalized.startsWith('---\n')) {
    return { data: {}, body: normalized, bodyStartLine: 1 };
  }
  const end = normalized.indexOf('\n---', 4);
  if (end < 0) return { data: {}, body: normalized, bodyStartLine: 1 };
  const raw = normalized.slice(4, end);
  const data: Record<string, string> = {};
  for (const line of raw.split('\n')) {
    const match = line.match(/^([A-Za-z0-9_-]+):\s*(.*)$/);
    if (!match) continue;
    let value = match[2].trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    data[match[1]] = value;
  }
  const body = normalized.slice(end + 4).replace(/^\n/, '');
  return { data, body, bodyStartLine: normalized.slice(0, end + 4).split('\n').length };
}

export function cleanHeading(raw: string): string {
  return raw
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/[*_~]/g, '')
    .replace(/^#+\s*/, '')
    .replace(/^\d+(\.\d+)*[.)]?\s+/, '')
    .replace(/^[一二三四五六七八九十]+[、.]\s*/, '')
    .replace(/\s+/g, ' ')
    .replace(/[:：]\s*$/, '')
    .trim();
}

function isNoiseHeading(raw: string): boolean {
  const heading = raw.trim();
  return (
    /^#+\s*--/.test(heading) ||
    /^#+\s*:::/.test(heading) ||
    /^#+\s*$/.test(heading) ||
    /^#+\s*(table of contents|contents|목차)$/i.test(heading)
  );
}

export function splitMarkdownSections(markdown: string): MarkdownSection[] {
  const normalized = markdown.replace(/\r\n/g, '\n');
  const lines = normalized.split('\n');
  const sections: MarkdownSection[] = [];
  const stack: { level: number; text: string }[] = [];
  let current: MarkdownSection | null = null;
  let currentBody: string[] = [];
  let inFence = false;
  let fenceMarker = '';

  const flush = () => {
    if (!current) return;
    const body = currentBody.join('\n').trim();
    sections.push({ ...current, body });
    current = null;
    currentBody = [];
  };

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    const fence = line.match(/^\s*(```+|~~~+)/);
    if (fence) {
      if (!inFence) {
        inFence = true;
        fenceMarker = fence[1][0];
      } else if (fence[1][0] === fenceMarker) {
        inFence = false;
        fenceMarker = '';
      }
      currentBody.push(line);
      continue;
    }
    if (inFence) {
      currentBody.push(line);
      continue;
    }

    const heading = line.match(/^(#{1,4})\s+(.+)$/);
    if (!heading) {
      currentBody.push(line);
      continue;
    }
    if (isNoiseHeading(line)) {
      currentBody.push(line);
      continue;
    }
    const level = heading[1].length;
    const text = cleanHeading(heading[2]);
    if (!text) {
      currentBody.push(line);
      continue;
    }

    flush();
    while (stack.length > 0 && stack[stack.length - 1].level >= level) stack.pop();
    stack.push({ level, text });
    const headingPath = stack.map((item) => item.text).join(' > ');
    current = { heading: text, headingPath, level, body: '', line: index + 1 };
  }
  flush();
  return sections;
}

export function extractCodeBlocks(markdown: string): { language: string; code: string }[] {
  const blocks: { language: string; code: string }[] = [];
  const pattern = /```([^\n`]*)\n([\s\S]*?)```/g;
  for (const match of markdown.matchAll(pattern)) {
    const language = match[1].trim().split(/\s+/)[0] ?? '';
    const code = match[2].replace(/\s+$/, '');
    if (code.trim()) blocks.push({ language, code });
  }
  return blocks;
}

export function extractFirstTable(markdown: string): string | null {
  const lines = markdown.split('\n');
  const collected: string[] = [];
  let inTable = false;
  for (const line of lines) {
    const isRow = /^\s*\|.*\|\s*$/.test(line);
    if (isRow) {
      collected.push(line);
      inTable = true;
    } else if (inTable) {
      break;
    }
  }
  if (collected.length < 3) return null;
  return collected.join('\n');
}

export function isCjkHeavy(text: string): boolean {
  const cjk = (text.match(/[\u4e00-\u9fff]/g) ?? []).length;
  return cjk > Math.max(20, text.length * 0.08);
}

export function isKoreanHeavy(text: string): boolean {
  const korean = (text.match(/[\uac00-\ud7a3]/g) ?? []).length;
  return korean > Math.max(20, text.length * 0.08);
}

export function splitLongBody(body: string, maxLength = 12_000): string[] {
  if (body.length <= maxLength) return [body.trim()].filter(Boolean);
  const paragraphs = body.split(/\n{2,}/);
  const chunks: string[] = [];
  let current: string[] = [];
  let currentLength = 0;
  for (const paragraph of paragraphs) {
    if (currentLength + paragraph.length > maxLength && current.length > 0) {
      chunks.push(current.join('\n\n').trim());
      current = [];
      currentLength = 0;
    }
    if (paragraph.length > maxLength) {
      for (let offset = 0; offset < paragraph.length; offset += maxLength) {
        chunks.push(paragraph.slice(offset, offset + maxLength));
      }
      continue;
    }
    current.push(paragraph);
    currentLength += paragraph.length + 2;
  }
  if (current.length > 0) chunks.push(current.join('\n\n').trim());
  return chunks.filter(Boolean);
}

export function markdownExcerpt(markdown: string, maxLength: number): string {
  const withoutBadges = markdown
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/<img[^>]*>/gi, ' ')
    .replace(/<p[^>]*>/gi, ' ');
  const paragraphs = withoutBadges
    .split(/\n{2,}/)
    .map((paragraph) => paragraph.trim())
    .filter((paragraph) => paragraph.length > 0 && !/^\s*\|.*\|\s*$/.test(paragraph));
  const text = paragraphs
    .map((paragraph) =>
      paragraph
        .replace(/```[\s\S]*?```/g, ' ')
        .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
        .replace(/`([^`]+)`/g, '$1')
        .replace(/<[^>]+>/g, ' ')
        .replace(/^[>#*\-\s]+/gm, '')
        .replace(/[*_~]/g, '')
        .replace(/\s+/g, ' ')
        .trim()
    )
    .filter((paragraph) => paragraph.length >= 30);
  const first = text[0] ?? '';
  if (first.length <= maxLength) return first;
  return `${first.slice(0, maxLength - 1).trimEnd()}…`;
}
