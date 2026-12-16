// 잡 실행 실패를 HTTP 상태와 기계 판독 가능한 코드로 변환하기 위한 에러 타입.

export class JobError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: unknown;

  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.name = 'JobError';
    this.status = status;
    this.code = code;
    this.details = details;
  }

  static invalid(message: string): JobError {
    return new JobError(400, 'VALIDATION_ERROR', message);
  }

  static upstream(message: string, upstreamStatus?: number, details?: unknown): JobError {
    return new JobError(502, 'UPSTREAM_ERROR', message, { upstreamStatus, details });
  }

  static configMissing(message: string): JobError {
    return new JobError(503, 'CONFIG_MISSING', message);
  }
}
