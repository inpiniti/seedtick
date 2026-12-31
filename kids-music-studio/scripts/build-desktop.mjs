#!/usr/bin/env node
// 데스크탑 앱 빌드 래퍼 (Node/Bun 공용 ESM)
// 셸 PATH에 cargo/rustup/MinGW가 없어도 Rust 툴체인을 자동으로 찾아 `vite build` → `tauri build`를 실행해요.
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { posix, resolve, win32 } from 'node:path';
import { fileURLToPath } from 'node:url';

function pathApi(platform) {
  return platform === 'win32' ? { join: win32.join, sep: '\\' } : { join: posix.join, sep: '/' };
}

function delimiterFor(platform) {
  return platform === 'win32' ? ';' : ':';
}

function exeName(name, platform) {
  return platform === 'win32' && !/\.(exe|cmd|bat)$/i.test(name) ? `${name}.exe` : name;
}

/**
 * PATH 항목의 앞뒤 공백과 감싸는 큰따옴표(Windows `"C:\Program Files\..."` 형식)를 제거해요.
 */
function cleanPathEntry(entry) {
  let value = String(entry ?? '').trim();
  if (value.length >= 2 && value.startsWith('"') && value.endsWith('"')) {
    value = value.slice(1, -1).trim();
  }
  return value;
}

/**
 * PATH 문자열을 구분자로 나눠 빈 항목을 제거해요.
 */
export function splitPathList(pathValue, platform = process.platform) {
  const sep = delimiterFor(platform);
  return String(pathValue ?? '')
    .split(sep)
    .map(cleanPathEntry)
    .filter((entry) => entry.length > 0);
}

/**
 * PATH 문자열 맨 앞에 디렉터리들을 prepend하고 중복은 제거해요(대소문자 무시, Windows).
 */
export function prependPathEntries(pathValue, entries, platform = process.platform) {
  const sep = delimiterFor(platform);
  const all = [];
  const seen = new Set();
  const key = (entry) => (platform === 'win32' ? entry.toLowerCase() : entry);
  for (const entry of [...entries, ...splitPathList(pathValue, platform)]) {
    const trimmed = cleanPathEntry(entry);
    if (!trimmed) continue;
    const k = key(trimmed.replace(/[\\/]+$/, '') || trimmed);
    if (seen.has(k)) continue;
    seen.add(k);
    all.push(trimmed);
  }
  return all.join(sep);
}

/**
 * PATH 목록에서 실행 파일이 존재하는 첫 디렉터리를 반환해요.
 */
export function findDirInPath(envPath, executable, platform = process.platform, pathExists = existsSync) {
  const { join } = pathApi(platform);
  const exe = exeName(executable, platform);
  for (const dir of splitPathList(envPath, platform)) {
    if (pathExists(join(dir, exe))) return dir;
  }
  return null;
}

/**
 * PATH에 해당 실행 파일이 하나라도 있는지 확인해요.
 */
export function hasExecutableInPath(envPath, executable, platform = process.platform, pathExists = existsSync) {
  return findDirInPath(envPath, executable, platform, pathExists) !== null;
}

/**
 * 환경 변수 키를 대소문자·밑줄 무시하고 찾아요(Windows는 `Path`/`PATH`, `CargoHome`/`CARGO_HOME` 혼용).
 */
function envFindKey(env, name) {
  if (!env) return undefined;
  const normalize = (value) => value.toLowerCase().replace(/_/g, '');
  const target = normalize(name);
  return Object.keys(env).find((key) => normalize(key) === target);
}

function envValue(env, name) {
  const key = envFindKey(env, name);
  return key === undefined ? undefined : env[key];
}

function envPathValue(env, platform) {
  if (platform === 'win32') return envValue(env, 'PATH') ?? '';
  return env.PATH ?? env.Path ?? env.path ?? '';
}

/**
 * cargo 실행 파일이 있는 bin 디렉터리를 탐색해요.
 * 순서: PATH의 cargo → CARGO_HOME/bin/cargo → ~/.cargo/bin/cargo
 */
export function findCargoBinDir({
  env = process.env,
  platform = process.platform,
  pathExists = existsSync,
  homeDir = homedir(),
} = {}) {
  const { join } = pathApi(platform);
  const exe = exeName('cargo', platform);
  const fromPath = findDirInPath(envPathValue(env, platform), 'cargo', platform, pathExists);
  if (fromPath) return fromPath;

  const candidates = [];
  const cargoHome = envValue(env, 'CARGO_HOME');
  if (cargoHome) candidates.push(join(cargoHome, 'bin'));
  if (homeDir) candidates.push(join(homeDir, '.cargo', 'bin'));

  for (const dir of candidates) {
    if (pathExists(join(dir, exe))) return dir;
  }
  return null;
}

