// AgentsView.tsx - PM 및 동적 서브에이전트 설정실 (실행 모드, AI-Gateway 모델 라우팅, 프롬프트, 권한, 스킬/MCP)

import { Bot, Cpu, FlaskConical, Loader2, Plus, Settings2, Shield } from 'lucide-react';
import { useMemo, useState } from 'react';
import type {
  AgentLifecycle,
  AgentProfile,
  AgentStatus,
  ExecutionMode,
  GatewayModel,
  McpServerRecord,
  PermissionMode,
  ProviderRoute,
  ReasoningEffort,
  SkillRecord,
  UpgradeCheckRecord,
  WorktreePolicy,
} from '../types';
import {
  DEFAULT_OPENCODE_MODEL,
  OPENCODE_FREE_MODELS,
  normalizeOpenCodeFallbackModelId,
  normalizeOpenCodeModelId,
} from '../opencodeModels';
import { Modal, ModalCloseButton } from './Modal';
import { EmptyState, formatDday, formatRelativeTime } from './StatusBadges';

interface AgentsViewProps {
  agents: AgentProfile[];
  agentSkillMap: Record<string, string[]>;
  agentMcpMap: Record<string, string[]>;
  skills: SkillRecord[];
  mcps: McpServerRecord[];
  gatewayModels: GatewayModel[];
  latestUpgrade: UpgradeCheckRecord | null;
  onSaveAgent: (
    agent: Omit<
      AgentProfile,
      'id' | 'created_at' | 'updated_at' | 'usage_count' | 'last_used_at' | 'version'
    > & { id?: string; version?: number },
    skillIds: string[],
    mcpIds: string[]
  ) => Promise<void>;
  onTestAgent: (agentId: string) => Promise<void>;
}

const DEFAULT_MODEL_SUGGESTIONS = ['sonnet', 'deepseek-4.1', 'opus', 'haiku'];

interface EditorDraft {
  id?: string;
  version?: number;
  slug: string;
  display_name: string;
  role_type: 'pm' | 'subagent';
  specialty_role: string;
  languagesText: string;
  description: string;
  system_prompt: string;
  execution_mode: ExecutionMode;
  provider_route: ProviderRoute;
  model_id: string;
  fallback_model_id: string;
  reasoning_effort: ReasoningEffort;
  max_budget_usd: number;
  max_turns: number;
  permission_mode: PermissionMode;
  allowedToolsText: string;
  disallowedToolsText: string;
  worktree_policy: WorktreePolicy;
  lifecycle: AgentLifecycle;
  status: AgentStatus;
  created_by: 'human' | 'pm' | 'system';
  skillIds: string[];
  mcpIds: string[];
}

function toDraft(
  agent: AgentProfile | null,
  skillIds: string[],
  mcpIds: string[]
): EditorDraft {
  if (!agent) {
    return {
      slug: '',
      display_name: '',
      role_type: 'subagent',
      specialty_role: 'frontend',
      languagesText: 'typescript, css',
      description: '',
      system_prompt: '',
      execution_mode: 'opencode',
      provider_route: 'opencode_direct',
      model_id: DEFAULT_OPENCODE_MODEL,
      fallback_model_id: '',
      reasoning_effort: 'medium',
      max_budget_usd: 2.5,
      max_turns: 40,
      permission_mode: 'workspace_write',
      allowedToolsText: 'Read, Grep, Glob, Edit, Write, Bash',
      disallowedToolsText: '',
      worktree_policy: 'isolate_on_write',
      lifecycle: 'reusable',
      status: 'active',
      created_by: 'human',
      skillIds,
      mcpIds,
    };
  }
  return {
    id: agent.id,
    version: agent.version,
    slug: agent.slug,
    display_name: agent.display_name,
    role_type: agent.role_type,
    specialty_role: agent.specialty_role,
    languagesText: agent.languages.join(', '),
    description: agent.description,
    system_prompt: agent.system_prompt,
    execution_mode: agent.execution_mode,
    provider_route: agent.execution_mode === 'opencode' ? 'opencode_direct' : 'ai_gateway',
    model_id: agent.model_id,
    fallback_model_id: agent.fallback_model_id ?? '',
    reasoning_effort: agent.reasoning_effort,
    max_budget_usd: agent.max_budget_usd,
    max_turns: agent.max_turns,
    permission_mode: agent.permission_mode,
    allowedToolsText: agent.allowed_tools.join(', '),
    disallowedToolsText: agent.disallowed_tools.join(', '),
    worktree_policy: agent.worktree_policy,
    lifecycle: agent.lifecycle,
    status: agent.status,
    created_by: agent.created_by,
    skillIds,
    mcpIds,
  };
}

