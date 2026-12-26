// theme.ts - reportist-ai-gateway(/gateway)·api-gateway·vault 와 공유하는 다크 테마 토큰
// 상태 배지/인라인 스타일에서 참조하는 색상 팔레트(styles.css 변수와 동일값 유지)

export const TONES = {
  neutral: { bg: 'rgba(35,35,41,0.9)', color: '#9a9aa3' },
  blue: { bg: 'rgba(47,111,237,0.13)', color: '#6ea8ff' },
  blueStrong: { bg: 'rgba(47,111,237,0.18)', color: '#8ab8ff' },
  amber: { bg: 'rgba(245,196,81,0.1)', color: '#f5c451' },
  green: { bg: 'rgba(47,191,113,0.1)', color: '#3ecf8e' },
  red: { bg: 'rgba(242,85,90,0.1)', color: '#ff8f94' },
} as const;
