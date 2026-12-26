// session-key.test.ts - 세션 스티키 라우팅용 세션 키 정규화/유도 테스트
import { describe, expect, test } from 'bun:test';
import {
  deriveSessionKeyFromAnthropicRequest,
  deriveSessionKeyFromChatRequest,
  deriveSessionKeyFromConversationParts,
  normalizeExplicitSessionKey,
} from '../src/domain/proxy/SessionKey.ts';
import type { ChatRequest } from '../src/domain/types.ts';

const TOOL = {
  type: 'function',
  function: {
    name: 'lookup',
    parameters: { type: 'object', properties: { q: { type: 'string' } } },
  },
};

describe('normalizeExplicitSessionKey', () => {
  test('헤더 값을 정리하고 비어 있거나 문자열이 아니면 undefined를 돌려준다', () => {
    expect(normalizeExplicitSessionKey('  session-abc  ')).toBe('session-abc');
    expect(normalizeExplicitSessionKey('')).toBeUndefined();
    expect(normalizeExplicitSessionKey('   ')).toBeUndefined();
    expect(normalizeExplicitSessionKey(undefined)).toBeUndefined();
    expect(normalizeExplicitSessionKey(123)).toBeUndefined();
  });

  test('과도하게 긴 헤더 값은 200자로 자른다', () => {
    expect(normalizeExplicitSessionKey('x'.repeat(250))).toHaveLength(200);
  });
});

describe('deriveSessionKeyFromChatRequest', () => {
  test('뒤에 대화 턴이 추가되어도 같은 세션 키를 유지한다', () => {
    const base: ChatRequest = {
      model: 'deepseek-4.1',
      messages: [
        { role: 'system', content: 'You are helpful.' },
        { role: 'user', content: '첫 질문' },
      ],
      tools: [TOOL],
    };
    const appended: ChatRequest = {
      ...base,
      messages: [
        ...base.messages,
        { role: 'assistant', content: '이전 답변' },
        { role: 'user', content: '후속 질문' },
      ],
    };

    const baseKey = deriveSessionKeyFromChatRequest(base);
    const appendedKey = deriveSessionKeyFromChatRequest(appended);

    expect(baseKey).toMatch(/^[0-9a-f]{32}$/);
    expect(appendedKey).toBe(baseKey);
  });

  test('첫 사용자 메시지·시스템 프롬프트·도구가 달라지면 다른 세션 키가 된다', () => {
    const base: ChatRequest = {
      model: 'deepseek-4.1',
      messages: [
        { role: 'system', content: 'You are helpful.' },
        { role: 'user', content: '첫 질문' },
      ],
    };
    const baseKey = deriveSessionKeyFromChatRequest(base);

    expect(
      deriveSessionKeyFromChatRequest({
        ...base,
        messages: [{ role: 'user', content: '다른 질문' }],
      })
    ).not.toBe(baseKey);
    expect(
      deriveSessionKeyFromChatRequest({
        ...base,
        messages: [{ role: 'system', content: '다른 시스템 프롬프트' }, ...base.messages],
      })
    ).not.toBe(baseKey);
    expect(deriveSessionKeyFromChatRequest({ ...base, tools: [TOOL] })).not.toBe(baseKey);
  });

  test('사용자 메시지가 없으면 user 필드로 폴백하고 재료가 없으면 키를 만들지 않는다', () => {
    const withUser = (user: string): ChatRequest =>
      ({ model: 'deepseek-4.1', messages: [], user }) as unknown as ChatRequest;

    expect(deriveSessionKeyFromChatRequest(withUser('user-123'))).toMatch(/^[0-9a-f]{32}$/);
    expect(deriveSessionKeyFromChatRequest(withUser('user-123'))).toBe(
      deriveSessionKeyFromChatRequest(withUser('user-123'))
    );
    expect(deriveSessionKeyFromChatRequest(withUser('user-123'))).not.toBe(
      deriveSessionKeyFromChatRequest(withUser('user-456'))
    );
    expect(deriveSessionKeyFromChatRequest({ messages: [] })).toBeUndefined();
  });
});

describe('deriveSessionKeyFromAnthropicRequest', () => {
  const base = {
    model: 'deepseek-4.1',
    system: [{ type: 'text', text: 'You are helpful.' }],
    tools: [{ name: 'lookup', input_schema: { type: 'object' } }],
    messages: [{ role: 'user', content: '첫 질문' }],
  };

  test('추가 턴이 붙어도 같은 키를 유지하고 첫 사용자 메시지가 다르면 달라진다', () => {
    const withTurns = {
      ...base,
      messages: [
        ...base.messages,
        { role: 'assistant', content: '이전 답변' },
        { role: 'user', content: [{ type: 'text', text: '후속 질문' }] },
      ],
    };
    const baseKey = deriveSessionKeyFromAnthropicRequest(base);

    expect(baseKey).toMatch(/^[0-9a-f]{32}$/);
    expect(deriveSessionKeyFromAnthropicRequest(withTurns)).toBe(baseKey);
    expect(
      deriveSessionKeyFromAnthropicRequest({
        ...base,
        messages: [{ role: 'user', content: '다른 질문' }],
      })
    ).not.toBe(baseKey);
  });

  test('메시지가 없으면 metadata.session_id 또는 user_id로 폴백한다', () => {
    const bySessionId = deriveSessionKeyFromAnthropicRequest({
      messages: [],
      metadata: { session_id: 'sess-1', user_id: 'user-ignored' },
    });
    const byUserId = deriveSessionKeyFromAnthropicRequest({
      messages: [],
      metadata: { user_id: 'sess-1' },
    });
    const otherSession = deriveSessionKeyFromAnthropicRequest({
      messages: [],
      metadata: { session_id: 'sess-2' },
    });

    expect(bySessionId).toMatch(/^[0-9a-f]{32}$/);
    expect(byUserId).toBe(bySessionId);
    expect(otherSession).not.toBe(bySessionId);
  });
});

describe('deriveSessionKeyFromConversationParts', () => {
  test('대화 재료가 없으면 undefined를 돌려준다', () => {
    expect(deriveSessionKeyFromConversationParts({})).toBeUndefined();
    expect(deriveSessionKeyFromConversationParts({ system: 'system only' })).toMatch(
      /^[0-9a-f]{32}$/
    );
  });
});
