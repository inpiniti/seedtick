// web-drafts.test.ts - 웹 입력 초안 보존(localStorage) 헬퍼 단위 테스트
import { describe, expect, test } from 'bun:test';
import {
  type DraftStorage,
  clearCommentDraft,
  clearNewPostDraft,
  readCommentDraft,
  readNewPostDraft,
  readSelectedPostId,
  writeCommentDraft,
  writeNewPostDraft,
  writeSelectedPostId,
} from '../web/src/drafts.ts';

class MemoryStorage implements DraftStorage {
  private map = new Map<string, string>();
  getItem(key: string): string | null {
    return this.map.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    this.map.set(key, value);
  }
  removeItem(key: string): void {
    this.map.delete(key);
  }
}

describe('new post draft', () => {
  test('작성 중인 새 요청 내용을 그대로 복원한다', () => {
    const storage = new MemoryStorage();
    writeNewPostDraft(storage, {
      title: '제목',
      body: '본문 내용',
      type: 'incident',
      priority: 'high',
      tags: 'css, ui',
      autoDispatch: false,
      composerOpen: true,
    });
    expect(readNewPostDraft(storage)).toEqual({
      title: '제목',
      body: '본문 내용',
      type: 'incident',
      priority: 'high',
      tags: 'css, ui',
      autoDispatch: false,
      composerOpen: true,
    });
  });

  test('복원할 수 없는 인라인 첨부 토큰은 제거하고 저장한다', () => {
    const storage = new MemoryStorage();
    writeNewPostDraft(storage, {
      title: '제목',
      body: '앞 [[attach:local-abc123]] 뒤',
      type: 'request',
      priority: 'normal',
      tags: '',
      autoDispatch: true,
      composerOpen: true,
    });
    expect(readNewPostDraft(storage)?.body).toBe('앞  뒤');
  });

  test('내용이 비어 있고 모달도 닫혀 있으면 초안을 지우고 null을 돌려준다', () => {
    const storage = new MemoryStorage();
    writeNewPostDraft(storage, {
      title: '제목',
      body: '본문',
      type: 'request',
      priority: 'normal',
      tags: '',
      autoDispatch: true,
      composerOpen: true,
    });
    writeNewPostDraft(storage, {
      title: '',
      body: '',
      type: 'request',
      priority: 'normal',
      tags: '',
      autoDispatch: true,
      composerOpen: false,
    });
    expect(readNewPostDraft(storage)).toBeNull();
  });

  test('모달만 열어 둔 빈 초안도 복원한다', () => {
    const storage = new MemoryStorage();
    writeNewPostDraft(storage, {
      title: '',
      body: '',
      type: 'request',
      priority: 'normal',
      tags: '',
      autoDispatch: true,
      composerOpen: true,
    });
    expect(readNewPostDraft(storage)?.composerOpen).toBe(true);
  });

  test('손상된 저장값은 null을 돌려주고 잘못된 유형/우선순위는 기본값으로 보정한다', () => {
    const storage = new MemoryStorage();
    storage.setItem('agent-board:draft:v1:new-post', '{broken json');
    expect(readNewPostDraft(storage)).toBeNull();

    storage.setItem(
      'agent-board:draft:v1:new-post',
      JSON.stringify({ title: 't', type: 'weird', priority: 'weird', composerOpen: true })
    );
    const draft = readNewPostDraft(storage);
    expect(draft?.type).toBe('request');
    expect(draft?.priority).toBe('normal');
  });

  test('명시적으로 지우면 초안이 사라진다', () => {
    const storage = new MemoryStorage();
    writeNewPostDraft(storage, {
      title: '제목',
      body: '',
      type: 'request',
      priority: 'normal',
      tags: '',
      autoDispatch: true,
      composerOpen: false,
    });
    clearNewPostDraft(storage);
    expect(readNewPostDraft(storage)).toBeNull();
  });
});

describe('comment draft', () => {
  test('게시글별로 댓글 초안을 분리해 보존한다', () => {
    const storage = new MemoryStorage();
    writeCommentDraft(storage, 'post-a', '첫 번째 글 댓글');
    writeCommentDraft(storage, 'post-b', '두 번째 글 댓글');
    expect(readCommentDraft(storage, 'post-a')).toBe('첫 번째 글 댓글');
    expect(readCommentDraft(storage, 'post-b')).toBe('두 번째 글 댓글');
    expect(readCommentDraft(storage, 'post-c')).toBe('');
  });

  test('댓글 초안의 인라인 첨부 토큰은 제거한다', () => {
    const storage = new MemoryStorage();
    writeCommentDraft(storage, 'post-a', '내용 [[attach:local-1]] 끝');
    expect(readCommentDraft(storage, 'post-a')).toBe('내용  끝');
  });

  test('빈 댓글은 저장본을 지운다', () => {
    const storage = new MemoryStorage();
    writeCommentDraft(storage, 'post-a', '내용');
    writeCommentDraft(storage, 'post-a', '   ');
    expect(readCommentDraft(storage, 'post-a')).toBe('');
  });

  test('명시적으로 지울 수 있다', () => {
    const storage = new MemoryStorage();
    writeCommentDraft(storage, 'post-a', '내용');
    clearCommentDraft(storage, 'post-a');
    expect(readCommentDraft(storage, 'post-a')).toBe('');
  });
});

describe('selected post ui state', () => {
  test('마지막으로 열어 둔 게시글 ID를 복원한다', () => {
    const storage = new MemoryStorage();
    writeSelectedPostId(storage, 'post-11');
    expect(readSelectedPostId(storage)).toBe('post-11');
    writeSelectedPostId(storage, null);
    expect(readSelectedPostId(storage)).toBeNull();
  });
});

describe('storage failure safety', () => {
  const brokenStorage: DraftStorage = {
    getItem: () => {
      throw new Error('blocked');
    },
    setItem: () => {
      throw new Error('quota');
    },
    removeItem: () => {
      throw new Error('blocked');
    },
  };

  test('저장소 접근이 막혀도 예외를 던지지 않는다', () => {
    expect(() =>
      writeNewPostDraft(brokenStorage, {
        title: '제목',
        body: '본문',
        type: 'request',
        priority: 'normal',
        tags: '',
        autoDispatch: true,
        composerOpen: true,
      })
    ).not.toThrow();
    expect(readNewPostDraft(brokenStorage)).toBeNull();
    expect(() => writeCommentDraft(brokenStorage, 'post-a', '내용')).not.toThrow();
    expect(readCommentDraft(brokenStorage, 'post-a')).toBe('');
    expect(() => clearCommentDraft(brokenStorage, 'post-a')).not.toThrow();
    expect(() => clearNewPostDraft(brokenStorage)).not.toThrow();
    expect(() => writeSelectedPostId(brokenStorage, 'post-a')).not.toThrow();
    expect(readSelectedPostId(brokenStorage)).toBeNull();
  });
});