/**
 * rustup 활성 툴체인 이름이 Windows GNU(-gnu)인지 판별해요.
 */
export function isGnuToolchain(toolchainText) {
  const text = String(toolchainText ?? '').trim();
  if (!text) return false;
  return text.split(/\r?\n/).some((line) => /-gnu(\s|$)/i.test(line.trim()));
}

/**
 * 활성 툴체인이 GNU일 때 MinGW `gcc.exe`가 있는 디렉터리를 찾아요.
 * PATH에 이미 gcc가 있으면 null(보강 불필요)을 돌려줘요.
 */
export function findMingwBinDir({
  env = process.env,
  platform = process.platform,
  pathExists = existsSync,
  listDirs = (dir) => {
    try {
      return readdirSync(dir, { withFileTypes: true })
        .filter((entry) => entry.isDirectory())
        .map((entry) => entry.name);
    } catch {
      return [];
    }
  },
  homeDir = homedir(),
} = {}) {
  if (platform !== 'win32') return null;
  const { join } = pathApi(platform);
  if (hasExecutableInPath(envPathValue(env, platform), 'gcc', platform, pathExists)) return null;

  const localAppData = envValue(env, 'LOCALAPPDATA') ?? (homeDir ? join(homeDir, 'AppData', 'Local') : '');
  const userProfile = envValue(env, 'USERPROFILE') ?? homeDir ?? '';
  const wingetRoot = localAppData ? join(localAppData, 'Microsoft', 'WinGet', 'Packages') : '';

  const candidates = [];
  if (wingetRoot) {
    const packages = listDirs(wingetRoot)
      .filter((name) => /winlibs/i.test(name))
      .sort();
    for (const pkg of packages) candidates.push(join(wingetRoot, pkg, 'mingw64', 'bin'));
  }
  candidates.push('C:\\msys64\\mingw64\\bin', 'C:\\mingw64\\bin');
  if (userProfile) candidates.push(join(userProfile, '.mingw64', 'bin'));

  for (const dir of candidates) {
    if (pathExists(join(dir, 'gcc.exe'))) return dir;
  }
  return null;
}

export function resolveLocalBin(projectRoot, name, platform, pathExists = existsSync) {
  const { join } = pathApi(platform);
  const binDir = join(projectRoot, 'node_modules', '.bin');
  const names = platform === 'win32' ? [`${name}.exe`, `${name}.cmd`, name] : [name];
  for (const candidate of names) {
    const full = join(binDir, candidate);
    if (pathExists(full)) return full;
  }
  return null;
}

/**
 * cmd.exe `/d /s /c`에 넘길 명령줄을 만들어요. 공백·특수문자가 있는 인자는 큰따옴표로 감싸요.
 */
