import { describe, expect, test } from 'bun:test';
import {
  buildCmdCommandLine,
  findCargoBinDir,
  findDirInPath,
  findMingwBinDir,
  hasExecutableInPath,
  isGnuToolchain,
  prepareBuildEnv,
  prependPathEntries,
  resolveLocalBin,
  run,
  splitPathList,
} from '../scripts/build-desktop.mjs';

interface SpawnCall {
  command: string;
  args: string[];
  options: Record<string, unknown>;
}

interface FakeSpawnResult {
  status?: number | null;
  stdout?: string;
  error?: Error;
  signal?: string | null;
}

function fakeSpawn(result: FakeSpawnResult = { status: 0, stdout: '' }): {
  calls: SpawnCall[];
  spawn: (command: string, args: string[], options: Record<string, unknown>) => FakeSpawnResult;
} {
  const calls: SpawnCall[] = [];
  return {
    calls,
    spawn: (command, args, options) => {
      calls.push({ command, args, options });
      return result;
    },
  };
}

function fakeExists(files: string[]): (p: string) => boolean {
  const set = new Set(files.map((f) => f.toLowerCase()));
  return (p: string) => set.has(p.toLowerCase());
}

describe('build-desktop 유틸', () => {
  test('PATH 문자열을 구분자로 나누고 빈 항목을 버린다', () => {
    expect(splitPathList('C:\\a;;C:\\b;', 'win32')).toEqual(['C:\\a', 'C:\\b']);
    expect(splitPathList('/usr/bin::/bin', 'linux')).toEqual(['/usr/bin', '/bin']);
  });

  test('PATH 맨 앞에 디렉터리를 prepend하고 중복은 제거한다', () => {
    expect(prependPathEntries('C:\\Windows;C:\\Tools', ['C:\\Cargo\\bin'], 'win32')).toBe(
      'C:\\Cargo\\bin;C:\\Windows;C:\\Tools'
    );
    // 이미 뒤에 있는 디렉터리는 앞으로 끌어올린다
    expect(prependPathEntries('C:\\Windows;C:\\Cargo\\bin', ['C:\\Cargo\\bin'], 'win32')).toBe(
      'C:\\Cargo\\bin;C:\\Windows'
    );
    // Windows는 대소문자를 무시한다
    expect(prependPathEntries('c:\\cargo\\bin;C:\\Windows', ['C:\\Cargo\\bin'], 'win32')).toBe(
      'C:\\Cargo\\bin;C:\\Windows'
    );
    expect(prependPathEntries('/usr/bin', ['/opt/rust/bin'], 'linux')).toBe('/opt/rust/bin:/usr/bin');
  });

  test('따옴표로 감싼 Windows PATH 항목을 처리한다', () => {
    expect(splitPathList('"C:\\Program Files\\Rust\\bin";C:\\Windows', 'win32')).toEqual([
      'C:\\Program Files\\Rust\\bin',
      'C:\\Windows',
    ]);
    const exists = fakeExists(['C:\\Program Files\\Rust\\bin\\cargo.exe']);
    expect(findDirInPath('"C:\\Program Files\\Rust\\bin";C:\\Windows', 'cargo', 'win32', exists)).toBe(
      'C:\\Program Files\\Rust\\bin'
    );
    // 따옴표 항목도 중복으로 인식해 앞으로 끌어올린다
    expect(
      prependPathEntries('"C:\\Program Files\\Rust\\bin";C:\\Windows', ['C:\\Program Files\\Rust\\bin'], 'win32')
    ).toBe('C:\\Program Files\\Rust\\bin;C:\\Windows');
  });

  test('PATH에서 실행 파일 디렉터리를 찾는다', () => {
    const exists = fakeExists(['C:\\Tools\\cargo.exe']);
    expect(findDirInPath('C:\\Windows;C:\\Tools', 'cargo', 'win32', exists)).toBe('C:\\Tools');
    expect(hasExecutableInPath('C:\\Windows', 'cargo', 'win32', exists)).toBe(false);
  });
});

