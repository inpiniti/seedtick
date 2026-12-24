import type { JobCatalogEntry, SchemaProp } from './types';

// React에 의존하지 않는 순수 변환 로직.
// 배포 검증(CI)이 웹 의존성을 설치하기 전에 루트 bun test를 돌리므로,
// 이 모듈은 react를 import하지 않아야 한다 (테스트가 여기서 직접 import한다).

/**
 * 폼 문자열 값들을 잡 입력 객체로 변환한다.
 * 빈 선택값은 보내지 않고(서버 기본값 사용), 필수 누락과 JSON 오류는 메시지를 던진다.
 */
export function buildJobInput(
  entry: Pick<JobCatalogEntry, 'inputSchema'>,
  values: Record<string, string>
): Record<string, unknown> {
  const props = entry.inputSchema.properties ?? {};
  const required = new Set(entry.inputSchema.required ?? []);
  const out: Record<string, unknown> = {};
  const missing: string[] = [];

  for (const [name, prop] of Object.entries(props) as Array<[string, SchemaProp]>) {
    const raw = values[name] ?? '';
    const trimmed = raw.trim();
    if (trimmed === '') {
      if (required.has(name)) missing.push(name);
      continue;
    }
    if (prop.type === 'boolean') {
      out[name] = trimmed === 'true';
    } else if (prop.type === 'integer') {
      const parsed = Number(trimmed);
      if (!Number.isInteger(parsed)) throw new Error(`${name}은(는) 정수여야 해요`);
      out[name] = parsed;
    } else if (prop.type === 'number') {
      const parsed = Number(trimmed);
      if (!Number.isFinite(parsed)) throw new Error(`${name}은(는) 숫자여야 해요`);
      out[name] = parsed;
    } else if (prop.type === 'array') {
      let parsed: unknown;
      try {
        parsed = JSON.parse(trimmed) as unknown;
      } catch {
        throw new Error(`${name}은(는) JSON 배열로 입력해 주세요`);
      }
      if (!Array.isArray(parsed)) throw new Error(`${name}은(는) JSON 배열로 입력해 주세요`);
      out[name] = parsed;
    } else if (prop.type === 'object') {
      let parsed: unknown;
      try {
        parsed = JSON.parse(trimmed) as unknown;
      } catch {
        throw new Error(`${name}은(는) JSON 객체로 입력해 주세요`);
      }
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new Error(`${name}은(는) JSON 객체로 입력해 주세요`);
      }
      out[name] = parsed;
    } else {
      out[name] = raw;
    }
  }

  if (missing.length > 0) {
    throw new Error(`필수 필드를 입력해 주세요: ${missing.join(', ')}`);
  }
  return out;
}
