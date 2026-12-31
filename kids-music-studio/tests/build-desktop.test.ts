import { describe, expect, test } from 'bun:test';
import {
  findCargoBinDir,
  findDirInPath,
  findMingwBinDir,
  hasExecutableInPath,
  isGnuToolchain,
  prependPathEntries,
  splitPathList,
} from '../scripts/build-desktop.mjs';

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

describe('툴체인 판별', () => {
  test('rustup active-toolchain 출력으로 GNU 여부를 판별한다', () => {
    expect(isGnuToolchain('stable-x86_64-pc-windows-gnu (default)')).toBe(true);
    expect(isGnuToolchain('stable-x86_64-pc-windows-msvc (default)')).toBe(false);
    expect(isGnuToolchain('')).toBe(false);
  });
});
