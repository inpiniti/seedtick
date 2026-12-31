// loginIdentifier.ts - 브라우저용 로그인 식별자(이메일/아이디) 판별 순수 로직

/** 입력값이 이메일 형태(``@`` 포함)인지 판별한다. */
export function isEmailIdentifier(identifier: string): boolean {
  return identifier.trim().includes('@');
}
