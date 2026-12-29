// CapabilitiesView.tsx - 스킬 카탈로그 · MCP 서버 · 2주 자가 업그레이드 & 1클릭 롤백 센터

import {
  CalendarClock,
  CheckCircle2,
  History,
  Layers,
  Loader2,
  Plug,
  Plus,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import type { McpServerRecord, SkillRecord, SystemSettings, UpgradeCheckRecord } from '../types';
import { Modal, ModalCloseButton } from './Modal';
import { EmptyState, formatDday, formatRelativeTime } from './StatusBadges';

interface CapabilitiesViewProps {
  settings: SystemSettings;
  skills: SkillRecord[];
  mcps: McpServerRecord[];
  upgradeChecks: UpgradeCheckRecord[];
  onToggleSkill: (skillId: string, enabled: boolean) => Promise<void>;
  onSyncCapabilities: () => Promise<void>;
  onRunUpgradeCheck: () => Promise<void>;
  onRollbackSnapshot: (snapshotId: string) => Promise<void>;
  onUpdateUpgradeSettings: (patch: {
    upgrade_interval_days?: number;
    auto_apply_upgrades?: boolean;
  }) => Promise<void>;
  onUpdateMaxConcurrency: (value: number) => Promise<void>;
  onAddMcp: (input: {
    slug: string;
    name: string;
    description: string;
    transport: 'stdio' | 'http' | 'sse';
    command_or_url: string;
    args_json: string[];
    required_env_keys: string[];
    scope_tags: string[];
  }) => Promise<void>;
}

const SOURCE_LABEL: Record<SkillRecord['source_type'], string> = {
  board_core: 'PM 코어',
  repo_local: '레포 스킬',
  global_claude: '글로벌 Claude',
  registry: '카탈로그',
  pm_authored: 'PM 작성',
};

export function CapabilitiesView({
  settings,
  skills,
  mcps,
  upgradeChecks,
  onToggleSkill,
  onSyncCapabilities,
  onRunUpgradeCheck,
  onRollbackSnapshot,
  onUpdateUpgradeSettings,
  onUpdateMaxConcurrency,
  onAddMcp,
}: CapabilitiesViewProps) {
  const [subTab, setSubTab] = useState<'skills' | 'mcps' | 'upgrades'>('skills');
  const [roleFilter, setRoleFilter] = useState('all');
  const [previewSkill, setPreviewSkill] = useState<SkillRecord | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [concurrencyDraft, setConcurrencyDraft] = useState(String(settings.max_concurrency));

  useEffect(() => {
    setConcurrencyDraft(String(settings.max_concurrency));
  }, [settings.max_concurrency]);

  const [mcpModalOpen, setMcpModalOpen] = useState(false);
  const [mcpSlug, setMcpSlug] = useState('');
  const [mcpName, setMcpName] = useState('');
  const [mcpDesc, setMcpDesc] = useState('');
  const [mcpTransport, setMcpTransport] = useState<'stdio' | 'http' | 'sse'>('stdio');
  const [mcpCmd, setMcpCmd] = useState('npx');
  const [mcpArgs, setMcpArgs] = useState('');
  const [mcpEnvKeys, setMcpEnvKeys] = useState('');

  const availableRoles = useMemo(() => {
    const set = new Set<string>();
    for (const s of skills) {
      for (const r of s.role_tags) set.add(r);
    }
    return ['all', ...[...set].sort()];
  }, [skills]);

  const filteredSkills = useMemo(() => {
    if (roleFilter === 'all') return skills;
    return skills.filter((s) => s.role_tags.includes(roleFilter));
  }, [skills, roleFilter]);

  const latestUpgrade = upgradeChecks[0] ?? null;

  const runAction = async (key: string, fn: () => Promise<void>) => {
    setBusyAction(key);
    try {
      await fn();
    } finally {
      setBusyAction(null);
    }
  };

  const handleSaveConcurrency = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = Number.parseInt(concurrencyDraft, 10);
    const next = Number.isNaN(parsed) ? settings.max_concurrency : Math.min(20, Math.max(1, parsed));
    if (next === settings.max_concurrency) {
      setConcurrencyDraft(String(settings.max_concurrency));
      return;
    }
    await runAction('concurrency', async () => {
      await onUpdateMaxConcurrency(next);
      setConcurrencyDraft(String(next));
    });
  };

  const handleAddMcp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!mcpSlug.trim() || !mcpCmd.trim()) return;
    await runAction('add-mcp', async () => {
      await onAddMcp({
        slug: mcpSlug.trim().toLowerCase(),
        name: mcpName.trim() || mcpSlug.trim(),
        description: mcpDesc.trim(),
        transport: mcpTransport,
        command_or_url: mcpCmd.trim(),
        args_json: mcpArgs
          .split(' ')
          .map((a) => a.trim())
          .filter(Boolean),
        required_env_keys: mcpEnvKeys
          .split(',')
          .map((k) => k.trim())
          .filter(Boolean),
        scope_tags: ['pm'],
      });
      setMcpSlug('');
      setMcpName('');
      setMcpDesc('');
      setMcpArgs('');
      setMcpEnvKeys('');
      setMcpModalOpen(false);
    });
  };

  return (
    <div className="space-y-4 sm:space-y-6">
      <div className="flex items-center justify-between gap-2 sm:flex-wrap sm:gap-3">
        <div className="min-w-0">
          <h1 className="text-xl font-bold text-[#ececf1] sm:text-2xl">스킬 · MCP · 업그레이드 센터</h1>
          <p className="mt-1 hidden text-sm text-[#9a9aa3] sm:block">
            로컬 스킬과 MCP를 관리하고, 2주마다 PM이 스스로 점검·업그레이드한 이력을 확인해요.
          </p>
        </div>

        <button
          type="button"
          disabled={busyAction === 'sync'}
          onClick={() => void runAction('sync', onSyncCapabilities)}
          className="ab-btn-secondary inline-flex shrink-0 items-center gap-1.5 text-sm sm:gap-2"
        >
          {busyAction === 'sync' ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <RefreshCw className="h-4 w-4" />
          )}
          <span className="hidden sm:inline">로컬 역량 다시 스캔하기</span>
          <span className="sm:hidden">다시 스캔</span>
        </button>
      </div>

      {/* 세그먼트 탭: 모바일에서는 가로 스와이프 */}
      <div className="ab-hscroll inline-flex max-w-full rounded-xl border border-[#26262b] bg-[#101012] p-1">
        {(
          [
            { id: 'skills', label: `스킬 카탈로그 (${skills.length})` },
            { id: 'mcps', label: `MCP 서버 (${mcps.length})` },
            { id: 'upgrades', label: `2주 업그레이드 (${formatDday(latestUpgrade?.next_check_at)})` },
          ] as const
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setSubTab(tab.id)}
            aria-pressed={subTab === tab.id}
            className="shrink-0 whitespace-nowrap rounded-lg px-3 py-1.5 text-xs font-semibold transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2f6fed] sm:px-4 sm:py-2 sm:text-sm"
            style={{
              backgroundColor: subTab === tab.id ? '#2f6fed' : 'transparent',
              color: subTab === tab.id ? '#ffffff' : '#9a9aa3',
            }}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* 러너 동시 실행 한도 설정 */}
      <div className="ab-card flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between sm:p-5">
        <div className="min-w-0">
          <h2 className="text-base font-bold text-[#ececf1]">러너 동시 실행 한도</h2>
          <p className="mt-1 text-sm text-[#9a9aa3]">
            한 번에 동시에 실행할 작업 수예요. 1~20개까지 설정할 수 있고, 실제 상한은 로컬
            러너의 MAX_CONCURRENCY와 이 값 중 더 작은 쪽을 따라요.
          </p>
        </div>
        <form
          onSubmit={(e) => void handleSaveConcurrency(e)}
          className="flex shrink-0 items-center gap-2"
        >
          <label className="sr-only" htmlFor="max-concurrency">
            러너 동시 실행 한도 (1~20)
          </label>
          <input
            id="max-concurrency"
            type="number"
            min={1}
            max={20}
            inputMode="numeric"
            value={concurrencyDraft}
            onChange={(e) => setConcurrencyDraft(e.target.value)}
            className="ab-input !w-24 !py-1.5 text-sm font-bold"
          />
          <span className="text-sm text-[#9a9aa3]">개</span>
          <button
            type="submit"
            disabled={busyAction === 'concurrency' || concurrencyDraft === String(settings.max_concurrency)}
            className="ab-btn-secondary inline-flex items-center gap-1.5 text-sm"
          >
            {busyAction === 'concurrency' ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
            저장
          </button>
        </form>
      </div>

      {/* 탭 1: 스킬 카탈로그 */}
      {subTab === 'skills' ? (
        <div className="space-y-4">
          <div className="ab-hscroll -mx-3 flex gap-1.5 px-3 pb-1 sm:mx-0 sm:flex-wrap sm:overflow-x-visible sm:px-0 sm:pb-0">
            {availableRoles.slice(0, 10).map((role) => (
              <button
                key={role}
                type="button"
                onClick={() => setRoleFilter(role)}
                aria-pressed={roleFilter === role}
                className="shrink-0 whitespace-nowrap rounded-full px-3 py-1.5 text-xs font-semibold transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2f6fed]"
                style={{
                  backgroundColor: roleFilter === role ? '#232329' : '#151518',
                  color: roleFilter === role ? '#ececf1' : '#9a9aa3',
                  border: '1px solid #26262b',
                }}
              >
                {role === 'all' ? '전체 역할' : role}
              </button>
            ))}
          </div>

          {filteredSkills.length === 0 ? (
            <EmptyState
              icon={Layers}
              title="표시할 스킬이 없어요"
              description="로컬 러너가 기동되면 .agents/skills와 agent-board/skills를 자동으로 불러와요."
            />
          ) : (
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              {filteredSkills.map((skill) => (
                <div key={skill.id} className="ab-card flex flex-col justify-between p-4 sm:p-5">
                  <div>
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="rounded-md bg-[#1c1c20] px-2 py-0.5 text-[11px] font-semibold text-[#9a9aa3]">
                            {SOURCE_LABEL[skill.source_type]}
                          </span>
                          {skill.trust_level === 'blocked' ? (
                            <span className="inline-flex items-center gap-1 rounded-md bg-[rgba(242,85,90,0.1)] px-2 py-0.5 text-[11px] font-semibold text-[#ff8f94]">
                              <ShieldAlert className="h-3 w-3" />
                              보안 차단
                            </span>
                          ) : (
                            <span className="rounded-md bg-[rgba(47,191,113,0.1)] px-2 py-0.5 text-[11px] font-semibold text-[#3ecf8e]">
                              {skill.trust_level === 'verified' ? '검증됨' : skill.trust_level}
                            </span>
                          )}
                        </div>
                        <h3 className="mt-2 text-base font-bold text-[#ececf1]">{skill.name}</h3>
                      </div>

                      <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs font-medium text-[#9a9aa3]">
                        <input
                          type="checkbox"
                          disabled={skill.trust_level === 'blocked'}
                          checked={skill.enabled}
                          onChange={(e) => void onToggleSkill(skill.id, e.target.checked)}
                          className="h-4 w-4 accent-[#2f6fed]"
                        />
                        사용
                      </label>
                    </div>

                    <p className="mt-2 text-sm text-[#9a9aa3]">{skill.description}</p>

                    <div className="mt-3 flex flex-wrap gap-1.5">
                      {skill.role_tags.map((r) => (
                        <span
                          key={r}
                          className="rounded-full bg-[rgba(47,111,237,0.13)] px-2.5 py-0.5 text-[11px] font-semibold text-[#6ea8ff]"
                        >
                          {r}
                        </span>
                      ))}
                      {skill.language_tags.map((l) => (
                        <span
                          key={l}
                          className="rounded-full bg-[#1c1c20] px-2.5 py-0.5 text-[11px] font-medium text-[#9a9aa3]"
                        >
                          {l}
                        </span>
                      ))}
                    </div>
                  </div>

                  <div className="mt-4 flex items-center justify-between border-t border-[#26262b] pt-3 text-xs text-[#6d6d76]">
                    <span>v{skill.version}</span>
                    <button
                      type="button"
                      onClick={() => setPreviewSkill(skill)}
                      className="rounded font-semibold text-[#6ea8ff] hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2f6fed]"
                    >
                      SKILL.md 미리보기
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      ) : null}

      {/* 탭 2: MCP 서버 */}
      {subTab === 'mcps' ? (
        <div className="space-y-4">
          <div className="flex justify-end">
            <button
              type="button"
              onClick={() => setMcpModalOpen(true)}
              className="ab-btn-primary inline-flex items-center gap-2 text-sm"
            >
              <Plus className="h-4 w-4" />
              MCP 서버 추가하기
            </button>
          </div>

          <div className="ab-card divide-y divide-[#26262b]">
            {mcps.map((mcp) => (
              <div key={mcp.id} className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between sm:p-5">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <Plug className="h-4 w-4 text-[#6ea8ff]" />
                    <span className="text-base font-bold text-[#ececf1]">{mcp.name}</span>
                    <span className="font-mono text-xs text-[#6d6d76]">{mcp.slug}</span>
                    <span className="rounded-md bg-[#1c1c20] px-2 py-0.5 text-[11px] font-semibold text-[#9a9aa3]">
                      {mcp.transport}
                    </span>
                  </div>
                  <p className="text-sm text-[#9a9aa3]">{mcp.description}</p>
                  <p className="font-mono text-xs text-[#6d6d76]">
                    {mcp.command_or_url} {mcp.args_json.join(' ')}
                  </p>
                  {mcp.required_env_keys.length > 0 ? (
                    <div className="flex flex-wrap items-center gap-1.5 pt-1 text-xs">
                      <span className="text-[#6d6d76]">필요 로컬 env 키:</span>
                      {mcp.required_env_keys.map((key) => (
                        <span
                          key={key}
                          className="rounded-md bg-[#151518] px-2 py-0.5 font-mono text-[11px] text-[#9a9aa3]"
                        >
                          {key}
                        </span>
                      ))}
                    </div>
                  ) : null}
                </div>

                <div className="text-left sm:text-right">
                  <span
                    className="inline-flex rounded-full px-3 py-1 text-xs font-semibold"
                    style={{
                      backgroundColor:
                        mcp.health_status === 'healthy'
                          ? 'rgba(47,191,113,0.1)'
                          : mcp.health_status === 'missing_env'
                            ? 'rgba(245,196,81,0.1)'
                            : '#1c1c20',
                      color:
                        mcp.health_status === 'healthy'
                          ? '#3ecf8e'
                          : mcp.health_status === 'missing_env'
                            ? '#f5c451'
                            : '#9a9aa3',
                    }}
                  >
                    {mcp.health_status === 'healthy'
                      ? '정상 연결'
                      : mcp.health_status === 'missing_env'
                        ? '로컬 env 키 필요'
                        : mcp.health_status}
                  </span>
                  {mcp.health_detail ? (
                    <p className="mt-1 max-w-xs text-xs text-[#6d6d76]">{mcp.health_detail}</p>
                  ) : null}
                </div>
              </div>
            ))}
          </div>
        </div>
      ) : null}

      {/* 탭 3: 2주 업그레이드 센터 */}
      {subTab === 'upgrades' ? (
        <div className="space-y-5">
          <div className="ab-card p-4 sm:p-6">
            <div className="flex flex-wrap items-center justify-between gap-3 sm:gap-4">
              <div>
                <div className="flex items-center gap-2">
                  <CalendarClock className="h-5 w-5 text-[#6ea8ff]" />
                  <h2 className="text-lg font-bold text-[#ececf1]">2주 주기 자가 업그레이드</h2>
                </div>
                <p className="mt-1 text-sm text-[#9a9aa3]">
                  새 업데이트나 반복 실패 패턴이 없으면 건드리지 않고 넘어가며, 변경이 생기면 자동 백업 후 반영해요.
                </p>
              </div>
              <button
                type="button"
                disabled={busyAction === 'upgrade'}
                onClick={() => void runAction('upgrade', onRunUpgradeCheck)}
                className="ab-btn-primary inline-flex items-center gap-2 text-sm"
              >
                {busyAction === 'upgrade' ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <RefreshCw className="h-4 w-4" />
                )}
                지금 바로 점검하기
              </button>
            </div>

            <div className="mt-5 grid grid-cols-1 gap-4 border-t border-[#26262b] pt-5 sm:grid-cols-3">
              <div>
                <p className="text-xs text-[#6d6d76]">다음 자동 점검</p>
                <p className="mt-1 text-lg font-bold text-[#6ea8ff]">
                  {formatDday(latestUpgrade?.next_check_at)}
                </p>
              </div>
              <div>
                <label className="block text-xs text-[#6d6d76]" htmlFor="upgrade-days">
                  점검 주기 (일)
                </label>
                <input
                  id="upgrade-days"
                  type="number"
                  min={1}
                  max={90}
                  value={settings.upgrade_interval_days}
                  onChange={(e) =>
                    void onUpdateUpgradeSettings({
                      upgrade_interval_days: Math.max(1, Number(e.target.value) || 14),
                    })
                  }
                  className="ab-input mt-1 !w-28 !py-1.5 text-sm font-bold"
                />
              </div>
              <div className="flex items-center">
                <label className="flex cursor-pointer items-center gap-2.5 text-sm font-semibold text-[#ececf1]">
                  <input
                    type="checkbox"
                    checked={settings.auto_apply_upgrades}
                    onChange={(e) =>
                      void onUpdateUpgradeSettings({ auto_apply_upgrades: e.target.checked })
                    }
                    className="h-4 w-4 accent-[#2f6fed]"
                  />
                  변경 발견 시 스냅샷 백업 후 자동 적용
                </label>
              </div>
            </div>
          </div>

          <section className="ab-card p-4 sm:p-6">
            <h3 className="inline-flex items-center gap-2 text-base font-bold text-[#ececf1]">
              <History className="h-4 w-4 text-[#9a9aa3]" />
              점검 및 업그레이드 이력
            </h3>

            {upgradeChecks.length === 0 ? (
              <p className="mt-4 text-sm text-[#6d6d76]">아직 점검 이력이 없어요.</p>
            ) : (
              <div className="mt-4 divide-y divide-[#26262b]">
                {upgradeChecks.map((check) => (
                  <div key={check.id} className="flex flex-col gap-3 py-4 sm:flex-row sm:items-start sm:justify-between">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <CheckCircle2
                          className="h-4 w-4"
                          style={{
                            color:
                              check.status === 'applied'
                                ? '#6ea8ff'
                                : check.status === 'failed'
                                  ? '#ff8f94'
                                  : '#3ecf8e',
                          }}
                        />
                        <span className="text-sm font-bold text-[#ececf1]">
                          {check.status === 'no_changes'
                            ? '변경 없음 (유지)'
                            : check.status === 'applied'
                              ? '자동 업그레이드 반영 완료'
                              : check.status === 'rolled_back'
                                ? '이전 스냅샷으로 롤백됨'
                                : '점검 실패'}
                        </span>
                        <span className="text-xs text-[#6d6d76]">
                          · {formatRelativeTime(check.checked_at)} ({check.trigger_type})
                        </span>
                      </div>
                      <p className="text-sm text-[#9a9aa3]">{check.summary}</p>
                      {check.applied_changes_json.length > 0 ? (
                        <ul className="mt-1.5 list-disc space-y-0.5 pl-5 text-xs text-[#9a9aa3]">
                          {check.applied_changes_json.map((line, i) => (
                            <li key={i}>{line}</li>
                          ))}
                        </ul>
                      ) : null}
                    </div>

                    {check.snapshot_id && check.status === 'applied' ? (
                      <button
                        type="button"
                        disabled={busyAction === `rb-${check.snapshot_id}`}
                        onClick={() =>
                          void runAction(`rb-${check.snapshot_id}`, () =>
                            onRollbackSnapshot(check.snapshot_id as string)
                          )
                        }
                        className="ab-btn-secondary inline-flex shrink-0 items-center gap-1.5 text-xs"
                      >
                        {busyAction === `rb-${check.snapshot_id}` ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <RotateCcw className="h-3.5 w-3.5" />
                        )}
                        이 스냅샷으로 롤백하기
                      </button>
                    ) : null}
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      ) : null}

      {/* SKILL.md 미리보기 모달 */}
      {previewSkill ? (
        <Modal open onClose={() => setPreviewSkill(null)} className="w-full max-w-2xl">
          <div className="ab-card max-h-[85vh] w-full max-w-2xl overflow-y-auto p-4 sm:p-6">
            <div className="flex items-center justify-between gap-3">
              <h3 className="text-lg font-bold text-[#ececf1]">{previewSkill.name}</h3>
              <ModalCloseButton onClick={() => setPreviewSkill(null)} />
            </div>
            {previewSkill.local_path ? (
              <p className="mt-1 font-mono text-xs text-[#6d6d76]">{previewSkill.local_path}</p>
            ) : null}
            <pre className="mt-4 overflow-x-auto rounded-xl bg-[#151518] p-4 text-xs leading-relaxed text-[#c9c9d1] whitespace-pre-wrap">
              {previewSkill.content_preview}
            </pre>
          </div>
        </Modal>
      ) : null}

      {/* MCP 추가 모달 */}
      {mcpModalOpen ? (
        <Modal open onClose={() => setMcpModalOpen(false)} className="w-full max-w-lg">
          <form
            onSubmit={handleAddMcp}
            className="ab-card max-h-[88vh] w-full max-w-lg space-y-4 overflow-y-auto p-4 sm:p-6"
          >
            <div className="flex items-center justify-between gap-3">
              <h3 className="text-lg font-bold text-[#ececf1]">새 MCP 서버 등록</h3>
              <ModalCloseButton onClick={() => setMcpModalOpen(false)} />
            </div>
            <p className="text-xs text-[#9a9aa3]">
              실제 시크릿 값은 DB에 넣지 않고, 로컬 PC의 `.env` 키 이름만 등록해요.
            </p>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="mb-1 block text-xs font-semibold text-[#9a9aa3]">슬러그</label>
                <input
                  required
                  value={mcpSlug}
                  onChange={(e) => setMcpSlug(e.target.value)}
                  placeholder="playwright"
                  className="ab-input font-mono text-sm"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-[#9a9aa3]">표시 이름</label>
                <input
                  required
                  value={mcpName}
                  onChange={(e) => setMcpName(e.target.value)}
                  placeholder="Playwright MCP"
                  className="ab-input"
                />
              </div>
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-[#9a9aa3]">설명</label>
              <input
                value={mcpDesc}
                onChange={(e) => setMcpDesc(e.target.value)}
                placeholder="브라우저 자동화 및 UI 검증용 MCP"
                className="ab-input"
              />
            </div>
            <div className="grid grid-cols-3 gap-3">
              <div>
                <label className="mb-1 block text-xs font-semibold text-[#9a9aa3]">전송 방식</label>
                <select
                  value={mcpTransport}
                  onChange={(e) => setMcpTransport(e.target.value as 'stdio' | 'http' | 'sse')}
                  className="ab-input"
                >
                  <option value="stdio">stdio</option>
                  <option value="http">http</option>
                  <option value="sse">sse</option>
                </select>
              </div>
              <div className="col-span-2">
                <label className="mb-1 block text-xs font-semibold text-[#9a9aa3]">
                  명령어 또는 URL
                </label>
                <input
                  required
                  value={mcpCmd}
                  onChange={(e) => setMcpCmd(e.target.value)}
                  placeholder="npx"
                  className="ab-input font-mono text-sm"
                />
              </div>
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-[#9a9aa3]">
                인자 (공백으로 구분)
              </label>
              <input
                value={mcpArgs}
                onChange={(e) => setMcpArgs(e.target.value)}
                placeholder="-y @playwright/mcp@latest"
                className="ab-input font-mono text-sm"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-[#9a9aa3]">
                필요한 로컬 환경변수 키 이름 (쉼표 구분, 값 입력 금지)
              </label>
              <input
                value={mcpEnvKeys}
                onChange={(e) => setMcpEnvKeys(e.target.value)}
                placeholder="GITHUB_PERSONAL_ACCESS_TOKEN"
                className="ab-input font-mono text-sm"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setMcpModalOpen(false)}
                className="ab-btn-secondary text-sm"
              >
                닫기
              </button>
              <button type="submit" className="ab-btn-primary text-sm">
                MCP 등록하기
              </button>
            </div>
          </form>
        </Modal>
      ) : null}
    </div>
  );
}