export function buildCmdCommandLine(command, args = []) {
  const quote = (value) => {
    const text = String(value ?? '');
    if (text.length === 0) return '""';
    if (/[\s"&<>|^()%!;,=]/.test(text)) return `"${text.replace(/"/g, '\\"')}"`;
    return text;
  };
  return [quote(command), ...args.map(quote)].join(' ');
}

/**
 * Node 22+에서 `shell: true`를 쓰지 않도록 Windows `.cmd`/`.bat`은 `cmd.exe /d /s /c`로 직접 실행해요.
 * (DEP0190 경고 회피 + 공백 포함 경로에서도 동작)
 */
function spawnCommand(command, args, { env, cwd, platform = process.platform, spawn = spawnSync, ...spawnOptions } = {}) {
  const isBatch = platform === 'win32' && /\.(cmd|bat)$/i.test(command);
  if (isBatch) {
    const comspec = envValue(env, 'ComSpec') || envValue(env, 'COMSPEC') || process.env.ComSpec || 'cmd.exe';
    const line = buildCmdCommandLine(command, args);
    return spawn(comspec, ['/d', '/s', '/c', `"${line}"`], {
      env,
      cwd,
      windowsVerbatimArguments: true,
      ...spawnOptions,
    });
  }
  return spawn(command, args, { env, cwd, ...spawnOptions });
}

export function run(command, args, { env = process.env, cwd, platform = process.platform, spawn = spawnSync } = {}) {
  const result = spawnCommand(command, args, { env, cwd, platform, spawn, stdio: 'inherit' });
  if (result.error) {
    console.error(`명령을 실행하지 못했어요: ${command} (${result.error.message})`);
    return 1;
  }
  if (typeof result.status === 'number') return result.status;
  return result.signal ? 1 : 0;
}

function readActiveToolchain(cargoBinDir, env, platform, { pathExists = existsSync, spawn = spawnSync } = {}) {
  const { join } = pathApi(platform);
  const rustup = join(cargoBinDir, exeName('rustup', platform));
  if (pathExists(rustup)) {
    const result = spawnCommand(rustup, ['show', 'active-toolchain'], {
      env,
      platform,
      spawn,
      encoding: 'utf8',
    });
    if (result.status === 0 && result.stdout) return result.stdout.trim();
  }
  const fromPath = spawnCommand('rustup', ['show', 'active-toolchain'], {
    env,
    platform,
    spawn,
    encoding: 'utf8',
  });
  if (fromPath.status === 0 && fromPath.stdout) return fromPath.stdout.trim();
  return '';
}

/**
 * 빌드용 환경 변수를 준비해요. cargo를 찾지 못하면 null을 반환해요.
 */
export function prepareBuildEnv({
  baseEnv = process.env,
  platform = process.platform,
  homeDir = homedir(),
  pathExists = existsSync,
  listDirs,
  spawn = spawnSync,
} = {}) {
  const env = { ...baseEnv };
  const pathKey = envFindKey(env, 'PATH') ?? 'PATH';
  const { join } = pathApi(platform);

  const cargoBin = findCargoBinDir({ env, platform, pathExists, homeDir });
  if (!cargoBin) return null;

  let nextPath = prependPathEntries(env[pathKey] ?? '', [cargoBin], platform);
  const defaultCargoHome = join(homeDir, '.cargo');
  if (!envValue(env, 'CARGO_HOME') && homeDir && pathExists(defaultCargoHome)) {
    env.CARGO_HOME = defaultCargoHome;
  }
  env[pathKey] = nextPath;

  const addedMingw = [];
  if (platform === 'win32') {
    const toolchain = readActiveToolchain(cargoBin, env, platform, { pathExists, spawn });
    if (isGnuToolchain(toolchain)) {
      const mingw = findMingwBinDir({ env, platform, pathExists, listDirs, homeDir });
      if (mingw) {
        nextPath = prependPathEntries(nextPath, [mingw], platform);
        env[pathKey] = nextPath;
        addedMingw.push(mingw);
      } else if (!hasExecutableInPath(nextPath, 'gcc', platform, pathExists)) {
        console.warn(
          '[build:desktop] 활성 Rust 툴체인이 GNU인데 gcc(MinGW)를 찾지 못했어요. ' +
            'WinLibs/MSYS2 MinGW를 설치하거나 `rustup default stable-x86_64-pc-windows-msvc`로 MSVC 툴체인을 사용해 주세요.'
        );
      }
    }
  }

  return { env, pathKey, cargoBin, mingwBin: addedMingw[0] ?? null };
}

export function main() {
  const projectRoot = resolve(fileURLToPath(new URL('..', import.meta.url)));
  const platform = process.platform;
  const prepared = prepareBuildEnv({ platform });
  if (!prepared) {
    console.error(
      '[build:desktop] Rust(cargo)를 찾지 못했어요. https://rustup.rs 에서 Rust를 설치하거나 ' +
        '`~/.cargo/bin`(Windows: `%USERPROFILE%\\.cargo\\bin`)을 PATH에 추가한 뒤 다시 실행해 주세요.'
    );
    return 1;
  }
  const { env } = prepared;
  console.log(`[build:desktop] cargo: ${prepared.cargoBin}`);
  if (prepared.mingwBin) console.log(`[build:desktop] MinGW: ${prepared.mingwBin}`);

  const viteBin = resolveLocalBin(projectRoot, 'vite', platform);
  const viteCode = viteBin
    ? run(viteBin, ['build'], { env, cwd: projectRoot, platform })
    : run(platform === 'win32' ? 'bunx.cmd' : 'bunx', ['vite', 'build'], { env, cwd: projectRoot, platform });
  if (viteCode !== 0) return viteCode;

  const tauriBin = resolveLocalBin(projectRoot, 'tauri', platform);
  const tauriCode = tauriBin
    ? run(tauriBin, ['build'], { env, cwd: projectRoot, platform })
    : run(platform === 'win32' ? 'bunx.cmd' : 'bunx', ['@tauri-apps/cli', 'build'], {
        env,
        cwd: projectRoot,
        platform,
      });
  return tauriCode;
}

function isMainModule() {
  if (typeof import.meta.main === 'boolean') return import.meta.main;
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    return resolve(entry).toLowerCase() === fileURLToPath(import.meta.url).toLowerCase();
  } catch {
    return false;
  }
}

if (isMainModule()) {
  process.exit(main());
}
