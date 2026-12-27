// GatewayMediaStore.ts - 생성된 영상(MP4 등)을 단기 랜덤 토큰 URL로 내려주기 위한 인메모리 캐시
//
// iOS Safari/Chrome(WKWebView)은 대용량 data:/blob: URL의 <a download> 클릭을 무반응으로 무시한다.
// 인증된 생성 요청 직후 192비트 랜덤 토큰과 정규화 파일명으로 단기 보관하고,
// GET /gateway/media/:token/:filename 에서 Content-Disposition: attachment 헤더로 응답한다.

const DEFAULT_TTL_MS = 30 * 60 * 1000;
const DEFAULT_MAX_ENTRIES = 12;
const DEFAULT_MAX_TOTAL_BYTES = 100 * 1024 * 1024;
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{24,64}$/;

export interface StoredMediaItem {
  token: string;
  bytes: Uint8Array<ArrayBuffer>;
  contentType: string;
  filename: string;
  createdAt: number;
  expiresAt: number;
}

export interface StoredMediaHandle {
  token: string;
  filename: string;
  downloadUrl: string;
  expiresAt: number;
}

export interface GatewayMediaStoreOptions {
  ttlMs?: number;
  maxEntries?: number;
  maxTotalBytes?: number;
  now?: () => number;
}

export function isValidMediaToken(token: string): boolean {
  return TOKEN_PATTERN.test(token);
}

export function sanitizeDownloadFilename(raw: string, fallback = 'video.mp4'): string {
  const segment = raw.split(/[/\\]/).pop() ?? '';
  const cleaned = segment
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/^[.-]+/, '')
    .replace(/-+$/, '')
    .slice(0, 80);
  return cleaned || fallback;
}

function generateMediaToken(): string {
  const raw = new Uint8Array(24);
  crypto.getRandomValues(raw);
  return Buffer.from(raw).toString('base64url');
}

export class GatewayMediaStore {
  private readonly items = new Map<string, StoredMediaItem>();
  private totalBytes = 0;
  private readonly ttlMs: number;
  private readonly maxEntries: number;
  private readonly maxTotalBytes: number;
  private readonly now: () => number;

  constructor(options?: GatewayMediaStoreOptions) {
    this.ttlMs = options?.ttlMs ?? DEFAULT_TTL_MS;
    this.maxEntries = options?.maxEntries ?? DEFAULT_MAX_ENTRIES;
    this.maxTotalBytes = options?.maxTotalBytes ?? DEFAULT_MAX_TOTAL_BYTES;
    this.now = options?.now ?? (() => Date.now());
  }

  get size(): number {
    return this.items.size;
  }

  get byteSize(): number {
    return this.totalBytes;
  }

  put(input: {
    bytes: Uint8Array | ArrayBuffer;
    contentType: string;
    filename: string;
  }): StoredMediaHandle | null {
    this.pruneExpired();
    const bytes: Uint8Array<ArrayBuffer> =
      input.bytes instanceof ArrayBuffer
        ? new Uint8Array(input.bytes)
        : new Uint8Array(input.bytes);
    if (bytes.byteLength === 0 || bytes.byteLength > this.maxTotalBytes) {
      return null;
    }

    while (
      this.items.size >= this.maxEntries ||
      this.totalBytes + bytes.byteLength > this.maxTotalBytes
    ) {
      const oldestKey = this.items.keys().next().value;
      if (!oldestKey) break;
      this.deleteEntry(oldestKey);
    }

    const createdAt = this.now();
    const expiresAt = createdAt + this.ttlMs;
    const token = generateMediaToken();
    const filename = sanitizeDownloadFilename(input.filename);
    const contentType = input.contentType.trim() || 'application/octet-stream';

    this.items.set(token, {
      token,
      bytes,
      contentType,
      filename,
      createdAt,
      expiresAt,
    });
    this.totalBytes += bytes.byteLength;

    return {
      token,
      filename,
      downloadUrl: `/gateway/media/${token}/${filename}`,
      expiresAt,
    };
  }

  get(token: string, filename?: string): StoredMediaItem | null {
    if (!isValidMediaToken(token)) return null;
    const item = this.items.get(token);
    if (!item) return null;
    if (this.now() >= item.expiresAt) {
      this.deleteEntry(token);
      return null;
    }
    if (filename !== undefined && filename !== item.filename) {
      return null;
    }
    return item;
  }

  clear(): void {
    this.items.clear();
    this.totalBytes = 0;
  }

  private pruneExpired(): void {
    const current = this.now();
    for (const [token, item] of this.items) {
      if (current >= item.expiresAt) {
        this.deleteEntry(token);
      }
    }
  }

  private deleteEntry(token: string): void {
    const existing = this.items.get(token);
    if (!existing) return;
    this.items.delete(token);
    this.totalBytes = Math.max(0, this.totalBytes - existing.bytes.byteLength);
  }
}

export const gatewayMediaStore = new GatewayMediaStore();
