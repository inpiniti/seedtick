// web-supabase-config.test.ts - 웹 Supabase 환경변수 검증 헬퍼 단위 테스트
import { describe, expect, test } from 'bun:test';
import { parseSupabaseConfig } from '../web/src/supabaseConfig.ts';

describe('parseSupabaseConfig', () => {
  test('정상 URL과 anon key를 공백 정리 후 돌려준다', () => {
    expect(parseSupabaseConfig(' https://example.supabase.co ', ' sb_publishable_test ')).toEqual({
      url: 'https://example.supabase.co',
      anonKey: 'sb_publishable_test',
    });
  });

  test('Vercel 민감 환경변수 placeholder는 미설정으로 취급한다', () => {
    expect(parseSupabaseConfig('[SENSITIVE]', 'sb_publishable_test')).toBeNull();
    expect(parseSupabaseConfig('https://example.supabase.co', '[SENSITIVE]')).toBeNull();
    expect(parseSupabaseConfig('"[SENSITIVE]"', 'sb_publishable_test')).toBeNull();
  });

  test('비어 있거나 형식이 잘못된 URL은 미설정으로 취급한다', () => {
    expect(parseSupabaseConfig(undefined, 'key')).toBeNull();
    expect(parseSupabaseConfig('https://example.supabase.co', undefined)).toBeNull();
    expect(parseSupabaseConfig('   ', 'key')).toBeNull();
    expect(parseSupabaseConfig('not-a-url', 'key')).toBeNull();
    expect(parseSupabaseConfig('ftp://example.supabase.co', 'key')).toBeNull();
  });
});
