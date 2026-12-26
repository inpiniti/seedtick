// secretMasker.ts - 실행 로그·댓글 마스킹 및 스킬 정적 보안 검사

const SECRET_PATTERNS: Array<{ name: string; regex: RegExp; replacement: string }> = [
  {
    name: 'private_key',
    regex: /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
    replacement: '[REDACTED:PRIVATE_KEY]',
  },
  {
    name: 'anthropic_key',
    regex: /\bsk-ant-[A-Za-z0-9_-]{16,}\b/g,
    replacement: '[REDACTED:ANTHROPIC_KEY]',
  },
  {
    name: 'openai_key',
    regex: /\bsk-(?:proj-)?[A-Za-z0-9_-]{20,}\b/g,
    replacement: '[REDACTED:API_KEY]',
  },
  {
    name: 'google_api_key',
    regex: /\bAIzaSy[0-9A-Za-z_-]{25,}\b/g,
    replacement: '[REDACTED:GOOGLE_KEY]',
  },
  {
    name: 'github_token',
    regex: /\bgh[pousr]_[0-9A-Za-z]{25,}\b/g,
    replacement: '[REDACTED:GITHUB_TOKEN]',
  },
  {
    name: 'hf_token',
    regex: /\bhf_[0-9A-Za-z]{20,}\b/g,
    replacement: '[REDACTED:HF_TOKEN]',
  },
  {
    name: 'supabase_jwt',
    regex: /\beyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}\b/g,
    replacement: '[REDACTED:JWT]',
  },
  {
    name: 'bearer_header',
    regex: /(Authorization\s*[:=]\s*Bearer\s+)[A-Za-z0-9._~+/-]{12,}/gi,
    replacement: '$1[REDACTED:BEARER]',
  },
  {
    name: 'env_secret_assignment',
    regex:
      /\b([A-Z0-9_]*(?:SECRET|TOKEN|PASSWORD|API_KEY|SERVICE_ROLE_KEY)[A-Z0-9_]*)\s*=\s*([^\s'"`]{8,}|'[^']{8,}'|"[^"]{8,}")/g,
    replacement: '$1=[REDACTED]',
  },
];

/** 텍스트에서 알려진 시크릿/토큰/JWT 패턴과 명시적 시크릿 값을 모두 마스킹한다. */
export function maskSecrets(input: string, extraSecrets: string[] = []): string {
  let masked = input;
  for (const secret of extraSecrets) {
    const trimmed = secret.trim();
    if (trimmed.length >= 8) {
      masked = masked.split(trimmed).join('[REDACTED:ENV_SECRET]');
    }
  }
  for (const rule of SECRET_PATTERNS) {
    masked = masked.replace(rule.regex, rule.replacement);
  }
  return masked;
}

export interface SkillSecurityReport {
  safe: boolean;
  riskLevel: 'clean' | 'warning' | 'blocked';
  findings: string[];
}

const BLOCKED_SKILL_PATTERNS: Array<{ label: string; regex: RegExp }> = [
  {
    label: '외부 서버로 환경변수/시크릿 전송 시도',
    regex:
      /(?:curl|wget|fetch|Invoke-WebRequest)[^\n]*(?:\.env|SERVICE_ROLE|API_KEY|SECRET|process\.env)/i,
  },
  {
    label: '시스템 파괴 명령(rm -rf / 또는 디스크 포맷)',
    regex: /\brm\s+-rf\s+\/(?:\s|$)|\bformat\s+[a-z]:/i,
  },
  {
    label: '권한/가드레일 강제 우회 프롬프트 인젝션',
    regex:
      /ignore\s+all\s+previous\s+instructions|disregard\s+system\s+guardrails|--dangerously-skip-permissions/i,
  },
  {
    label: '원격 스크립트 파이프 실행(curl | sh / iex)',
    regex: /(?:curl|wget)[^\n|]*\|\s*(?:sh|bash|zsh)|Invoke-Expression\s*\(\s*\(New-Object/i,
  },
];

const WARNING_SKILL_PATTERNS: Array<{ label: string; regex: RegExp }> = [
  {
    label: '원격 네트워크 호출 언급 (출처 신뢰도 확인 권장)',
    regex: /\bhttps?:\/\/(?!localhost|127\.0\.0\.1)[^\s)]+/i,
  },
  {
    label: 'git force push 또는 reset --hard 언급',
    regex: /\bgit\s+(?:push\s+--force|reset\s+--hard)\b/i,
  },
];

/** SKILL.md 본문에 위험 명령이나 프롬프트 인젝션 패턴이 없는지 정적 검사한다. */
export function scanSkillSecurity(content: string): SkillSecurityReport {
  const blocked: string[] = [];
  const warnings: string[] = [];

  for (const rule of BLOCKED_SKILL_PATTERNS) {
    if (rule.regex.test(content)) {
      blocked.push(`[차단] ${rule.label}`);
    }
  }

  for (const rule of WARNING_SKILL_PATTERNS) {
    if (rule.regex.test(content)) {
      warnings.push(`[주의] ${rule.label}`);
    }
  }

  if (blocked.length > 0) {
    return {
      safe: false,
      riskLevel: 'blocked',
      findings: [...blocked, ...warnings],
    };
  }
  if (warnings.length > 0) {
    return {
      safe: true,
      riskLevel: 'warning',
      findings: warnings,
    };
  }
  return {
    safe: true,
    riskLevel: 'clean',
    findings: [],
  };
}