describe('cargo 탐색', () => {
  test('PATH에 cargo가 있으면 그 디렉터리를 쓴다', () => {
    const exists = fakeExists(['C:\\Users\\u\\.cargo\\bin\\cargo.exe', 'D:\\rust\\bin\\cargo.exe']);
    const dir = findCargoBinDir({
      env: { Path: 'C:\\Windows;D:\\rust\\bin' },
      platform: 'win32',
      pathExists: exists,
      homeDir: 'C:\\Users\\u',
    });
    expect(dir).toBe('D:\\rust\\bin');
  });

  test('PATH에 없으면 CARGO_HOME/bin을 본다', () => {
    const exists = fakeExists(['C:\\custom-cargo\\bin\\cargo.exe']);
    const dir = findCargoBinDir({
      env: { PATH: '/usr/bin', CARGO_HOME: 'C:\\custom-cargo' },
      platform: 'win32',
      pathExists: exists,
      homeDir: 'C:\\Users\\u',
    });
    expect(dir).toBe('C:\\custom-cargo\\bin');
  });

  test('CARGO_HOME도 비었으면 ~/.cargo/bin을 본다', () => {
    const exists = fakeExists(['/home/u/.cargo/bin/cargo']);
    const dir = findCargoBinDir({
      env: { PATH: '/usr/bin' },
      platform: 'linux',
      pathExists: exists,
      homeDir: '/home/u',
    });
    expect(dir).toBe('/home/u/.cargo/bin');
  });

  test('어디에도 없으면 null', () => {
    const dir = findCargoBinDir({
      env: { PATH: '/usr/bin' },
      platform: 'linux',
      pathExists: fakeExists([]),
      homeDir: '/home/u',
    });
    expect(dir).toBeNull();
  });
});