export function AgentsView({
  agents,
  agentSkillMap,
  agentMcpMap,
  skills,
  mcps,
  gatewayModels,
  latestUpgrade,
  onSaveAgent,
  onTestAgent,
}: AgentsViewProps) {
  const [showArchived, setShowArchived] = useState(false);
  const [draft, setDraft] = useState<EditorDraft | null>(null);
  const [saving, setSaving] = useState(false);
  const [testingId, setTestingId] = useState<string | null>(null);

  const pmAgent = useMemo(() => agents.find((a) => a.role_type === 'pm') ?? null, [agents]);
  const subagents = useMemo(
    () =>
      agents.filter(
        (a) => a.role_type === 'subagent' && (showArchived || a.status !== 'archived')
      ),
    [agents, showArchived]
  );

  const isOpenCodeDraft = draft?.execution_mode === 'opencode';
  const modelChoices = useMemo(() => {
    if (isOpenCodeDraft) {
      return [...OPENCODE_FREE_MODELS];
    }
    const ids = new Set<string>(DEFAULT_MODEL_SUGGESTIONS);
    for (const m of gatewayModels) {
      // opencode/* 는 opencode-shim 텍스트 전용 경로라 도구 호출이 필요한 에이전트 선택지에서 제외한다.
      if (m.available && !m.model_id.toLowerCase().startsWith('opencode/')) {
        ids.add(m.model_id);
      }
    }
    if (draft?.model_id && !draft.model_id.toLowerCase().startsWith('opencode/')) {
      ids.add(draft.model_id);
    }
    return [...ids];
  }, [gatewayModels, draft?.model_id, isOpenCodeDraft]);

  const openEditor = (agent: AgentProfile | null) => {
    if (agent) {
      setDraft(toDraft(agent, agentSkillMap[agent.id] ?? [], agentMcpMap[agent.id] ?? []));
    } else {
      const boardMcp = mcps.find((m) => m.slug === 'agent-board');
      setDraft(toDraft(null, [], boardMcp ? [boardMcp.id] : []));
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!draft) return;
    setSaving(true);
    try {
      const normalizedSlug =
        draft.slug.trim() ||
        draft.display_name
          .toLowerCase()
          .replace(/[^a-z0-9-]+/g, '-')
          .replace(/^-+|-+$/g, '') ||
        `subagent-${Date.now().toString(36)}`;

      const languages = draft.languagesText
        .split(',')
        .map((s) => s.trim().toLowerCase())
        .filter(Boolean);
      const allowedTools = draft.allowedToolsText
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      const disallowedTools = draft.disallowedToolsText
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);

      const isOpenCode = draft.execution_mode === 'opencode';
      const modelId = isOpenCode
        ? normalizeOpenCodeModelId(draft.model_id)
        : draft.model_id.trim() && !draft.model_id.trim().toLowerCase().startsWith('opencode/')
          ? draft.model_id.trim()
          : 'sonnet';
      const fallbackModelId = isOpenCode
        ? normalizeOpenCodeFallbackModelId(draft.fallback_model_id)
        : draft.fallback_model_id.trim() &&
            !draft.fallback_model_id.trim().toLowerCase().startsWith('opencode/')
          ? draft.fallback_model_id.trim()
          : null;

      await onSaveAgent(
        {
          id: draft.id,
          version: draft.version,
          slug: normalizedSlug,
          display_name: draft.display_name.trim() || normalizedSlug,
          role_type: draft.role_type,
          specialty_role: draft.specialty_role.trim() || 'general',
          languages,
          description: draft.description.trim(),
          system_prompt: draft.system_prompt.trim(),
          execution_mode: draft.execution_mode,
          provider_route: isOpenCode ? 'opencode_direct' : 'ai_gateway',
          model_id: modelId,
          fallback_model_id: fallbackModelId,
          reasoning_effort: draft.reasoning_effort,
          max_budget_usd: Number(draft.max_budget_usd) || 2.5,
          max_turns: Number(draft.max_turns) || 40,
          permission_mode: draft.permission_mode,
          allowed_tools: allowedTools,
          disallowed_tools: disallowedTools,
          worktree_policy: draft.worktree_policy,
          lifecycle: draft.lifecycle,
          status: draft.status,
          created_by: draft.created_by,
        },
        draft.skillIds,
        draft.mcpIds
      );
      setDraft(null);
    } finally {
      setSaving(false);
    }
  };

  const handleTest = async (agentId: string) => {
    setTestingId(agentId);
    try {
      await onTestAgent(agentId);
    } finally {
      setTestingId(null);
    }
  };

  const toggleId = (list: string[], id: string): string[] =>
    list.includes(id) ? list.filter((item) => item !== id) : [...list, id];

  return (
    <div className="space-y-4 sm:space-y-6">
      <div className="flex items-center justify-between gap-2 sm:flex-wrap sm:gap-3">
        <div className="min-w-0">
          <h1 className="text-xl font-bold text-[#ececf1] sm:text-2xl">에이전트 설정실</h1>
          <p className="mt-1 hidden text-sm text-[#9a9aa3] sm:block">
            PM과 동적 서브에이전트의 실행 경로(Claude 직접 · T3 Code), AI-Gateway 모델, 스킬, MCP를 관리해요.
          </p>
        </div>
        <button
          type="button"
          onClick={() => openEditor(null)}
          className="ab-btn-primary inline-flex shrink-0 items-center gap-1.5 text-sm sm:gap-2"
        >
          <Plus className="h-4 w-4" />
          <span className="hidden sm:inline">서브에이전트 직접 만들기</span>
          <span className="sm:hidden">에이전트 추가</span>
        </button>
      </div>

      {/* 마스터 PM 카드 */}
      {pmAgent ? (
        <section className="ab-card p-4 sm:p-6">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center rounded-full bg-[rgba(47,111,237,0.13)] px-2.5 py-1 text-xs font-bold text-[#6ea8ff]">
                  마스터 PM
                </span>
                <span className="font-mono text-xs text-[#6d6d76]">{pmAgent.slug}</span>
                <span className="text-xs text-[#6d6d76]">· v{pmAgent.version}</span>
              </div>
              <h2 className="text-xl font-bold text-[#ececf1]">{pmAgent.display_name}</h2>
              <p className="max-w-2xl text-sm text-[#9a9aa3]">{pmAgent.description}</p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={testingId === pmAgent.id}
                onClick={() => void handleTest(pmAgent.id)}
                className="ab-btn-secondary inline-flex items-center gap-2 text-sm"
              >
                {testingId === pmAgent.id ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <FlaskConical className="h-4 w-4" />
                )}
                연결 테스트
              </button>
              <button
                type="button"
                onClick={() => openEditor(pmAgent)}
                className="ab-btn-primary inline-flex items-center gap-2 text-sm"
              >
                <Settings2 className="h-4 w-4" />
                PM 설정 편집하기
              </button>
            </div>
          </div>

          <div className="mt-5 grid grid-cols-2 gap-4 border-t border-[#26262b] pt-5 sm:grid-cols-4">
            <div>
              <p className="text-xs text-[#6d6d76]">실행 경로</p>
              <p className="mt-1 text-sm font-bold text-[#ececf1]">
                {pmAgent.execution_mode === 't3_code'
                  ? 'T3 Code 스레드'
                  : pmAgent.execution_mode === 'opencode'
                    ? 'OpenCode 직통'
                    : pmAgent.execution_mode === 'auto'
                      ? '자동 선택'
                      : 'Claude Code 직접'}
              </p>
            </div>
            <div>
              <p className="text-xs text-[#6d6d76]">모델 라우팅</p>
              <p className="mt-1 text-sm font-bold text-[#ececf1]">
                {pmAgent.model_id}{' '}
                <span className="text-xs font-medium text-[#6d6d76]">
                  {pmAgent.execution_mode === 'opencode'
                    ? '(OpenCode Zen 무료)'
                    : '(AI Gateway 고정)'}
                </span>
              </p>
            </div>
            <div>
              <p className="text-xs text-[#6d6d76]">탑재 역량</p>
              <p className="mt-1 text-sm font-bold text-[#ececf1]">
                스킬 {(agentSkillMap[pmAgent.id] ?? []).length}개 · MCP{' '}
                {(agentMcpMap[pmAgent.id] ?? []).length}개
              </p>
            </div>
            <div>
              <p className="text-xs text-[#6d6d76]">다음 2주 업그레이드 점검</p>
              <p className="mt-1 text-sm font-bold text-[#6ea8ff]">
                {formatDday(latestUpgrade?.next_check_at)}
              </p>
            </div>
          </div>
        </section>
      ) : null}

      {/* 동적 서브에이전트 로스터 */}
      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-lg font-bold text-[#ececf1]">
            전문 서브에이전트 풀 ({subagents.length})
          </h2>
          <label className="inline-flex items-center gap-2 text-xs font-medium text-[#9a9aa3]">
            <input
              type="checkbox"
              checked={showArchived}
              onChange={(e) => setShowArchived(e.target.checked)}
              className="h-4 w-4 accent-[#2f6fed]"
            />
            보관된 일회성 에이전트도 보기
          </label>
        </div>

        {subagents.length === 0 ? (
          <EmptyState
            icon={Bot}
            title="아직 생성된 서브에이전트가 없어요"
            description="게시판에 요청을 올리면 PM이 디자인·보안·테스트·디버깅·언어별 전문가를 알아서 만들어 배치해요."
          />
        ) : (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            {subagents.map((agent) => (
              <div key={agent.id} className="ab-card flex flex-col justify-between p-4 sm:p-5">
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="rounded-md bg-[#1c1c20] px-2 py-0.5 text-[11px] font-semibold text-[#9a9aa3]">
                          {agent.specialty_role}
                        </span>
                        <span className="rounded-md bg-[rgba(47,111,237,0.13)] px-2 py-0.5 text-[11px] font-semibold text-[#6ea8ff]">
                          {agent.created_by === 'pm' ? 'PM 생성' : '직접 등록'}
                        </span>
                        {agent.permission_mode === 'read_only' ? (
                          <span className="inline-flex items-center gap-0.5 rounded-md bg-[rgba(47,191,113,0.1)] px-2 py-0.5 text-[11px] font-semibold text-[#3ecf8e]">
                            <Shield className="h-3 w-3" />
                            읽기 전용
                          </span>
                        ) : null}
                      </div>
                      <h3 className="mt-2 text-base font-bold text-[#ececf1]">
                        {agent.display_name}
                      </h3>
                      <p className="font-mono text-xs text-[#6d6d76]">{agent.slug}</p>
                    </div>
                    <span className="text-xs font-semibold text-[#6d6d76]">
                      사용 {agent.usage_count}회
                    </span>
                  </div>

                  <p className="mt-2.5 text-sm text-[#9a9aa3]">
                    {agent.description || '설명이 아직 없어요.'}
                  </p>

                  <div className="mt-3 flex flex-wrap gap-1.5">
                    {agent.languages.map((lang) => (
                      <span
                        key={lang}
                        className="rounded-full bg-[#151518] px-2.5 py-0.5 text-xs font-medium text-[#9a9aa3]"
                      >
                        {lang}
                      </span>
                    ))}
                  </div>
                </div>

                <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-[#26262b] pt-3.5 text-xs text-[#6d6d76]">
                  <div className="flex items-center gap-2">
                    <Cpu className="h-3.5 w-3.5 text-[#6ea8ff]" />
                    <span>
                      {agent.model_id} ·{' '}
                      {agent.execution_mode === 't3_code'
                        ? 'T3 Code'
                        : agent.execution_mode === 'opencode'
                          ? 'OpenCode 직통'
                          : agent.execution_mode === 'auto'
                            ? '자동 선택'
                            : 'Claude 직접'}
                    </span>
                    <span>· 스킬 {(agentSkillMap[agent.id] ?? []).length}개</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <span>{formatRelativeTime(agent.last_used_at)}</span>
                    <button
                      type="button"
                      onClick={() => openEditor(agent)}
                      className="rounded-lg bg-[#1c1c20] px-3 py-1.5 font-semibold text-[#ececf1] transition hover:bg-[#26262b] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2f6fed]"
                    >
                      설정
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* 에이전트 상세 편집 모달 */}
      {draft ? (
        <Modal
          open
          onClose={() => setDraft(null)}
          labelledBy="agent-editor-title"
          className="w-full max-w-3xl"
        >
          <form
            onSubmit={handleSave}
            className="ab-card max-h-[90vh] w-full max-w-3xl overflow-y-auto p-4 sm:p-6"
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Bot className="h-5 w-5 text-[#6ea8ff]" />
                <h2 id="agent-editor-title" className="text-lg font-bold text-[#ececf1]">
                  {draft.id ? `${draft.display_name} 설정 편집` : '새 전문 서브에이전트 만들기'}
                </h2>
              </div>
              <ModalCloseButton onClick={() => setDraft(null)} />
            </div>

            <div className="mt-5 space-y-5">
              {/* 기본 정보 */}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-[#9a9aa3]">표시 이름</label>
                  <input
                    required
                    value={draft.display_name}
                    onChange={(e) => setDraft({ ...draft, display_name: e.target.value })}
                    placeholder="예: CSS 디자인 전문가"
                    className="ab-input"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-[#9a9aa3]">
                    고유 슬러그 (영문)
                  </label>
                  <input
                    required
                    disabled={draft.role_type === 'pm'}
                    value={draft.slug}
                    onChange={(e) => setDraft({ ...draft, slug: e.target.value })}
                    placeholder="css-design-specialist"
                    className="ab-input font-mono text-sm disabled:opacity-50"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-[#9a9aa3]">전문 역할</label>
                  <input
                    value={draft.specialty_role}
                    onChange={(e) => setDraft({ ...draft, specialty_role: e.target.value })}
                    placeholder="design, security, testing, debugging..."
                    className="ab-input"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-[#9a9aa3]">
                    전문 언어/스택 (쉼표 구분)
                  </label>
                  <input
                    value={draft.languagesText}
                    onChange={(e) => setDraft({ ...draft, languagesText: e.target.value })}
                    placeholder="typescript, css, react"
                    className="ab-input"
                  />
                </div>
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-[#9a9aa3]">역할 설명</label>
                <input
                  value={draft.description}
                  onChange={(e) => setDraft({ ...draft, description: e.target.value })}
                  placeholder="이 에이전트가 어떤 작업을 맡는지 한 줄로 적어 주세요."
                  className="ab-input"
                />
              </div>

              {/* 실행 경로 & 모델 라우팅 */}
              <div className="border-t border-[#26262b] pt-4">
                <h3 className="text-sm font-bold text-[#ececf1]">실행 경로 및 모델 라우팅</h3>
                <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-[#9a9aa3]">실행 하네스</label>
                    <select
                      value={draft.execution_mode}
                      onChange={(e) => {
                        const nextMode = e.target.value as ExecutionMode;
                        setDraft({
                          ...draft,
                          execution_mode: nextMode,
                          provider_route:
                            nextMode === 'opencode' ? 'opencode_direct' : 'ai_gateway',
                          model_id:
                            nextMode === 'opencode'
                              ? normalizeOpenCodeModelId(draft.model_id)
                              : draft.model_id.toLowerCase().startsWith('opencode/')
                                ? 'sonnet'
                                : draft.model_id,
                          fallback_model_id:
                            nextMode === 'opencode'
                              ? (normalizeOpenCodeFallbackModelId(draft.fallback_model_id) ?? '')
                              : draft.fallback_model_id.toLowerCase().startsWith('opencode/')
                                ? ''
                                : draft.fallback_model_id,
                        });
                      }}
                      className="ab-input"
                    >
                      <option value="claude_direct">Claude Code 직접 실행</option>
                      <option value="opencode">OpenCode 직통 실행</option>
                      <option value="t3_code">T3 Code 스레드 실행</option>
                      <option value="auto">자동 선택</option>
                    </select>
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-[#9a9aa3]">
                      프로바이더 경로
                    </label>
                    <input
                      readOnly
                      value={
                        draft.execution_mode === 'opencode'
                          ? 'OpenCode 직통 (Zen 무료 모델)'
                          : 'reportist-ai-gateway'
                      }
                      className="ab-input cursor-not-allowed opacity-80"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-[#9a9aa3]">추론 강도</label>
                    <select
                      value={draft.reasoning_effort}
                      onChange={(e) =>
                        setDraft({
                          ...draft,
                          reasoning_effort: e.target.value as ReasoningEffort,
                        })
                      }
                      className="ab-input"
                    >
                      <option value="low">low</option>
                      <option value="medium">medium</option>
                      <option value="high">high</option>
                      <option value="xhigh">xhigh</option>
                      <option value="max">max</option>
                    </select>
                  </div>

                  <div>
                    <label className="mb-1 block text-xs font-semibold text-[#9a9aa3]">주 모델</label>
                    <input
                      list="gateway-model-options"
                      value={draft.model_id}
                      onChange={(e) => setDraft({ ...draft, model_id: e.target.value })}
                      className="ab-input font-mono text-sm"
                    />
                    <datalist id="gateway-model-options">
                      {modelChoices.map((id) => (
                        <option key={id} value={id} />
                      ))}
                    </datalist>
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-[#9a9aa3]">
                      폴백 모델 (선택)
                    </label>
                    <input
                      list="gateway-model-options"
                      value={draft.fallback_model_id}
                      onChange={(e) => setDraft({ ...draft, fallback_model_id: e.target.value })}
                      placeholder={
                        draft.execution_mode === 'opencode'
                          ? '비워두면 나머지 무료 모델 자동 폴백'
                          : '비워두면 게이트웨이 기본 폴백'
                      }
                      className="ab-input font-mono text-sm"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="mb-1 block text-xs font-semibold text-[#9a9aa3]">
                        예산 상한
                      </label>
                      <input
                        readOnly
                        value="무제한 (무료 AI Gateway)"
                        className="ab-input cursor-not-allowed text-xs opacity-80"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-semibold text-[#9a9aa3]">최대 턴</label>
                      <input
                        type="number"
                        min="3"
                        max="200"
                        value={draft.max_turns}
                        onChange={(e) => setDraft({ ...draft, max_turns: Number(e.target.value) })}
                        className="ab-input"
                      />
                      {draft.execution_mode === 'opencode' ? (
                        <p className="mt-1 text-[11px] leading-snug text-[#6d6d76]">
                          OpenCode는 도구 호출 1건당 1스텝으로 계산돼 설정값의 5배(최대 250스텝)까지 허용해요.
                        </p>
                      ) : null}
                    </div>
                  </div>
                </div>
              </div>

              {/* 권한 및 워크트리 */}
              <div className="border-t border-[#26262b] pt-4">
                <h3 className="text-sm font-bold text-[#ececf1]">권한 및 격리 정책</h3>
                <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-[#9a9aa3]">권한 수준</label>
                    <select
                      value={draft.permission_mode}
                      onChange={(e) =>
                        setDraft({ ...draft, permission_mode: e.target.value as PermissionMode })
                      }
                      className="ab-input"
                    >
                      <option value="read_only">읽기 전용 (감사·리뷰)</option>
                      <option value="workspace_write">워크스페이스 쓰기 (기본)</option>
                      <option value="full_tools">전체 도구 허용</option>
                    </select>
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-[#9a9aa3]">워크트리 격리</label>
                    <select
                      value={draft.worktree_policy}
                      onChange={(e) =>
                        setDraft({ ...draft, worktree_policy: e.target.value as WorktreePolicy })
                      }
                      className="ab-input"
                    >
                      <option value="isolate_on_write">코드 수정 시 자동 워크트리</option>
                      <option value="always_worktree">항상 워크트리 생성</option>
                      <option value="inherit">현재 워크스페이스 공유</option>
                    </select>
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-[#9a9aa3]">라이프사이클</label>
                    <select
                      disabled={draft.role_type === 'pm'}
                      value={draft.lifecycle}
                      onChange={(e) =>
                        setDraft({ ...draft, lifecycle: e.target.value as AgentLifecycle })
                      }
                      className="ab-input disabled:opacity-50"
                    >
                      <option value="reusable">상시 재사용</option>
                      <option value="ephemeral">일회성 (완료 후 보관)</option>
                      {draft.role_type === 'pm' ? <option value="permanent">영구 (PM)</option> : null}
                    </select>
                  </div>
                </div>
              </div>

              {/* 시스템 프롬프트 */}
              <div className="border-t border-[#26262b] pt-4">
                <label className="mb-1.5 block text-sm font-bold text-[#ececf1]">시스템 프롬프트</label>
                <textarea
                  rows={5}
                  value={draft.system_prompt}
                  onChange={(e) => setDraft({ ...draft, system_prompt: e.target.value })}
                  placeholder="이 에이전트가 따라야 할 핵심 역할과 품질 기준을 작성하세요."
                  className="ab-input resize-y text-sm"
                />
              </div>

              {/* 스킬 장착 */}
              <div className="border-t border-[#26262b] pt-4">
                <h3 className="text-sm font-bold text-[#ececf1]">
                  장착 스킬 ({draft.skillIds.length}개 선택됨)
                </h3>
                <div className="mt-2.5 grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {skills
                    .filter((s) => s.trust_level !== 'blocked')
                    .map((skill) => {
                      const checked = draft.skillIds.includes(skill.id);
                      return (
                        <label
                          key={skill.id}
                          className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-[#26262b] p-3 transition hover:bg-[#1c1c20]"
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() =>
                              setDraft({ ...draft, skillIds: toggleId(draft.skillIds, skill.id) })
                            }
                            className="mt-0.5 h-4 w-4 accent-[#2f6fed]"
                          />
                          <div className="min-w-0">
                            <p className="text-sm font-semibold text-[#ececf1]">{skill.name}</p>
                            <p className="truncate text-xs text-[#6d6d76]">{skill.description}</p>
                          </div>
                        </label>
                      );
                    })}
                </div>
              </div>

              {/* MCP 장착 */}
              <div className="border-t border-[#26262b] pt-4">
                <h3 className="text-sm font-bold text-[#ececf1]">
                  연결 MCP 서버 ({draft.mcpIds.length}개 선택됨)
                </h3>
                <div className="mt-2.5 grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {mcps.map((mcp) => {
                    const checked = draft.mcpIds.includes(mcp.id);
                    return (
                      <label
                        key={mcp.id}
                        className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-[#26262b] p-3 transition hover:bg-[#1c1c20]"
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() =>
                            setDraft({ ...draft, mcpIds: toggleId(draft.mcpIds, mcp.id) })
                          }
                          className="mt-0.5 h-4 w-4 accent-[#2f6fed]"
                        />
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <p className="text-sm font-semibold text-[#ececf1]">{mcp.name}</p>
                            <span
                              className="text-[11px] font-semibold"
                              style={{
                                color:
                                  mcp.health_status === 'healthy'
                                    ? '#3ecf8e'
                                    : mcp.health_status === 'missing_env'
                                      ? '#f5c451'
                                      : '#6d6d76',
                              }}
                            >
                              {mcp.health_status}
                            </span>
                          </div>
                          <p className="truncate text-xs text-[#6d6d76]">{mcp.description}</p>
                        </div>
                      </label>
                    );
                  })}
                </div>
              </div>
            </div>

            <div className="mt-6 flex justify-end gap-2 border-t border-[#26262b] pt-4">
              <button
                type="button"
                onClick={() => setDraft(null)}
                className="ab-btn-secondary text-sm"
              >
                닫기
              </button>
              <button
                type="submit"
                disabled={saving || !draft.display_name.trim()}
                className="ab-btn-primary inline-flex items-center gap-2 text-sm"
              >
                {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                설정 저장하기
              </button>
            </div>
          </form>
        </Modal>
      ) : null}
    </div>
  );
}
