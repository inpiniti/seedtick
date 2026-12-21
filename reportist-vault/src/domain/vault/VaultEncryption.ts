import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { env } from '../../config/env.ts';

const VERSION = 'v1';
const IV_LENGTH = 12;
const AUTH_TAG_LENGTH = 16;
const KEY_LENGTH = 32;

export class VaultEncryptionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'VaultEncryptionError';
  }
}

function encryptionKey(): Buffer {
  const encoded = env.vaultEncryptionKey;
  if (!encoded) {
    throw new VaultEncryptionError(
      '볼트 암호화 키가 설정되지 않았어요. VAULT_ENCRYPTION_KEY 환경변수를 설정해 주세요.'
    );
  }

  const key = Buffer.from(encoded, 'base64');
  if (key.length !== KEY_LENGTH || key.toString('base64') !== encoded) {
    throw new VaultEncryptionError(
      'VAULT_ENCRYPTION_KEY 형식이 올바르지 않아요. 32바이트 키를 Base64로 설정해 주세요.'
    );
  }
  return key;
}

export function isVaultEncryptionConfigured(): boolean {
  try {
    encryptionKey();
    return true;
  } catch (error) {
    if (error instanceof VaultEncryptionError) return false;
    throw error;
  }
}

export function isVaultValueEncrypted(value: string): boolean {
  return value.startsWith(`${VERSION}:`);
}

export function encryptVaultValue(value: string): string {
  const iv = randomBytes(IV_LENGTH);
  const cipher = createCipheriv('aes-256-gcm', encryptionKey(), iv);
  const encrypted = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag().toString('base64');
  return `${VERSION}:${iv.toString('base64')}:${authTag}:${encrypted.toString('base64')}`;
}

export function decryptVaultValue(value: string): string {
  if (!isVaultValueEncrypted(value)) return value;

  const [, encodedIv, encodedAuthTag, encodedData, ...extra] = value.split(':');
  if (!encodedIv || !encodedAuthTag || encodedData === undefined || extra.length > 0) {
    throw new VaultEncryptionError('저장된 볼트 값의 암호화 형식이 올바르지 않아요.');
  }

  const iv = Buffer.from(encodedIv, 'base64');
  const authTag = Buffer.from(encodedAuthTag, 'base64');
  const encrypted = Buffer.from(encodedData, 'base64');
  if (
    iv.length !== IV_LENGTH ||
    authTag.length !== AUTH_TAG_LENGTH ||
    iv.toString('base64') !== encodedIv ||
    authTag.toString('base64') !== encodedAuthTag ||
    encrypted.toString('base64') !== encodedData
  ) {
    throw new VaultEncryptionError('저장된 볼트 값의 암호화 형식이 올바르지 않아요.');
  }

  try {
    const decipher = createDecipheriv('aes-256-gcm', encryptionKey(), iv);
    decipher.setAuthTag(authTag);
    return Buffer.concat([decipher.update(encrypted), decipher.final()]).toString('utf8');
  } catch {
    throw new VaultEncryptionError(
      '볼트 값을 복호화하지 못했어요. VAULT_ENCRYPTION_KEY가 저장 당시와 같은지 확인해 주세요.'
    );
  }
}