describe('MinGW 보강 탐색', () => {
  test('Windows가 아니면 null', () => {
    expect(
      findMingwBinDir({
        env: { PATH: '/usr/bin' },
        platform: 'linux',
        pathExists: fakeExists(['/usr/bin/gcc']),
        homeDir: '/home/u',
      })
    ).toBeNull();
  });

  test('PATH에 gcc가 이미 있으면 보강하지 않는다', () => {
    expect(
      findMingwBinDir({
        env: { Path: 'C:\\MinGW\\bin', LOCALAPPDATA: 'C:\\Users\\u\\AppData\\Local', USERPROFILE: 'C:\\Users\\u' },
        platform: 'win32',
        pathExists: fakeExists(['C:\\MinGW\\bin\\gcc.exe']),
        listDirs: () => [],
        homeDir: 'C:\\Users\\u',
      })
    ).toBeNull();
  });

  test('WinGet WinLibs 패키지에서 gcc.exe를 찾는다', () => {
    const wingetRoot = 'C:\\Users\\u\\AppData\\Local\\Microsoft\\WinGet\\Packages';
    const pkg = 'BrechtSanders.WinLibs.POSIX.UCRT_abc123';
    const gccDir = `${wingetRoot}\\${pkg}\\mingw64\\bin`;
    const dir = findMingwBinDir({
      env: { Path: 'C:\\Windows', LOCALAPPDATA: 'C:\\Users\\u\\AppData\\Local', USERPROFILE: 'C:\\Users\\u' },
      platform: 'win32',
      pathExists: fakeExists([`${gccDir}\\gcc.exe`]),
      listDirs: (root) => (root === wingetRoot ? ['Other.Pkg_zzz', pkg] : []),
      homeDir: 'C:\\Users\\u',
    });
    expect(dir).toBe(gccDir);
  });

  test('WinLibs 패키지가 여러 개면 정렬 순으로 gcc가 있는 첫 패키지를 고른다', () => {
    const wingetRoot = 'C:\\Users\\u\\AppData\\Local\\Microsoft\\WinGet\\Packages';
    const pkgA = 'BrechtSanders.WinLibs.POSIX.UCRT_aaa';
    const pkgZ = 'BrechtSanders.WinLibs.POSIX.UCRT_zzz';
    const gccDir = `${wingetRoot}\\${pkgZ}\\mingw64\\bin`;
    const dir = findMingwBinDir({
      env: { Path: 'C:\\Windows', LOCALAPPDATA: 'C:\\Users\\u\\AppData\\Local', USERPROFILE: 'C:\\Users\\u' },
      platform: 'win32',
      pathExists: fakeExists([`${gccDir}\\gcc.exe`]),
      // 정렬 결과 zzz가 뒤에 오도록 역순으로 넘긴다
      listDirs: (root) => (root === wingetRoot ? [pkgZ, pkgA] : []),
      homeDir: 'C:\\Users\\u',
    });
    expect(dir).toBe(gccDir);
  });

  test('WinGet에 없으면 msys2 / C:\\mingw64 / ~/.mingw64 순으로 찾는다', () => {
    const env = { Path: 'C:\\Windows', LOCALAPPDATA: 'C:\\Users\\u\\AppData\\Local', USERPROFILE: 'C:\\Users\\u' };
    expect(
      findMingwBinDir({
        env,
        platform: 'win32',
        pathExists: fakeExists(['C:\\mingw64\\bin\\gcc.exe', 'C:\\Users\\u\\.mingw64\\bin\\gcc.exe']),
        listDirs: () => [],
        homeDir: 'C:\\Users\\u',
      })
    ).toBe('C:\\mingw64\\bin');
    expect(
      findMingwBinDir({
        env,
        platform: 'win32',
        pathExists: fakeExists(['C:\\Users\\u\\.mingw64\\bin\\gcc.exe']),
        listDirs: () => [],
        homeDir: 'C:\\Users\\u',
      })
    ).toBe('C:\\Users\\u\\.mingw64\\bin');
  });

  test('후보가 모두 없으면 null', () => {
    expect(
      findMingwBinDir({
        env: { Path: 'C:\\Windows', LOCALAPPDATA: 'C:\\Users\\u\\AppData\\Local', USERPROFILE: 'C:\\Users\\u' },
        platform: 'win32',
        pathExists: fakeExists([]),
        listDirs: () => [],
        homeDir: 'C:\\Users\\u',
      })
    ).toBeNull();
  });
});

