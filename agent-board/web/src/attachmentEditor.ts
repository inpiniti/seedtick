// attachmentEditor.ts - 인라인 첨부 토큰 변환·파일 크기 표기 등 순수 유틸 함수

const INLINE_TOKEN_RE = /\[\[attach:([A-Za-z0-9_-]+)\]\]/g;

/** 본문 중간에 삽입한 첨부를 가리키는 토큰 문자열을 만든다. */
export function makeInlineAttachmentToken(id: string): string {
  return `[[attach:${id}]]`;
}

export interface InlineBodySegment {
  type: 'text' | 'attachment';
  /** type === 'text'일 때 원문 텍스트 */
  text?: string;
  /** type === 'attachment'일 때 첨부 ID */
  attachmentId?: string;
  /** type === 'attachment'일 때 원래 토큰 문자열 */
  token?: string;
}

/** 본문 문자열을 일반 텍스트와 인라인 첨부 토큰 구간으로 나눈다. */
export function parseInlineBody(body: string): InlineBodySegment[] {
  const segments: InlineBodySegment[] = [];
  if (!body) return segments;
  let lastIndex = 0;
  for (const match of body.matchAll(INLINE_TOKEN_RE)) {
    const index = match.index ?? 0;
    if (index > lastIndex) {
      segments.push({ type: 'text', text: body.slice(lastIndex, index) });
    }
    segments.push({
      type: 'attachment',
      attachmentId: match[1],
      token: match[0],
    });
    lastIndex = index + match[0].length;
  }
  if (lastIndex < body.length) {
    segments.push({ type: 'text', text: body.slice(lastIndex) });
  }
  return segments;
}

/** 본문에 인라인으로 삽입된 첨부 ID 목록을 중복 없이 순서대로 돌려준다. */
export function collectInlineAttachmentIds(body: string): string[] {
  const ids: string[] = [];
  for (const match of body.matchAll(INLINE_TOKEN_RE)) {
    const id = match[1];
    if (id && !ids.includes(id)) ids.push(id);
  }
  return ids;
}

/**
 * 임시(로컬) 첨부 ID를 실제 업로드된 첨부 ID로 치환한다.
 * 매핑에 없는 ID(업로드되지 않은 첨부)는 제거한다.
 */
export function replaceInlineAttachmentIds(
  body: string,
  idMap: Record<string, string>
): string {
  return body.replace(INLINE_TOKEN_RE, (token, id: string) => {
    const mapped = idMap[id];
    return mapped ? makeInlineAttachmentToken(mapped) : '';
  });
}

/** 본문에서 특정 첨부 토큰을 제거한다. */
export function removeInlineAttachmentToken(body: string, attachmentId: string): string {
  return body.replace(
    new RegExp(`\\[\\[attach:${escapeRegExp(attachmentId)}\\]\\]`, 'g'),
    ''
  );
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** 파일 크기를 화면 표시용 문자열로 바꾼다. (예: 89 KB, 1.2 MB) */
export function formatAttachmentSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/** MIME 타입을 첨부 종류로 분류한다. */
export function attachmentKindFromMime(mimeType: string): 'image' | 'video' | 'audio' | 'file' {
  const mime = mimeType.trim().toLowerCase();
  if (mime.startsWith('image/')) return 'image';
  if (mime.startsWith('video/')) return 'video';
  if (mime.startsWith('audio/')) return 'audio';
  return 'file';
}

/** 붙여넣기한 파일에 MIME/이름이 비어 있을 때 보정한 새 File을 만든다. */
export function normalizePastedFile(file: File, fallbackMime?: string): File {
  const mime = (file.type || fallbackMime || '').trim().toLowerCase();
  const hasName = Boolean(file.name && file.name !== 'blob');
  if (hasName && file.type === mime) return file;
  let name = hasName ? file.name : `pasted-${Date.now()}`;
  if (!/\.[A-Za-z0-9]+$/.test(name)) {
    const ext = mime.split('/')[1]?.split(';')[0] ?? 'bin';
    name = `${name}.${ext === 'jpeg' ? 'jpg' : ext}`;
  }
  return new File([file], name, {
    type: mime || 'application/octet-stream',
    lastModified: file.lastModified || Date.now(),
  });
}
