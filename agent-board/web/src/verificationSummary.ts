// verificationSummary.ts - 태스크 검증 증거(verification_json)를 UI용 짧은 요약으로 변환하는 순수 함수

import type { TaskVerificationEvidence } from './types.ts';

export interface TaskVerificationBadge {
  /** 한 줄 요약 (예: "검증 2/2 통과 · 변경 파일 3개") */
  label: string;
  tone: 'passed' | 'failed' | 'unverified';
}

/**
 * 검증 증거를 UI 배지용 요약으로 변환한다.
 * 증거가 없거나 알 수 없는 형식이면 null을 돌려준다.
 */
export function summarizeTaskVerification(
  verification: TaskVerificationEvidence | null | undefined
): TaskVerificationBadge | null {
  if (!verification || typeof verification !== 'object') return null;
  const commands = Array.isArray(verification.commands) ? verification.commands : [];
  const changedFiles = Array.isArray(verification.changedFiles)
    ? verification.changedFiles
    : [];
  const parts: string[] = [];
  let tone: TaskVerificationBadge['tone'] = 'unverified';

  if (commands.length === 0) {
    parts.push('검증 명령 미설정');
  } else {
    const passed = commands.filter((c) => c.passed).length;
    parts.push(`검증 ${passed}/${commands.length} 통과`);
    tone = passed === commands.length ? 'passed' : 'failed';
  }
  if (verification.gitAvailable) {
    parts.push(`변경 파일 ${changedFiles.length}개`);
  } else if (verification.gitAvailable === false) {
    parts.push('git 증거 없음');
  }
  if (tone === 'unverified' && verification.outcome === 'failed') {
    tone = 'failed';
  }
  if (tone === 'unverified' && verification.outcome === 'passed') {
    tone = 'passed';
  }
  if (Array.isArray(verification.errors) && verification.errors.length > 0) {
    parts.push(`수집 오류 ${verification.errors.length}건`);
  }
  return { label: parts.join(' · '), tone };
}
