// App.tsx - Agent Board 웹 애플리케이션 루트 (Supabase Auth + Realtime + 데모 폴백 + Kill Switch)

import type { Session } from '@supabase/supabase-js';
import {
  Activity,
  Bot,
  LayoutDashboard,
  Loader2,
  LogIn,
  LogOut,
  PauseCircle,
  PlayCircle,
  ShieldCheck,
  Sliders,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { replaceInlineAttachmentIds } from './attachmentEditor';
import {
  AUTH_SERVICE_URL,
  authServiceOrigin,
  buildAuthPopupUrl,
  buildAuthRedirectUrl,
  consumeOAuthCallback,
  isTrustedAuthMessage,
} from './auth';
import {
  type PendingUpload,
  addHumanComment,
  createBoardPost,
  enqueueRunnerCommand,
  fetchBoardSnapshot,
  fetchPostDetails,
  getSession,
  isSupabaseConfigured,
  saveAgentProfile,
  signInWithSeedtickAuth,
  signOut,
  subscribeRealtime,
  supabase,
  toggleSkillEnabled,
  updatePostAutoDispatch,
  updatePostStatus,
  updateSystemSettings,
  upsertMcpServer,
} from './boardClient';
import { AgentsView } from './components/AgentsView';
import { BoardView } from './components/BoardView';
import { CapabilitiesView } from './components/CapabilitiesView';
import {
  BoardSkeleton,
  POST_STATUS_META,
  formatRelativeTime,
  isRunnerFresh,
} from './components/StatusBadges';
import {
  DEMO_COMMENTS,
  DEMO_RUNS,
  DEMO_RUN_EVENTS,
  DEMO_SNAPSHOT,
  DEMO_TASKS,
} from './demoData';
import { readSelectedPostId, resolveDraftStorage, writeSelectedPostId } from './drafts';
import type {
  AgentProfile,
  AgentRun,
  BoardAttachment,
  BoardComment,
  BoardDocument,
  BoardPost,
  BoardStateSnapshot,
  BoardTask,
  PostStatus,
  PostType,
  Priority,
  RunEvent,
} from './types';

type NavTab = 'board' | 'agents' | 'capabilities';

const NAV_ITEMS = [
  { id: 'board', label: '게시판', icon: LayoutDashboard },
  { id: 'agents', label: '에이전트 설정', icon: Bot },
  { id: 'capabilities', label: '스킬 · 업그레이드', icon: Sliders },
] as const;

export function App() {
  const [session, setSession] = useState<Session | null>(null);
  const [authReady, setAuthReady] = useState(!isSupabaseConfigured);
  const [authError, setAuthError] = useState<string | null>(null);
  const [signingIn, setSigningIn] = useState(false);
  const popupRef = useRef<Window | null>(null);
  const popupPollRef = useRef<number | null>(null);
  const popupSettledRef = useRef(false);

  const [activeTab, setActiveTab] = useState<NavTab>('board');
  const [snapshot, setSnapshot] = useState<BoardStateSnapshot | null>(
    isSupabaseConfigured ? null : DEMO_SNAPSHOT
  );
  const [loading, setLoading] = useState(isSupabaseConfigured);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [toast, setToast] = useState<{ message: string; tone: 'info' | 'error' } | null>(null);

  const draftStorage = useMemo(() => resolveDraftStorage(), []);
  const [selectedPostId, setSelectedPostId] = useState<string | null>(() =>
    readSelectedPostId(draftStorage)
  );
  const selectedPostIdRef = useRef<string | null>(null);
  const [postDetail, setPostDetail] = useState<{
    comments: BoardComment[];
    tasks: BoardTask[];
    runs: AgentRun[];
    events: RunEvent[];
    attachments: BoardAttachment[];
    documents: BoardDocument[];
  } | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);

  useEffect(() => {
    selectedPostIdRef.current = selectedPostId;
    writeSelectedPostId(draftStorage, selectedPostId);
  }, [selectedPostId, draftStorage]);

  // 새로고침 후 복원한 게시글이 더 이상 없으면 목록으로 되돌린다.
  useEffect(() => {
    if (!selectedPostId || !snapshot) return;
    if (!snapshot.posts.some((post) => post.id === selectedPostId)) {
      setSelectedPostId(null);
    }
  }, [snapshot, selectedPostId]);

  // 데모 모드용 인메모리 상세 저장소
  const demoCommentsRef = useRef<Record<string, BoardComment[]>>(DEMO_COMMENTS);
  const demoTasksRef = useRef<Record<string, BoardTask[]>>(DEMO_TASKS);
  const demoRunsRef = useRef<Record<string, AgentRun[]>>(DEMO_RUNS);

  const showToast = useCallback((message: string, tone: 'info' | 'error' = 'info') => {
    setToast({ message, tone });
    setTimeout(() => {
      setToast((prev) => (prev?.message === message ? null : prev));
    }, 3600);
  }, []);

  // Supabase 인증 세션 감시
  useEffect(() => {
    if (!isSupabaseConfigured || !supabase) return;
    void getSession().then((s) => {
      setSession(s);
      setAuthReady(true);
    });
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      setSession(nextSession);
    });
    return () => subscription.unsubscribe();
  }, []);

  const refreshSnapshot = useCallback(async () => {
    if (!isSupabaseConfigured) return;
    try {
      const next = await fetchBoardSnapshot();
      setSnapshot(next);
      setLoadError(null);
    } catch (err) {
      const message =
        err instanceof Error ? err.message : '데이터를 불러오지 못했어요. 잠시 뒤 다시 시도해 주세요.';
      setLoadError(message);
      showToast(message, 'error');
    } finally {
      setLoading(false);
    }
  }, [showToast]);

  const refreshPostDetail = useCallback(
    async (postId: string | null, options?: { silent?: boolean }) => {
      if (!postId) {
        setPostDetail(null);
        return;
      }
      if (!isSupabaseConfigured) {
        const runs = demoRunsRef.current[postId] ?? [];
        const events = runs.flatMap((r) => DEMO_RUN_EVENTS[r.id] ?? []);
        setPostDetail({
          comments: demoCommentsRef.current[postId] ?? [],
          tasks: demoTasksRef.current[postId] ?? [],
          runs,
          events,
          attachments: [],
          documents: [],
        });
        return;
      }
      if (!options?.silent) {
        setDetailLoading(true);
      }
      try {
        const detail = await fetchPostDetails(postId);
        setPostDetail(detail);
      } catch (err) {
        showToast(err instanceof Error ? err.message : '상세 정보를 불러오지 못했어요.', 'error');
      } finally {
        if (!options?.silent) {
          setDetailLoading(false);
        }
      }
    },
    [showToast]
  );

  // 로그인 후 데이터 로드 + Realtime 구독 (게시글 전환 시 구독을 끊지 않고 무음 백그라운드 갱신)
  useEffect(() => {
    if (!isSupabaseConfigured || !session) return;
    setLoading(true);
    void refreshSnapshot();

    let debounceTimer: ReturnType<typeof setTimeout> | null = null;
    const unsubscribe = subscribeRealtime(() => {
      if (debounceTimer) clearTimeout(debounceTimer);
      debounceTimer = setTimeout(() => {
        void refreshSnapshot();
        const activePostId = selectedPostIdRef.current;
        if (activePostId) void refreshPostDetail(activePostId, { silent: true });
      }, 350);
    });

    return () => {
      if (debounceTimer) clearTimeout(debounceTimer);
      unsubscribe();
    };
  }, [session, refreshSnapshot, refreshPostDetail]);

  useEffect(() => {
    void refreshPostDetail(selectedPostId);
  }, [selectedPostId, refreshPostDetail]);

  const stopAuthPopup = useCallback(() => {
    if (popupPollRef.current !== null) {
      window.clearInterval(popupPollRef.current);
      popupPollRef.current = null;
    }
    const popup = popupRef.current;
    popupRef.current = null;
    if (popup && !popup.closed) {
      try {
        popup.close();
      } catch {
        // 이미 닫힌 창이면 무시한다.
      }
    }
  }, []);

  // OAuth 2.0 리다이렉트 콜백(`?code=...&state=...`) 자동 처리
  useEffect(() => {
    if (!isSupabaseConfigured || !authReady || session) return;
    const callback = consumeOAuthCallback();
    if (callback.kind === 'none') return;
    if (callback.kind === 'error') {
      setAuthError(callback.message);
      return;
    }
    setAuthError(null);
    setSigningIn(true);
    void signInWithSeedtickAuth({ code: callback.code, redirectUri: callback.redirectUri })
      .catch((err) => {
        setAuthError(
          err instanceof Error
            ? err.message
            : 'Seedtick Auth 로그인에 실패했어요. 다시 시도해 주세요.'
        );
      })
      .finally(() => {
        setSigningIn(false);
      });
  }, [authReady, session]);

  // Seedtick Auth 팝업 postMessage 수신 (origin·타입·토큰 형식 검증)
  useEffect(() => {
    if (!isSupabaseConfigured) return;
    const expectedOrigin = authServiceOrigin();
    const onMessage = (event: MessageEvent) => {
      if (!isTrustedAuthMessage(event, expectedOrigin)) return;
      popupSettledRef.current = true;
      stopAuthPopup();
      setAuthError(null);
      setSigningIn(true);
      void signInWithSeedtickAuth({ token: event.data.token })
        .catch((err) => {
          setAuthError(
            err instanceof Error
              ? err.message
              : 'Seedtick Auth 로그인에 실패했어요. 다시 시도해 주세요.'
          );
        })
        .finally(() => {
          setSigningIn(false);
        });
    };
    window.addEventListener('message', onMessage);
    return () => {
      window.removeEventListener('message', onMessage);
      stopAuthPopup();
    };
  }, [stopAuthPopup]);

  const handleRedirectLogin = () => {
    stopAuthPopup();
    setAuthError(null);
    setSigningIn(true);
    window.location.assign(buildAuthRedirectUrl());
  };

  const handleSeedtickAuthLogin = () => {
    setAuthError(null);
    stopAuthPopup();
    popupSettledRef.current = false;

    const popup = window.open(
      buildAuthPopupUrl(),
      'seedtick-auth',
      'popup=1,width=480,height=680'
    );
    // 모바일 Safari 등 팝업이 차단되면 OAuth 2.0 리다이렉트 흐름으로 자연스럽게 전환한다.
    if (!popup) {
      handleRedirectLogin();
      return;
    }

    popupRef.current = popup;
    setSigningIn(true);
    try {
      popup.focus();
    } catch {
      // 포커스 이동 실패는 무시한다.
    }

    popupPollRef.current = window.setInterval(() => {
      if (!popup.closed) return;
      stopAuthPopup();
      if (!popupSettledRef.current) {
        setSigningIn(false);
      }
    }, 500);
  };

  // 로그인 화면 (Supabase 연결 모드 & 미로그인)
  if (isSupabaseConfigured && !authReady) {
    return (
      <div className="mx-auto max-w-4xl px-4 py-14">
        <BoardSkeleton />
      </div>
    );
  }

  if (isSupabaseConfigured && !session) {
    return (
      <div className="flex min-h-screen items-center justify-center px-4">
        <div className="ab-card w-full max-w-md space-y-6 p-7">
          <div className="flex items-center gap-3">
            <span className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[rgba(47,111,237,0.13)] text-[#6ea8ff]">
              <ShieldCheck className="h-5 w-5" aria-hidden="true" />
            </span>
            <div>
              <h1 className="text-xl font-bold text-[#ececf1]">Agent Board 로그인</h1>
              <p className="mt-0.5 text-xs text-[#9a9aa3]">
                Seedtick 중앙 Auth 한 번 로그인으로 바로 이용할 수 있어요.
              </p>
            </div>
          </div>

          {authError ? (
            <div
              role="alert"
              className="rounded-xl border border-[rgba(242,85,90,0.45)] bg-[rgba(242,85,90,0.1)] px-4 py-3 text-xs font-medium leading-relaxed text-[#ff8f94]"
            >
              {authError}
            </div>
          ) : null}

          <div className="space-y-2.5">
            <button
              type="button"
              onClick={handleSeedtickAuthLogin}
              disabled={signingIn}
              className="ab-btn-primary inline-flex min-h-[46px] w-full items-center justify-center gap-2 text-sm"
            >
              {signingIn ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              ) : (
                <LogIn className="h-4 w-4" aria-hidden="true" />
              )}
              {signingIn ? 'Seedtick Auth 확인 중…' : 'Seedtick Auth로 로그인'}
            </button>

            <button
              type="button"
              onClick={handleRedirectLogin}
              disabled={signingIn}
              className="inline-flex min-h-[40px] w-full items-center justify-center rounded-lg border border-[#26262b] bg-[#151518] px-4 text-xs font-semibold text-[#9a9aa3] transition hover:bg-[#1c1c20] hover:text-[#ececf1] disabled:cursor-not-allowed disabled:opacity-45"
            >
              팝업이 안 열리면 현재 창에서 로그인하기
            </button>
          </div>

          <p className="text-center text-[11px] leading-relaxed text-[#6d6d76]">
            별도 회원가입이나 이메일 등록 없이{' '}
            <span className="text-[#9a9aa3]">{AUTH_SERVICE_URL.replace(/^https?:\/\//, '')}</span>{' '}
            세션으로 인증돼요.
          </p>
        </div>
      </div>
    );
  }

  const data = snapshot ?? DEMO_SNAPSHOT;
  const primaryRunner = data.runners[0];
  const runnerOnline = isRunnerFresh(primaryRunner);

  // 액션 핸들러들 (Supabase 실동작 + 데모 모드 지원)
  const handleTogglePause = async () => {
    const nextPaused = !data.settings.paused;
    if (!isSupabaseConfigured) {
      setSnapshot({
        ...data,
        settings: { ...data.settings, paused: nextPaused },
      });
      showToast(nextPaused ? '자동 실행을 일시정지했어요 (데모).' : '자동 실행을 다시 켰어요 (데모).');
      return;
    }
    await updateSystemSettings({ paused: nextPaused });
    showToast(nextPaused ? '모든 자동 실행을 일시정지했어요.' : 'PM 자동 실행을 다시 시작했어요.');
    await refreshSnapshot();
  };

  const handleCreatePost = async (input: {
    title: string;
    body_md: string;
    post_type: PostType;
    priority: Priority;
    tags: string[];
    auto_dispatch_pm: boolean;
    attachments?: PendingUpload[];
  }) => {
    if (!isSupabaseConfigured) {
      const nextNum = (data.posts[0]?.post_number ?? 0) + 1;
      const nowIso = new Date().toISOString();
      const post: BoardPost = {
        id: `post-demo-${Date.now()}`,
        post_number: nextNum,
        title: input.title,
        body_md: replaceInlineAttachmentIds(input.body_md, {}),
        post_type: input.post_type,
        status: 'inbox',
        priority: input.priority,
        author_type: 'human',
        author_name: '나',
        assigned_agent_id: 'agent-pm',
        tags: input.tags,
        auto_dispatch_pm: input.auto_dispatch_pm,
        pm_session_id: null,
        t3_thread_id: null,
        pr_url: null,
        auto_turn_count: 0,
        last_human_activity_at: nowIso,
        last_dispatched_at: null,
        created_at: nowIso,
        updated_at: nowIso,
      };
      setSnapshot({ ...data, posts: [post, ...data.posts] });
      showToast('요청을 올렸어요 (미리보기 데모 모드).');
      return;
    }
    const created = await createBoardPost(input);
    showToast('요청을 올렸어요. 로컬 러너가 감지하면 PM이 바로 시작해요.');
    await refreshSnapshot();
    setSelectedPostId(created.id);
  };

  const handleAddComment = async (
    postId: string,
    bodyMd: string,
    mentions: string[],
    attachments: PendingUpload[] = []
  ) => {
    if (!isSupabaseConfigured) {
      const next: BoardComment = {
        id: `c-${Date.now()}`,
        post_id: postId,
        author_type: 'human',
        author_name: '나',
        author_agent_id: null,
        comment_kind: 'normal',
        body_md: replaceInlineAttachmentIds(bodyMd, {}),
        mentions,
        run_id: null,
        created_at: new Date().toISOString(),
      };
      demoCommentsRef.current[postId] = [...(demoCommentsRef.current[postId] ?? []), next];
      await refreshPostDetail(postId);
      showToast('댓글을 남겼어요 (데모).');
      return;
    }
    await addHumanComment(postId, bodyMd, mentions, attachments);
    showToast('댓글을 보냈어요. PM이 이어서 확인할게요.');
    await refreshPostDetail(postId);
  };

  const handleUpdateStatus = async (postId: string, status: PostStatus) => {
    const notifyStatusChanged = () => {
      if (status === 'done') {
        showToast('완료로 바꿨어요.');
        return;
      }
      showToast(`'${POST_STATUS_META[status].label}' 상태로 바꿨어요.`);
    };
    if (!isSupabaseConfigured) {
      setSnapshot({
        ...data,
        posts: data.posts.map((p) => (p.id === postId ? { ...p, status } : p)),
      });
      notifyStatusChanged();
      return;
    }
    try {
      await updatePostStatus(postId, status);
    } catch (err) {
      // 스키마 미적용(제약 위반) 등으로 상태 변경이 실패해도 앱이 죽지 않도록 안내만 띄운다.
      showToast(
        err instanceof Error ? err.message : '게시글 상태를 변경하지 못했어요. 잠시 뒤 다시 시도해 주세요.',
        'error'
      );
      return;
    }
    notifyStatusChanged();
    await refreshSnapshot();
  };

  const handleTogglePostAutoDispatch = async (postId: string, nextValue: boolean) => {
    if (!isSupabaseConfigured) {
      setSnapshot({
        ...data,
        posts: data.posts.map((p) =>
          p.id === postId ? { ...p, auto_dispatch_pm: nextValue } : p
        ),
      });
      return;
    }
    await updatePostAutoDispatch(postId, nextValue);
    showToast(
      nextValue
        ? '이 게시글의 PM 자동 실행을 켰어요. 러너가 곧 확인할게요.'
        : '이 게시글의 PM 자동 실행을 껐어요.'
    );
    await refreshSnapshot();
  };

  const handleDispatchPm = async (postId: string) => {
    if (!isSupabaseConfigured) {
      showToast('데모 모드예요. Supabase와 로컬 러너를 연결하면 PM이 실제로 실행돼요.');
      return;
    }
    await enqueueRunnerCommand('dispatch_post', { post_id: postId });
    showToast('로컬 러너에게 PM 실행 명령을 보냈어요.');
  };

  const handleCancelRun = async (runId: string) => {
    if (!isSupabaseConfigured) return;
    await enqueueRunnerCommand('cancel_run', { run_id: runId });
    showToast('실행 중단 요청을 보냈어요.');
  };

  const handleSaveAgent = async (
    agentInput: Omit<
      AgentProfile,
      'id' | 'created_at' | 'updated_at' | 'usage_count' | 'last_used_at' | 'version'
    > & { id?: string; version?: number },
    skillIds: string[],
    mcpIds: string[]
  ) => {
    if (!isSupabaseConfigured) {
      const nowIso = new Date().toISOString();
      const id = agentInput.id ?? `agent-demo-${Date.now()}`;
      const existing = data.agents.find((a) => a.id === id);
      const nextAgent: AgentProfile = {
        ...agentInput,
        id,
        version: (existing?.version ?? 0) + 1,
        usage_count: existing?.usage_count ?? 0,
        last_used_at: existing?.last_used_at ?? null,
        created_at: existing?.created_at ?? nowIso,
        updated_at: nowIso,
      };
      const nextAgents = existing
        ? data.agents.map((a) => (a.id === id ? nextAgent : a))
        : [...data.agents, nextAgent];
      setSnapshot({
        ...data,
        agents: nextAgents,
        agentSkillMap: { ...data.agentSkillMap, [id]: skillIds },
        agentMcpMap: { ...data.agentMcpMap, [id]: mcpIds },
      });
      showToast('에이전트 설정을 저장했어요 (데모).');
      return;
    }
    await saveAgentProfile(agentInput, skillIds, mcpIds);
    showToast('에이전트 설정을 저장했어요. 다음 실행부터 바로 적용돼요.');
    await refreshSnapshot();
  };

  const handleTestAgent = async (agentId: string) => {
    if (!isSupabaseConfigured) {
      showToast('데모 모드예요. 로컬 러너가 연결되면 테스트 실행 결과를 받아볼 수 있어요.');
      return;
    }
    await enqueueRunnerCommand('test_agent', { agent_id: agentId });
    showToast('로컬 러너에게 연결 테스트를 요청했어요.');
  };

  const handleToggleSkill = async (skillId: string, enabled: boolean) => {
    if (!isSupabaseConfigured) {
      setSnapshot({
        ...data,
        skills: data.skills.map((s) => (s.id === skillId ? { ...s, enabled } : s)),
      });
      return;
    }
    await toggleSkillEnabled(skillId, enabled);
    await refreshSnapshot();
  };

  const handleSyncCapabilities = async () => {
    if (!isSupabaseConfigured) {
      showToast('데모 모드예요. 로컬 러너 실행 시 자동으로 동기화돼요.');
      return;
    }
    await enqueueRunnerCommand('sync_capabilities');
    showToast('로컬 스킬·MCP·AI Gateway 모델 재스캔을 요청했어요.');
  };

  const handleRunUpgradeCheck = async () => {
    if (!isSupabaseConfigured) {
      showToast('점검 결과 새로운 변경이 없어 현재 구성을 유지했어요 (데모).');
      return;
    }
    await enqueueRunnerCommand('run_upgrade_check');
    showToast('로컬 러너에게 2주 업그레이드 수동 점검을 요청했어요.');
  };

  const handleRollbackSnapshot = async (snapshotId: string) => {
    if (!isSupabaseConfigured) return;
    await enqueueRunnerCommand('rollback_snapshot', { snapshot_id: snapshotId });
    showToast('이전 스냅샷으로 설정 복원을 요청했어요.');
  };

  const handleUpdateMaxConcurrency = async (value: number) => {
    const clamped = Math.min(20, Math.max(1, Math.round(value)));
    if (!isSupabaseConfigured) {
      setSnapshot({ ...data, settings: { ...data.settings, max_concurrency: clamped } });
      showToast(`동시 실행 한도를 ${clamped}개로 저장했어요 (데모).`);
      return;
    }
    try {
      await updateSystemSettings({ max_concurrency: clamped });
      showToast(`동시 실행 한도를 ${clamped}개로 저장했어요. 러너가 다음 점검부터 반영해요.`);
      await refreshSnapshot();
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : '동시 실행 한도를 저장하지 못했어요. 잠시 뒤 다시 시도해 주세요.',
        'error'
      );
    }
  };

  const handleUpdateUpgradeSettings = async (patch: {
    upgrade_interval_days?: number;
    auto_apply_upgrades?: boolean;
  }) => {
    if (!isSupabaseConfigured) {
      setSnapshot({ ...data, settings: { ...data.settings, ...patch } });
      return;
    }
    await updateSystemSettings(patch);
    showToast('업그레이드 주기를 저장했어요.');
    await refreshSnapshot();
  };

  const handleAddMcp = async (input: {
    slug: string;
    name: string;
    description: string;
    transport: 'stdio' | 'http' | 'sse';
    command_or_url: string;
    args_json: string[];
    required_env_keys: string[];
    scope_tags: string[];
  }) => {
    if (!isSupabaseConfigured) {
      setSnapshot({
        ...data,
        mcps: [
          ...data.mcps,
          {
            ...input,
            id: `mcp-${Date.now()}`,
            version: '1.0.0',
            trust_level: 'community',
            health_status: 'unknown',
            health_detail: '데모 등록',
            enabled: true,
            last_checked_at: new Date().toISOString(),
          },
        ],
      });
      showToast('MCP 서버를 등록했어요 (데모).');
      return;
    }
    await upsertMcpServer(input);
    await enqueueRunnerCommand('sync_capabilities');
    showToast('MCP 서버를 등록하고 로컬 헬스체크를 요청했어요.');
    await refreshSnapshot();
  };

  const renderNav = (className: string) => (
    <nav className={`flex items-center gap-1 ${className}`} aria-label="주요 메뉴">
      {NAV_ITEMS.map((item) => {
        const Icon = item.icon;
        const active = activeTab === item.id;
        return (
          <button
            key={item.id}
            type="button"
            onClick={() => setActiveTab(item.id)}
            aria-current={active ? 'page' : undefined}
            className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg px-2.5 py-1.5 text-xs font-semibold transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2f6fed] md:rounded-xl md:px-3.5 md:py-2 md:text-sm"
            style={{
              backgroundColor: active ? '#232329' : 'transparent',
              color: active ? '#ececf1' : '#9a9aa3',
            }}
          >
            <Icon className="h-3.5 w-3.5 md:h-4 md:w-4" />
            {item.label}
          </button>
        );
      })}
    </nav>
  );

  return (
    <div className="min-h-screen bg-[#0a0a0b]">
      {/* 상단 고정 네비게이션: 데스크톱 1줄, 모바일은 브랜드+상태 1줄 / 탭 1줄로 압축 */}
      <header className="sticky top-0 z-30 border-b border-[#26262b] bg-[#101012]">
        <div className="mx-auto flex max-w-[1600px] flex-wrap items-center gap-x-3 gap-y-1.5 px-3 py-2 sm:px-4 sm:py-3 md:gap-x-6 lg:px-6">
          <div className="flex min-w-0 items-center gap-2 md:gap-6">
            <button
              type="button"
              onClick={() => {
                setActiveTab('board');
                setSelectedPostId(null);
              }}
              className="flex items-center gap-2 rounded-lg text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2f6fed]"
            >
              <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#2f6fed] text-white sm:h-9 sm:w-9">
                <Bot className="h-4 w-4 sm:h-5 sm:w-5" />
              </span>
              <span className="text-[15px] font-bold text-[#ececf1] sm:text-base">Agent Board</span>
            </button>

            {renderNav('hidden md:flex')}
          </div>

          <div className="ml-auto flex items-center gap-1.5 sm:gap-2">
            {/* 로컬 러너 상태 배지: 모바일에서는 아이콘 + 활성/최대 수만 표시 */}
            <div
              className="inline-flex items-center gap-1.5 rounded-full border border-[#26262b] bg-[#151518] px-2 py-1 text-[11px] font-semibold sm:gap-2 sm:px-3 sm:py-1.5 sm:text-xs"
              title={
                primaryRunner
                  ? `${primaryRunner.hostname} · ${primaryRunner.claude_version ?? 'Claude'} · 마지막 핑 ${formatRelativeTime(primaryRunner.last_heartbeat_at)}`
                  : '로컬 러너 미연결'
              }
              aria-label={
                runnerOnline
                  ? `러너 온라인 (${primaryRunner?.active_runs ?? 0}/${primaryRunner?.max_concurrency ?? 3})`
                  : '러너 대기 중'
              }
            >
              <Activity
                className="h-3.5 w-3.5 shrink-0"
                style={{ color: runnerOnline ? '#3ecf8e' : '#6d6d76' }}
                aria-hidden="true"
              />
              <span className="hidden text-[#ececf1] sm:inline">
                {runnerOnline
                  ? `러너 온라인 (${primaryRunner?.active_runs ?? 0}/${primaryRunner?.max_concurrency ?? 3})`
                  : '러너 대기 중'}
              </span>
              <span className="text-[#ececf1] sm:hidden">
                {runnerOnline
                  ? `${primaryRunner?.active_runs ?? 0}/${primaryRunner?.max_concurrency ?? 3}`
                  : '대기'}
              </span>
            </div>

            {/* 전역 Kill Switch */}
            <button
              type="button"
              onClick={() => void handleTogglePause()}
              aria-label={
                data.settings.paused
                  ? '자동 실행 일시정지됨 — 눌러서 다시 시작'
                  : 'PM 자동 실행 중 — 눌러서 일시정지'
              }
              title={data.settings.paused ? '눌러서 다시 시작' : '눌러서 일시정지'}
              className="inline-flex items-center gap-1 rounded-full px-2 py-1 text-[11px] font-semibold transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2f6fed] sm:gap-1.5 sm:px-3 sm:py-1.5 sm:text-xs"
              style={{
                backgroundColor: data.settings.paused ? 'rgba(242,85,90,0.1)' : 'rgba(47,191,113,0.1)',
                color: data.settings.paused ? '#ff8f94' : '#3ecf8e',
              }}
            >
              {data.settings.paused ? (
                <>
                  <PauseCircle className="h-3.5 w-3.5" aria-hidden="true" />
                  <span className="hidden sm:inline">자동 실행 일시정지됨</span>
                  <span className="sm:hidden">일시정지</span>
                </>
              ) : (
                <>
                  <PlayCircle className="h-3.5 w-3.5" aria-hidden="true" />
                  <span className="hidden sm:inline">PM 자동 실행 중</span>
                  <span className="sm:hidden">자동 켜짐</span>
                </>
              )}
            </button>

            {isSupabaseConfigured ? (
              <button
                type="button"
                onClick={() => void signOut()}
                aria-label="로그아웃"
                className="rounded-lg p-1.5 text-[#6d6d76] transition hover:bg-[#1c1c20] hover:text-[#ececf1] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2f6fed] sm:p-2"
              >
                <LogOut className="h-4 w-4" />
              </button>
            ) : null}
          </div>

          {renderNav('ab-hscroll order-last -mx-1 w-[calc(100%+0.5rem)] gap-1 px-1 md:hidden')}
        </div>
      </header>

      {/* 데모 안내 배너 */}
      {!isSupabaseConfigured ? (
        <div className="border-b border-[rgba(110,168,255,0.45)] bg-[rgba(47,111,237,0.13)] px-3 py-2 text-center text-[11px] font-medium leading-relaxed text-[#8ab8ff] sm:px-4 sm:py-2.5 sm:text-xs">
          현재 미리보기 데모 모드예요. 신규 Supabase 프로젝트의 <code>VITE_SUPABASE_URL</code>과{' '}
          <code>VITE_SUPABASE_ANON_KEY</code>를 설정하면 실시간 협업 보드로 바로 전환돼요.
        </div>
      ) : null}

      {/* 토스트 알림 */}
      {toast ? (
        <div
          role="status"
          className="fixed inset-x-3 bottom-3 z-50 rounded-xl px-4 py-3 text-sm font-semibold text-white shadow-lg sm:inset-x-auto sm:bottom-5 sm:right-5"
          style={{ backgroundColor: toast.tone === 'error' ? '#f2555a' : '#232329' }}
        >
          {toast.message}
        </div>
      ) : null}

      {/* 메인 콘텐츠 */}
      <main className="mx-auto max-w-[1600px] px-3 py-4 sm:px-4 sm:py-7 lg:px-6">
        {loading ? (
          <BoardSkeleton />
        ) : isSupabaseConfigured && !snapshot && loadError ? (
          <div className="ab-card flex flex-col items-center justify-center px-4 py-10 text-center sm:px-6 sm:py-14">
            <div className="mb-3.5 inline-flex h-12 w-12 items-center justify-center rounded-xl bg-[rgba(242,85,90,0.1)] text-[#ff8f94]">
              <Activity className="h-6 w-6" aria-hidden="true" />
            </div>
            <h3 className="text-base font-bold text-[#ececf1]">보드 데이터를 불러오지 못했어요</h3>
            <p className="mt-1.5 max-w-md text-sm text-[#9a9aa3]">{loadError}</p>
            <button
              type="button"
              onClick={() => {
                setLoading(true);
                void refreshSnapshot();
              }}
              className="ab-btn-primary mt-5 inline-flex items-center gap-2 text-sm"
            >
              다시 시도
            </button>
          </div>
        ) : activeTab === 'board' ? (
          <BoardView
            posts={data.posts}
            agents={data.agents}
            settings={data.settings}
            selectedPostId={selectedPostId}
            onSelectPost={setSelectedPostId}
            postDetail={postDetail}
            detailLoading={detailLoading}
            onCreatePost={handleCreatePost}
            onAddComment={handleAddComment}
            onUpdateStatus={handleUpdateStatus}
            onToggleAutoDispatch={handleTogglePostAutoDispatch}
            onDispatchPm={handleDispatchPm}
            onCancelRun={handleCancelRun}
          />
        ) : activeTab === 'agents' ? (
          <AgentsView
            agents={data.agents}
            agentSkillMap={data.agentSkillMap}
            agentMcpMap={data.agentMcpMap}
            skills={data.skills}
            mcps={data.mcps}
            gatewayModels={data.gatewayModels}
            latestUpgrade={data.upgradeChecks[0] ?? null}
            onSaveAgent={handleSaveAgent}
            onTestAgent={handleTestAgent}
          />
        ) : (
          <CapabilitiesView
            settings={data.settings}
            skills={data.skills}
            mcps={data.mcps}
            upgradeChecks={data.upgradeChecks}
            onToggleSkill={handleToggleSkill}
            onSyncCapabilities={handleSyncCapabilities}
            onRunUpgradeCheck={handleRunUpgradeCheck}
            onRollbackSnapshot={handleRollbackSnapshot}
            onUpdateUpgradeSettings={handleUpdateUpgradeSettings}
            onUpdateMaxConcurrency={handleUpdateMaxConcurrency}
            onAddMcp={handleAddMcp}
          />
        )}
      </main>
    </div>
  );
}
