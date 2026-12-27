// attachments.ts - 게시글·댓글 미디어 첨부의 모델 전달(멀티모달 이해) 및 프롬프트 요약

import type { BoardAttachment } from '../types.ts';

export const MEDIA_BUCKET = 'agent-board-media';
export const MAX_ATTACHMENT_BYTES = 50 * 1024 * 1024;
export const MAX_ATTACHMENTS_PER_TARGET = 10;

export const ALLOWED_MEDIA_MIME_TYPES: Record<string, 'image' | 'video' | 'audio'> = {
  'image/png': 'image',
  'image/jpeg': 'image',
  'image/webp': 'image',
  'image/gif': 'image',
  'video/mp4': 'video',
  'video/webm': 'video',
  'video/quicktime': 'video',
  'audio/mpeg': 'audio',
  'audio/wav': 'audio',
  'audio/mp4': 'audio',
  'audio/ogg': 'audio',
  'audio/webm': 'audio',
  'audio/flac': 'audio',
};

export function classifyAttachmentMime(mimeType: string): 'image' | 'video' | 'audio' | 'file' {
  return ALLOWED_MEDIA_MIME_TYPES[mimeType.trim().toLowerCase()] ?? 'file';
}

export function audioFormatFromMime(mimeType: string): string {
  const lower = mimeType.trim().toLowerCase();
  if (lower === 'audio/mpeg') return 'mp3';
  if (lower === 'audio/wav') return 'wav';
  if (lower === 'audio/mp4') return 'm4a';
  if (lower === 'audio/ogg') return 'ogg';
  if (lower === 'audio/webm') return 'webm';
  if (lower === 'audio/flac') return 'flac';
  return 'mp3';
}

/** 첨부 메타데이터를 프롬프트에 넣을 텍스트 목록으로 정리한다. */
export function describeAttachments(attachments: BoardAttachment[]): string[] {
  return attachments.map((a) => {
    const dims = a.width && a.height ? `, ${a.width}x${a.height}` : '';
    const dur = a.duration_seconds ? `, ${a.duration_seconds}s` : '';
    return `- [${a.kind}] ${a.file_name} (${a.mime_type}, ${a.size_bytes} bytes${dims}${dur})`;
  });
}

export interface MediaUnderstandingResult {
  attachmentId: string;
  fileName: string;
  kind: BoardAttachment['kind'];
  summary: string;
  error?: string;
}

export interface MediaUnderstandingOptions {
  gatewayUrl: string;
  gatewaySecret: string;
  model?: string;
  fetchImpl?: typeof fetch;
  maxBytes?: number;
}

function toDataUrl(mimeType: string, base64: string): string {
  return `data:${mimeType};base64,${base64}`;
}

function buildContentParts(
  attachment: BoardAttachment,
  base64: string
): Array<Record<string, unknown>> {
  const prompt = `첨부 파일 '${attachment.file_name}'(${attachment.mime_type})의 내용을 한국어로 간결하게 설명해 주세요. 이미지·영상은 화면에 보이는 핵심 정보(텍스트, UI, 오류 메시지)를, 오디오는 발화 내용을 요약해 주세요.`;
  const parts: Array<Record<string, unknown>> = [];
  if (attachment.kind === 'image') {
    parts.push({ type: 'image_url', image_url: { url: toDataUrl(attachment.mime_type, base64) } });
  } else if (attachment.kind === 'audio') {
    parts.push({
      type: 'input_audio',
      input_audio: { data: base64, format: audioFormatFromMime(attachment.mime_type) },
    });
  } else if (attachment.kind === 'video') {
    parts.push({ type: 'video_url', video_url: { url: toDataUrl(attachment.mime_type, base64) } });
  }
  parts.push({ type: 'text', text: prompt });
  return parts;
}

/**
 * 모델이 처리 가능한 첨부(이미지·오디오·영상)를 reportist-ai-gateway 멀티모달 엔드포인트로
 * 이해시켜 텍스트 요약을 만든다. 실패한 첨부는 오류 메시지만 남기고 전체 실행을 막지 않는다.
 */
export async function understandAttachments(
  attachments: BoardAttachment[],
  loadBytes: (attachment: BoardAttachment) => Promise<Uint8Array | null>,
  options: MediaUnderstandingOptions
): Promise<MediaUnderstandingResult[]> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const maxBytes = options.maxBytes ?? MAX_ATTACHMENT_BYTES;
  const results: MediaUnderstandingResult[] = [];

  for (const attachment of attachments) {
    if (attachment.kind === 'file') continue;
    if (attachment.size_bytes > maxBytes) {
      results.push({
        attachmentId: attachment.id,
        fileName: attachment.file_name,
        kind: attachment.kind,
        summary: '',
        error: `파일이 모델 전달 한도(${Math.round(maxBytes / 1024 / 1024)}MB)를 초과했어요.`,
      });
      continue;
    }
    try {
      const bytes = await loadBytes(attachment);
      if (!bytes || bytes.length === 0) {
        throw new Error('저장소에서 첨부 파일을 읽지 못했어요.');
      }
      const base64 = Buffer.from(bytes).toString('base64');
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (options.gatewaySecret) headers.Authorization = `Bearer ${options.gatewaySecret}`;
      const response = await fetchImpl(`${options.gatewayUrl.replace(/\/+$/, '')}/v1/chat/completions`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          ...(options.model ? { model: options.model } : {}),
          messages: [{ role: 'user', content: buildContentParts(attachment, base64) }],
          max_tokens: 1024,
        }),
      });
      if (!response.ok) {
        const body = await response.text();
        throw new Error(`게이트웨이 응답 HTTP ${response.status}: ${body.slice(0, 200)}`);
      }
      const json = (await response.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
      };
      const summary = json.choices?.[0]?.message?.content?.trim() ?? '';
      results.push({
        attachmentId: attachment.id,
        fileName: attachment.file_name,
        kind: attachment.kind,
        summary: summary || '(모델이 빈 응답을 반환했어요.)',
      });
    } catch (error) {
      results.push({
        attachmentId: attachment.id,
        fileName: attachment.file_name,
        kind: attachment.kind,
        summary: '',
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
  return results;
}

/** 프롬프트에 삽입할 첨부 섹션을 만든다. */
export function renderAttachmentSection(
  attachments: BoardAttachment[],
  understanding: MediaUnderstandingResult[] = []
): string[] {
  if (attachments.length === 0) return [];
  const lines = ['', '### 첨부 미디어', ...describeAttachments(attachments)];
  const byId = new Map(understanding.map((u) => [u.attachmentId, u]));
  for (const attachment of attachments) {
    if (attachment.kind === 'file') continue;
    const result = byId.get(attachment.id);
    if (!result) continue;
    if (result.error) {
      lines.push(`- ${attachment.file_name} 이해 실패: ${result.error}`);
    } else {
      lines.push(`- ${attachment.file_name} 내용 요약: ${result.summary}`);
    }
  }
  return lines;
}