describe('prepareBuildEnv', () => {
  const windowsEnv = {
    Path: 'C:\\Windows',
    LOCALAPPDATA: 'C:\\Users\\u\\AppData\\Local',
    USERPROFILE: 'C:\\Users\\u',
  };

  test('cargo를 찾지 못하면 null을 반환한다', () => {
    const { spawn } = fakeSpawn();
    expect(
      prepareBuildEnv({
        baseEnv: { PATH: '/usr/bin' },
        platform: 'linux',
        homeDir: '/home/u',
        pathExists: fakeExists([]),
        spawn,
      })
    ).toBeNull();
  });

  test('cargo bin을 PATH 앞에 붙이고 CARGO_HOME을 설정한다', () => {
    const { calls, spawn } = fakeSpawn({ status: 0, stdout: 'stable-x86_64-pc-windows-msvc (default)\r\n' });
    const prepared = prepareBuildEnv({
      baseEnv: windowsEnv,
      platform: 'win32',
      homeDir: 'C:\\Users\\u',
      pathExists: fakeExists(['C:\\Users\\u\\.cargo', 'C:\\Users\\u\\.cargo\\bin\\cargo.exe']),
      spawn,
    });
    expect(prepared).not.toBeNull();
    expect(prepared?.cargoBin).toBe('C:\\Users\\u\\.cargo\\bin');
    expect(prepared?.mingwBin).toBeNull();
    expect(prepared?.pathKey).toBe('Path');
    expect(prepared?.env.Path).toBe('C:\\Users\\u\\.cargo\\bin;C:\\Windows');
    expect(prepared?.env.CARGO_HOME).toBe('C:\\Users\\u\\.cargo');
    expect(calls.length).toBeGreaterThan(0);
  });

  test('CARGO_HOME은 대소문자를 무시해 조회한다', () => {
    const { spawn } = fakeSpawn({ status: 0, stdout: 'stable-x86_64-pc-windows-msvc (default)' });
    const prepared = prepareBuildEnv({
      baseEnv: { ...windowsEnv, CargoHome: 'D:\\rust-home' },
      platform: 'win32',
      homeDir: 'C:\\Users\\u',
      pathExists: fakeExists(['D:\\rust-home\\bin\\cargo.exe', 'C:\\Users\\u\\.cargo']),
      spawn,
    });
    expect(prepared?.cargoBin).toBe('D:\\rust-home\\bin');
    // 기존 CargoHome 키를 인정하므로 CARGO_HOME을 중복으로 세팅하지 않는다
    expect('CARGO_HOME' in (prepared?.env ?? {})).toBe(false);
  });

  test('GNU 툴체인이면 MinGW를 찾아 PATH에 주입한다', () => {
    const wingetRoot = 'C:\\Users\\u\\AppData\\Local\\Microsoft\\WinGet\\Packages';
    const pkg = 'BrechtSanders.WinLibs.POSIX.UCRT_abc123';
    const gccDir = `${wingetRoot}\\${pkg}\\mingw64\\bin`;
    const { spawn } = fakeSpawn({
      status: 0,
      stdout: "stable-x86_64-pc-windows-gnu (directory override for 'C:\\proj')\r\n",
    });
    const prepared = prepareBuildEnv({
      baseEnv: windowsEnv,
      platform: 'win32',
      homeDir: 'C:\\Users\\u',
      pathExists: fakeExists([
        'C:\\Users\\u\\.cargo',
        'C:\\Users\\u\\.cargo\\bin\\cargo.exe',
        `${gccDir}\\gcc.exe`,
      ]),
      listDirs: (root: string) => (root === wingetRoot ? ['Other.Pkg_zzz', pkg] : []),
      spawn,
    });
    expect(prepared?.mingwBin).toBe(gccDir);
    expect(prepared?.env.Path).toBe(`${gccDir};C:\\Users\\u\\.cargo\\bin;C:\\Windows`);
  });
});

describe('로컬 bin 해석', () => {
  const root = 'C:\\proj\\kids-music-studio';
  const binDir = `${root}\\node_modules\\.bin`;

  test('Windows에서는 .exe → .cmd → 확장자 없음 순으로 찾는다', () => {
    expect(
      resolveLocalBin(root, 'tauri', 'win32', fakeExists([`${binDir}\\tauri.exe`, `${binDir}\\tauri.cmd`]))
    ).toBe(`${binDir}\\tauri.exe`);
    expect(resolveLocalBin(root, 'tauri', 'win32', fakeExists([`${binDir}\\tauri.cmd`]))).toBe(
      `${binDir}\\tauri.cmd`
    );
    expect(resolveLocalBin(root, 'tauri', 'win32', fakeExists([]))).toBeNull();
  });

  test('Linux/macOS에서는 확장자 없는 파일만 본다', () => {
    const posixRoot = '/proj/kids-music-studio';
    const posixBinDir = `${posixRoot}/node_modules/.bin`;
    expect(resolveLocalBin(posixRoot, 'vite', 'linux', fakeExists([`${posixBinDir}/vite`]))).toBe(
      `${posixBinDir}/vite`
    );
    expect(resolveLocalBin(posixRoot, 'vite', 'linux', fakeExists([`${posixBinDir}/vite.cmd`]))).toBeNull();
  });
});

