// 도메인 오류 — store/patcher/workflow/server가 공유한다(순환 import 방지).

export class PatchRejectedError extends Error {}

export class ConcurrencyError extends Error {}
