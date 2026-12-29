// attachments.ts - 게시글·댓글 미디어 첨부의 모델 전달(멀티모달 이해) 및 프롬프트 요약

import type { BoardAttachment } from '../types.ts';

export const MEDIA_BUCKET = 'agent-board-media';
export const MAX_ATTACHMENT_BYTES = 50 * 1024 * 1024;
/** 모델 이해용으로 게이트웨이에 1회에 전달하는 최대 바이트 (base64 인코딩 팽창 고려) */
export const MEDIA_MODEL_MAX_BYTES = 15 * 1024 * 1024;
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

/**
 * 본문 중간에 삽입된 인라인 첨부 토큰(`[[attach:<id>]]`)을 사람이 읽기 쉬운
 * `[첨부: 파일명]` 텍스트로 바꾼다. 프롬프트·요약에서 내부 ID가 노출되지 않게 한다.
 */
export function resolveInlineAttachmentTokens(
  text: string,
  attachments: BoardAttachment[] = []
): string {
  if (!text || !text.includes('[[attach:')) return text;
  const byId = new Map(attachments.map((a) => [a.id, a]));
  return text.replace(/\[\[attach:([A-Za-z0-9_-]+)\]\]/g, (_token, id: string) => {
    const attachment = byId.get(id);
    return attachment ? `[첨부: ${attachment.file_name}]` : '[첨부]';
  });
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
  /**
   * 이미지·오디오 첨부 이해에 명시 지정할 게이트웨이 모델.
   * 미지정 시 게이트웨이가 비전 후보를 자동 라우팅하며 실패 시도마다 로그가 쌓인다.
   */
  model?: string;
  /** 영상 첨부 이해에 명시 지정할 모델(미지정 시 게이트웨이 자동 라우팅) */
  videoModel?: string;
  fetchImpl?: typeof fetch;
  maxBytes?: number;
  /** 첨부 1건당 게이트웨이 호출 제한 시간(ms, 기본 60초) */
  timeoutMs?: number;
  /** 첨부 전체 이해 단계의 총 제한 시간(ms, 기본 120초) */
  maxTotalMs?: number;
  /** 첨부 1건당 모델 전달 최대 바이트 (기본 MEDIA_MODEL_MAX_BYTES) */
  maxModelBytes?: number;
  /** 영상 첨부를 모델에 전달할지 여부 (기본 true) */
  includeVideo?: boolean;
  /** 오디오 첨부를 모델에 전달할지 여부 (기본 true) */
  includeAudio?: boolean;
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
  const maxBytes = Math.min(
    options.maxBytes ?? MAX_ATTACHMENT_BYTES,
    options.maxModelBytes ?? MEDIA_MODEL_MAX_BYTES
  );
  const timeoutMs = options.timeoutMs ?? 60_000;
  const maxTotalMs = options.maxTotalMs ?? 120_000;
  const includeVideo = options.includeVideo ?? true;
  const includeAudio = options.includeAudio ?? true;
  const results: MediaUnderstandingResult[] = [];
  const startedAt = Date.now();
  let processed = 0;

  for (const attachment of attachments) {
    if (attachment.kind === 'file') continue;
    if (attachment.kind === 'video' && !includeVideo) continue;
    if (attachment.kind === 'audio' && !includeAudio) continue;
    processed += 1;
    if (processed > MAX_ATTACHMENTS_PER_TARGET) {
      results.push({
        attachmentId: attachment.id,
        fileName: attachment.file_name,
        kind: attachment.kind,
        summary: '',
        error: `첨부가 한 번에 처리할 수 있는 개수(${MAX_ATTACHMENTS_PER_TARGET}개)를 초과해 건너뛰었어요.`,
      });
      continue;
    }
    if (Date.now() - startedAt >= maxTotalMs) {
      results.push({
        attachmentId: attachment.id,
        fileName: attachment.file_name,
        kind: attachment.kind,
        summary: '',
        error: `첨부 이해 전체 제한 시간(${Math.round(maxTotalMs / 1000)}초)을 초과해 건너뛰었어요.`,
      });
      continue;
    }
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
    if (!options.gatewayUrl) {
      results.push({
        attachmentId: attachment.id,
        fileName: attachment.file_name,
        kind: attachment.kind,
        summary: '',
        error: 'AI Gateway URL이 설정되지 않아 첨부를 이해할 수 없어요.',
      });
      continue;
    }
    const remainingMs = Math.max(1_000, maxTotalMs - (Date.now() - startedAt));
    const attemptTimeoutMs = Math.min(timeoutMs, remainingMs);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), attemptTimeoutMs);
    try {
      const bytes = await loadBytes(attachment);
      if (!bytes || bytes.length === 0) {
        throw new Error('저장소에서 첨부 파일을 읽지 못했어요.');
      }
      const base64 = Buffer.from(bytes).toString('base64');
      // 이미지·오디오는 지정 모델로 바로 보내 자동 라우팅 후보 연쇄(실패 로그 도배)를 피한다.
      // 영상은 지정 모델(영상 미지원 모델일 수 있음)이 없으면 기존처럼 자동 라우팅에 맡긴다.
      const requestModel = attachment.kind === 'video' ? options.videoModel : options.model;
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (options.gatewaySecret) headers.Authorization = `Bearer ${options.gatewaySecret}`;
      const response = await fetchImpl(
        `${options.gatewayUrl.replace(/\/+$/, '')}/v1/chat/completions`,
        {
          method: 'POST',
          headers,
          signal: controller.signal,
          body: JSON.stringify({
            ...(requestModel ? { model: requestModel } : {}),
            messages: [{ role: 'user', content: buildContentParts(attachment, base64) }],
            max_tokens: 1024,
            stream: false,
          }),
        }
      );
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
      const isAbort = error instanceof Error && error.name === 'AbortError';
      results.push({
        attachmentId: attachment.id,
        fileName: attachment.file_name,
        kind: attachment.kind,
        summary: '',
        error: isAbort
          ? `게이트웨이 응답이 ${Math.round(attemptTimeoutMs / 1000)}초 안에 오지 않아 첨부 이해를 건너뛰었어요.`
          : error instanceof Error
            ? error.message
            : String(error),
      });
    } finally {
      clearTimeout(timer);
    }
  }
  return results;
}

/** 프롬프트에 삽입할 첨부 섹션을 만든다. */
export function renderAttachmentSection(
  attachments: BoardAttachment[],
  understanding: MediaUnderstandingResult[] = [],
  heading = '### 첨부 미디어'
): string[] {
  if (attachments.length === 0) return [];
  const lines = ['', heading, ...describeAttachments(attachments)];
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