describe('명령 실행', () => {
  test('일반 실행 파일은 shell 없이 cwd를 유지해 실행한다', () => {
    const { calls, spawn } = fakeSpawn({ status: 0 });
    const code = run('C:\\proj\\vite.exe', ['build'], {
      env: { PATH: 'C:\\Windows' },
      cwd: 'C:\\proj',
      platform: 'win32',
      spawn,
    });
    expect(code).toBe(0);
    expect(calls).toHaveLength(1);
    expect(calls[0].command).toBe('C:\\proj\\vite.exe');
    expect(calls[0].args).toEqual(['build']);
    expect(calls[0].options.cwd).toBe('C:\\proj');
    expect(calls[0].options.shell).toBeUndefined();
  });

  test('공백 포함 경로의 .cmd는 cmd.exe /d /s /c로 직접 인용해 실행한다', () => {
    const { calls, spawn } = fakeSpawn({ status: 0 });
    const cmdPath = 'C:\\Program Files\\Kids App\\node_modules\\.bin\\tauri.cmd';
    const code = run(cmdPath, ['build'], {
      env: { PATH: 'C:\\Windows', ComSpec: 'C:\\Windows\\System32\\cmd.exe' },
      cwd: 'C:\\Program Files\\Kids App',
      platform: 'win32',
      spawn,
    });
    expect(code).toBe(0);
    expect(calls).toHaveLength(1);
    expect(calls[0].command).toBe('C:\\Windows\\System32\\cmd.exe');
    expect(calls[0].args).toEqual(['/d', '/s', '/c', `""${cmdPath}" build"`]);
    expect(calls[0].options.windowsVerbatimArguments).toBe(true);
    expect(calls[0].options.shell).toBeUndefined();
    expect(calls[0].options.cwd).toBe('C:\\Program Files\\Kids App');
  });

  test('실패 상태 코드와 에러를 그대로 반영한다', () => {
    expect(run('bunx', ['vite', 'build'], { env: {}, cwd: '/proj', platform: 'linux', spawn: fakeSpawn({ status: 2 }).spawn })).toBe(2);
    expect(
      run('bunx', ['vite', 'build'], {
        env: {},
        cwd: '/proj',
        platform: 'linux',
        spawn: fakeSpawn({ status: null, error: new Error('not found') }).spawn,
      })
    ).toBe(1);
  });

  test('cmd 명령줄 인용', () => {
    expect(buildCmdCommandLine('C:\\a b\\tauri.cmd', ['build'])).toBe('"C:\\a b\\tauri.cmd" build');
    expect(buildCmdCommandLine('bunx.cmd', ['@tauri-apps/cli', 'build'])).toBe(
      'bunx.cmd @tauri-apps/cli build'
    );
    expect(buildCmdCommandLine('tool.cmd', ['--out', 'C:\\my dir\\out'])).toBe(
      'tool.cmd --out "C:\\my dir\\out"'
    );
  });
});

describe('툴체인 판별', () => {
  test('rustup active-toolchain 출력으로 GNU 여부를 판별한다', () => {
    expect(isGnuToolchain('stable-x86_64-pc-windows-gnu (default)')).toBe(true);
    expect(isGnuToolchain('stable-x86_64-pc-windows-msvc (default)')).toBe(false);
    expect(isGnuToolchain('')).toBe(false);
  });

  test('멀티라인·CRLF·directory override 출력도 판별한다', () => {
    expect(isGnuToolchain('stable-x86_64-pc-windows-gnu (default)\r\n')).toBe(true);
    expect(
      isGnuToolchain("stable-x86_64-pc-windows-gnu (directory override for 'C:\\proj')\r\n")
    ).toBe(true);
    expect(
      isGnuToolchain('info: syncing channel updates\r\nstable-x86_64-pc-windows-gnu (default)\r\n')
    ).toBe(true);
    expect(
      isGnuToolchain('info: syncing channel updates\nstable-x86_64-pc-windows-msvc (default)\n')
    ).toBe(false);
  });
});
