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

const EXAMPLE_FRAME_JSON = JSON.stringify([
  {
    timestamp: 0,
    dataUrl:
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAwMCAO+ip1sAAAAASUVORK5CYII=',
  },
]);

/** 필드 하나에 대한 테스트 예시값. 예시가 없으면 빈 문자열(미지정)을 돌려준다. */
export function exampleValueForField(jobId: string, name: string, prop: SchemaProp): string {
  const lower = name.toLowerCase();
  if (prop.enum && prop.enum.length > 0) {
    if (lower === 'range' && prop.enum.includes('1y')) return '1y';
    return prop.enum[0] ?? '';
  }
  if (prop.type === 'boolean') return '';
  if (prop.type === 'integer') {
    if (lower.includes('year')) {
      const year = new Date().getUTCFullYear();
      return lower.startsWith('end') ? String(year) : String(year - 1);
    }
    let value = lower === 'limit' ? 20 : lower === 'offset' ? 0 : 1;
    if (typeof prop.maximum === 'number') value = Math.min(value, prop.maximum);
    if (typeof prop.minimum === 'number') value = Math.max(value, prop.minimum);
    return String(value);
  }
  if (prop.type === 'number') {
    if (lower === 'videoduration') return '10';
    if (lower === 'temperature') return '0.7';
    return '1';
  }
  if (prop.type === 'array') {
    if (lower === 'frames') return EXAMPLE_FRAME_JSON;
    if (lower === 'seriesids') return '["LNS14000000"]';
    if (lower === 'segments') return '[{"id":"seg-1","originalText":"아기가 웃는 모습"}]';
    return '';
  }
  if (prop.type === 'object') return '';

  // string
  if (lower === 'symbol' || lower === 'ticker') return 'AAPL';
  if (lower === 'seriesid') {
    if (jobId.includes('eia')) return 'PET.RWTC.D';
    if (jobId.includes('bls')) return 'LNS14000000';
    return 'DGS10';
  }
  if (lower === 'text' || lower === 'input') return '안녕하세요. 테스트 문장입니다.';
  if (lower === 'prompt') return '안녕하세요라고 한국어로 인사해 주세요';
  if (lower === 'system') return '친절하고 정확하게 답해 주세요';
  if (lower === 'message') return '안녕하세요';
  if (lower === 'commodity') return 'GOLD';
  if (lower === 'form') return '10-K';
  if (lower === 'videoname') return 'test.mp4';
  if (lower === 'language' || lower === 'locale') return 'ko';
  if (lower.includes('date') || lower.includes('time')) {
    return lower.startsWith('to') || lower.includes('end') ? '2024-12-31' : '2024-01-01';
  }
  if (lower.startsWith('from') || lower.startsWith('start')) return '2024-01-01';
  return '';
}

/** 테스트 폼에 미리 채울 예시값 묶음. 빈 예시는 포함하지 않는다. */
export function buildExampleValues(
  entry: Pick<JobCatalogEntry, 'id' | 'inputSchema'>
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [name, prop] of Object.entries(entry.inputSchema.properties ?? {}) as Array<
    [string, SchemaProp]
  >) {
    const example = exampleValueForField(entry.id, name, prop);
    if (example !== '') out[name] = example;
  }
  return out;
}
