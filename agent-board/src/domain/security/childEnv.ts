// childEnv.ts - 자식 프로세스(Claude Code / OpenCode CLI)에 전달할 환경변수 allowlist
//
// 왜 allowlist인가:
// - 데몬 프로세스는 SUPABASE_SERVICE_ROLE_KEY, GATEWAY_SUPABASE_SERVICE_ROLE_KEY,
//   GITHUB_PERSONAL_ACCESS_TOKEN 같은 인프라/게시판 시크릿을 process.env에 들고 있다.
// - 에이전트 CLI가 임의로 셸을 실행하거나 프롬프트 인젝션에 당해도 이 값들이
//   자식 환경변수로 상속되지 않도록, 운영체제 실행에 꼭 필요한 값과 어댑터가
//   명시적으로 주입하는 provider 자격증명만 내려준다.

const ENV_ALLOWLIST_KEYS = new Set([
  // 실행 파일 탐색·셸 동작
  'PATH',
  'PATHEXT',
  'SHELL',
  'COMSPEC',
  'ComSpec',
  // OS/셸 구동에 필요한 시스템 경로
  'SystemRoot',
  'SYSTEMROOT',
  'windir',
  'SystemDrive',
  'OS',
  'PROCESSOR_ARCHITECTURE',
  'NUMBER_OF_PROCESSORS',
  'ProgramFiles',
  'ProgramFiles(x86)',
  'ProgramData',
  // 홈/사용자 디렉터리 및 임시 디렉터리
  'HOME',
  'USERPROFILE',
  'HOMEDRIVE',
  'HOMEPATH',
  'APPDATA',
  'LOCALAPPDATA',
  'USER',
  'USERNAME',
  'LOGNAME',
  'TEMP',
  'TMP',
  'TMPDIR',
  'PWD',
  // 로케일/터미널 (한글 입출력·CLI 색상 처리)
  'LANG',
  'LANGUAGE',
  'LC_ALL',
  'LC_CTYPE',
  'TERM',
  'TZ',
  // XDG 규격(OpenCode/CLI 데이터 디렉터리 해석)
  'XDG_DATA_HOME',
  'XDG_CONFIG_HOME',
  'XDG_CACHE_HOME',
  'XDG_STATE_HOME',
  // Claude Code 설정 위치(자격증명이 아닌 설정 디렉터리 경로만)
  'CLAUDE_CONFIG_DIR',
]);

const ENV_ALLOWLIST_PREFIXES = ['LC_'];

/** allowlist에 해당하는 환경변수만 골라 새 객체로 복사한다. */
export function buildChildProcessEnv(
  baseEnv: Record<string, string | undefined> = process.env,
  extras: Record<string, string | undefined> = {}
): Record<string, string | undefined> {
  const childEnv: Record<string, string | undefined> = {};
  for (const [key, value] of Object.entries(baseEnv)) {
    if (value === undefined) continue;
    if (
      ENV_ALLOWLIST_KEYS.has(key) ||
      ENV_ALLOWLIST_PREFIXES.some((prefix) => key.startsWith(prefix))
    ) {
      childEnv[key] = value;
    }
  }
  for (const [key, value] of Object.entries(extras)) {
    childEnv[key] = value;
  }
  return childEnv;
}
