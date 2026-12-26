// SessionKey.ts - 대화/세션 선호도(스티키 라우팅)용 안정 키 유도
import { createHash } from 'node:crypto';
import type { ChatRequest } from '../types.ts';

const MAX_EXPLICIT_SESSION_KEY_LENGTH = 200;

export interface AnthropicSessionSource {
  system?: unknown;
  tools?: unknown;
  messages?: Array<{ role?: unknown; content?: unknown }>;
  metadata?: unknown;
}

/** 클라이언트가 명시한 세션/대화 ID 헤더를 정리한다. */
export function normalizeExplicitSessionKey(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  return trimmed.slice(0, MAX_EXPLICIT_SESSION_KEY_LENGTH);
}

function stableStringify(value: unknown): string {
  if (value === undefined) return 'null';
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  const record = value as Record<string, unknown>;
  const entries = Object.keys(record)
    .filter((key) => record[key] !== undefined)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${stableStringify(record[key])}`);
  return `{${entries.join(',')}}`;
}

function hashSessionMaterial(material: unknown): string | undefined {
  const serialized = stableStringify(material);
  if (!serialized || serialized === 'null' || serialized === '{}' || serialized === '[]') {
    return undefined;
  }
  return createHash('sha256').update(serialized).digest('hex').slice(0, 32);
}

function readMetadataString(metadata: unknown, key: string): string | undefined {
  if (!metadata || typeof metadata !== 'object') return undefined;
  const value = (metadata as Record<string, unknown>)[key];
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

/**
 * 대화의 안정적인 앞부분(시스템 + 도구 + 첫 사용자 메시지)으로 세션 키를 만든다.
 * 뒤에 추가되는 대화 턴(도구 결과, 어시스턴트 응답 등)은 키에 포함하지 않는다.
 */
export function deriveSessionKeyFromConversationParts(parts: {
  system?: unknown;
  tools?: unknown;
  firstUserMessage?: unknown;
  fallbackUserId?: unknown;
}): string | undefined {
  if (parts.firstUserMessage !== undefined) {
    return hashSessionMaterial({
      system: parts.system ?? null,
      tools: parts.tools ?? null,
      firstUserMessage: parts.firstUserMessage,
    });
  }
  if (parts.fallbackUserId !== undefined) {
    return hashSessionMaterial({ fallbackUserId: parts.fallbackUserId });
  }
  if (parts.system !== undefined || parts.tools !== undefined) {
    return hashSessionMaterial({
      system: parts.system ?? null,
      tools: parts.tools ?? null,
    });
  }
  return undefined;
}

/** ChatRequest(OpenAI 호환)에서 안정 세션 키를 유도한다. */
export function deriveSessionKeyFromChatRequest(request: ChatRequest): string | undefined {
  const system = request.messages
    .filter((message) => message.role === 'system')
    .map((message) => message.content);
  const firstUser = request.messages.find((message) => message.role === 'user')?.content;
  const requestUser = (request as { user?: unknown }).user;
  return deriveSessionKeyFromConversationParts({
    system: system.length > 0 ? system : undefined,
    tools: request.tools?.length ? request.tools : undefined,
    firstUserMessage: firstUser,
    fallbackUserId:
      typeof requestUser === 'string' && requestUser.trim() ? requestUser.trim() : undefined,
  });
}

/** Anthropic Messages 원문 바디에서 안정 세션 키를 유도한다. */
export function deriveSessionKeyFromAnthropicRequest(
  input: AnthropicSessionSource
): string | undefined {
  const firstUserMessage = input.messages?.find((message) => message.role === 'user')?.content;
  const metadata = input.metadata;
  const metadataSession =
    readMetadataString(metadata, 'session_id') ?? readMetadataString(metadata, 'user_id');
  return deriveSessionKeyFromConversationParts({
    system: input.system,
    tools: input.tools,
    firstUserMessage,
    fallbackUserId: metadataSession,
  });
}
