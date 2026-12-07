import { describe, expect, it } from 'bun:test';
import {
  containsPlaintextSecret,
  containsSecretPattern,
  lookupSecret,
  maskSecrets,
  missingSecretRefs,
} from '../src/core/masker.ts';
import { createEmptyVault } from '../src/core/store.ts';

const NOW = '2026-12-07T10:00:00+09:00';

describe('Pre-LLM 마스커', () => {
  it('명시 구분자 비밀값을 볼트로 격리하고 원문에는 별칭만 남긴다', () => {
    const result = maskSecrets('김팀장 계정 ||root-pw-1234|| 내일까지', createEmptyVault(), NOW);
    expect(result.maskedText).toBe('김팀장 계정 @secret_001 내일까지');
    expect(result.maskedText).not.toContain('root-pw-1234');
    expect(result.secretRefs).toEqual(['secret_001']);
    expect(result.vault.secrets.secret_001.value).toBe('root-pw-1234');
    expect(lookupSecret(result.vault, '@secret_001')).toBe('root-pw-1234');
  });

  it('API 키·비밀번호 대입 패턴을 자동 탐지한다', () => {
    const result = maskSecrets(
      '키 sk-test12345678 password=abc12345 입니다',
      createEmptyVault(),
      NOW
    );
    expect(result.maskedText).toContain('@secret_001');
    expect(result.maskedText).toContain('@secret_002');
    expect(result.maskedText).not.toContain('sk-test12345678');
    expect(result.maskedText).not.toContain('abc12345');
  });

  it('같은 비밀값은 하나의 별칭으로 재사용한다', () => {
    const result = maskSecrets('||same-secret|| 다시 ||same-secret||', createEmptyVault(), NOW);
    expect(result.maskedText).toBe('@secret_001 다시 @secret_001');
    expect(result.vault.nextSecretSeq).toBe(2);
  });

  it('--sensitive 표기를 지원한다', () => {
    const result = maskSecrets('계정 --sensitive top-secret', createEmptyVault(), NOW);
    expect(result.maskedText).toContain('@secret_001');
    expect(result.vault.secrets.secret_001.value).toBe('top-secret');
  });

  it('누락 별칭과 평문 유출을 검사한다', () => {
    expect(missingSecretRefs(['secret_001'], '내용 없음')).toEqual(['secret_001']);
    expect(missingSecretRefs(['secret_001'], '@secret_001 유지')).toEqual([]);
    expect(containsSecretPattern('여기 sk-test12345678 가 있어요')).toBe(true);
    const vault = createEmptyVault();
    vault.secrets.secret_001 = {
      ref: '@secret_001',
      label: 'pw',
      value: 'very-secret-value',
      createdAt: NOW,
    };
    expect(containsPlaintextSecret('very-secret-value', vault)).toBe(true);
    expect(containsPlaintextSecret('@secret_001', vault)).toBe(false);
  });
});
