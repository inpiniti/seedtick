import { afterEach, describe, expect, test } from 'bun:test';
import { isDesktopApp, openDataDir, openOutputsDir, saveOutputFile } from '../src/web/desktop.ts';

type InvokeFn = (cmd: string, args?: Record<string, unknown>) => Promise<unknown>;

function setWindow(value: unknown): void {
  Object.defineProperty(globalThis, 'window', {
    value,
    configurable: true,
    writable: true,
  });
}

function setTauri(invoke: InvokeFn | null): void {
  setWindow(invoke ? { __TAURI_INTERNALS__: { invoke } } : {});
}

afterEach(() => {
  delete (globalThis as { window?: unknown }).window;
});

describe('desktop.ts', () => {
  test('브라우저 환경에서는 조용히 물러난다', async () => {
    setWindow(undefined);
    expect(isDesktopApp()).toBe(false);
    expect(await openDataDir()).toBe(false);
    expect(await openOutputsDir('project-1')).toBe(false);
    expect(await saveOutputFile('project-1', 'video.mp4', '내 영상')).toBeNull();

    setWindow({});
    expect(isDesktopApp()).toBe(false);
  });

  test('데스크탑에서는 명령을 호출하고 성공을 판정한다', async () => {
    const calls: Array<{ cmd: string; args?: Record<string, unknown> }> = [];
    setTauri(async (cmd, args) => {
      calls.push({ cmd, args });
      if (cmd === 'save_output_file') return '/home/user/내 영상.mp4';
      return null;
    });

    expect(isDesktopApp()).toBe(true);
    expect(await openDataDir()).toBe(true);
    expect(await openOutputsDir('project-1')).toBe(true);
    expect(await saveOutputFile('project-1', 'out.mp4', '내 영상')).toBe('/home/user/내 영상.mp4');

    expect(calls).toEqual([
      { cmd: 'open_data_dir', args: undefined },
      { cmd: 'open_outputs_dir', args: { projectId: 'project-1' } },
      {
        cmd: 'save_output_file',
        args: { projectId: 'project-1', fileName: 'out.mp4', suggestedName: '내 영상' },
      },
    ]);
  });

  test('저장 대화상자를 취소하면 null을 돌려준다', async () => {
    setTauri(async () => null);
    expect(await saveOutputFile('project-1', 'out.mp4', '내 영상')).toBeNull();
  });

  test('invoke 실패 시 Rust 오류 메시지를 그대로 전파한다', async () => {
    setTauri(async (cmd) => {
      if (cmd === 'open_data_dir') throw '데이터 폴더를 열지 못했어요: 접근 거부';
      if (cmd === 'open_outputs_dir') throw new Error('출력 폴더를 열지 못했어요: 없음');
      throw { message: '영상 파일을 저장하지 못했어요: 디스크 부족' };
    });

    await expect(openDataDir()).rejects.toThrow('데이터 폴더를 열지 못했어요: 접근 거부');
    await expect(openOutputsDir('project-1')).rejects.toThrow('출력 폴더를 열지 못했어요: 없음');
    await expect(saveOutputFile('project-1', 'out.mp4', '내 영상')).rejects.toThrow(
      '영상 파일을 저장하지 못했어요: 디스크 부족'
    );
  });
});
