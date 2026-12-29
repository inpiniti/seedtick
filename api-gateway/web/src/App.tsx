import { useCallback, useEffect, useMemo, useState } from 'react';
import { Check, ChevronDown, Copy, Search } from 'lucide-react';
import { fetchCatalog, fetchHealth } from './api';
import { AuthControl } from './components/AuthControl';
import FlowDiagram from './components/FlowDiagram';
import TestForm from './components/TestForm';
import type { HealthBody, JobCatalogEntry, JsonSchemaView, SchemaProp } from './types';
import { useAuthSession } from './useAuthSession';

const GROUP_ORDER = ['stock', 'macro', 'video', 'llm', 'youtube', 'supabase'] as const;
const GROUP_LABELS: Record<string, string> = {
  stock: '주식 리서치',
  macro: '거시경제',
  video: '영상',
  llm: 'LLM',
  youtube: 'YouTube',
  supabase: 'Supabase',
};

// OpenBB 프로바이더 잡(cboe/deribit/sec 등)은 별도 그룹으로 늘리지 않고 주식/거시경제에 합친다.
const GROUP_ALIASES: Record<string, string> = {
  cboe: 'stock',
  deribit: 'stock',
  famafrench: 'stock',
  sec: 'stock',
  congress: 'macro',
  treasury: 'macro',
  usda: 'macro',
  fdc: 'macro',
};

function groupOf(jobId: string): string {
  const prefix = jobId.split('.')[0] ?? jobId;
  return GROUP_ALIASES[prefix] ?? prefix;
}

function typeLabel(prop: SchemaProp): string {
  if (prop.enum && prop.enum.length > 0)
    return `${prop.type ?? 'string'} (${prop.enum.join(' | ')})`;
  return prop.type ?? 'any';
}

function exampleValue(prop: SchemaProp | undefined, key: string): unknown {
  if (prop?.enum && prop.enum.length > 0) return prop.enum[0];
  switch (prop?.type) {
    case 'integer':
    case 'number':
      return 0;
    case 'boolean':
      return false;
    case 'array':
      return [];
    case 'object':
      return {};
    default:
      return `<${key}>`;
  }
}

function buildCurl(entry: JobCatalogEntry): string {
  const props = entry.inputSchema.properties ?? {};
  const required = entry.inputSchema.required ?? [];
  const input: Record<string, unknown> = {};
  for (const key of required) input[key] = exampleValue(props[key], key);
  const body = JSON.stringify({ input }, null, 2);
  return [
    `curl -X POST ${window.location.origin}/jobs/${entry.id}/execute \\`,
    `  -H "Authorization: Bearer <API_GATEWAY_SECRET>" \\`,
    `  -H "Content-Type: application/json" \\`,
    `  -d '${body}'`,
  ].join('\n');
}

function MethodBadge() {
  return (
    <span className="shrink-0 rounded-full border border-[rgba(245,196,81,0.45)] bg-[rgba(245,196,81,0.1)] px-[7px] py-px text-[11px] font-bold leading-[18px] text-[#f5c451]">
      POST
    </span>
  );
}

function SchemaTable({ title, schema }: { title: string; schema: JsonSchemaView }) {
  const props = schema.properties ?? {};
  const required = new Set(schema.required ?? []);
  const entries = Object.entries(props);
  return (
    <section className="overflow-hidden rounded-[10px] border border-[#26262b] bg-[#101012]">
      <h3 className="border-b border-[#26262b] px-4 py-3 text-sm font-bold text-[#ececf1]">{title}</h3>
      {entries.length === 0 ? (
        <p className="px-4 py-3 text-sm text-[#6d6d76]">필드 정보가 없어요</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-[#26262b] text-[#9a9aa3]">
                <th className="px-4 py-2.5 text-[12.5px] font-semibold">필드</th>
                <th className="px-4 py-2.5 text-[12.5px] font-semibold">타입</th>
                <th className="px-4 py-2.5 text-[12.5px] font-semibold">필수</th>
                <th className="px-4 py-2.5 text-[12.5px] font-semibold">설명</th>
              </tr>
            </thead>
            <tbody>
              {entries.map(([name, prop]) => (
                <tr key={name} className="border-b border-[#1c1c20] align-top transition hover:bg-[#1c1c20]">
                  <td className="px-4 py-2.5 font-mono text-[12.5px] font-semibold text-[#ececf1]">{name}</td>
                  <td className="px-4 py-2.5 font-mono text-[12.5px] text-[#9a9aa3]">{typeLabel(prop)}</td>
                  <td className="px-4 py-2.5">
                    {required.has(name) ? (
                      <span className="rounded-full border border-[rgba(110,168,255,0.45)] bg-[rgba(47,111,237,0.13)] px-2 py-px text-[11px] font-bold text-[#6ea8ff]">
                        필수
                      </span>
                    ) : (
                      <span className="text-[#6d6d76]">-</span>
                    )}
                  </td>
                  <td className="px-4 py-2.5 text-[#c9c9d1]">{prop.description ?? '-'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <details className="px-4 py-3">
        <summary className="cursor-pointer text-[13px] font-semibold text-[#6ea8ff]">
          원본 스키마 JSON 보기
        </summary>
        <pre className="mt-2 overflow-x-auto rounded-lg border border-[#26262b] bg-[#0d0d0f] p-3 font-mono text-xs leading-relaxed text-[#9a9aa3]">
          {JSON.stringify(schema, null, 2)}
        </pre>
      </details>
    </section>
  );
}

function CurlExample({ entry }: { entry: JobCatalogEntry }) {
  const [copied, setCopied] = useState(false);
  const curl = buildCurl(entry);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(curl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      setCopied(false);
    }
  };
  return (
    <section className="rounded-[10px] border border-[#26262b] bg-[#101012] px-4 py-3.5">
      <div className="flex items-center justify-between gap-3">
        <h3 className="text-sm font-bold text-[#ececf1]">호출 예시</h3>
        <button
          type="button"
          onClick={copy}
          className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#32323a] bg-[#26262c] px-3.5 text-[13.5px] font-semibold text-[#ececf1] transition hover:bg-[#303038] active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-[#2f6fed]"
        >
          {copied ? <Check className="size-4 text-[#3ecf8e]" /> : <Copy className="size-4" />}
          {copied ? '복사했어요' : '복사하기'}
        </button>
      </div>
      <pre className="mt-3 overflow-x-auto rounded-lg border border-[#26262b] bg-[#0d0d0f] p-3.5 font-mono text-xs leading-relaxed text-[#ececf1]">
        {curl}
      </pre>
      <p className="mt-3 text-[13px] text-[#6d6d76]">위 테스트 실행으로 바로 확인하거나 curl로 호출할 수 있어요.</p>
    </section>
  );
}

function SidebarSkeleton() {
  return (
    <div className="space-y-2 p-3" aria-hidden>
      {Array.from({ length: 7 }).map((_, i) => (
        <div key={i} className="h-[52px] animate-pulse rounded-[8px] bg-[#1c1c20]" />
      ))}
    </div>
  );
}

type HealthStatus = 'loading' | 'ok' | 'error';

export default function App() {
  const [catalog, setCatalog] = useState<JobCatalogEntry[]>([]);
  const [, setHealth] = useState<HealthBody | null>(null);
  const [healthStatus, setHealthStatus] = useState<HealthStatus>('loading');
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [selectedId, setSelectedId] = useState<string>(() => {
    const hash = window.location.hash.replace(/^#/, '');
    return hash ? decodeURIComponent(hash) : '';
  });
  const [token, setToken] = useState(() => localStorage.getItem('api-gateway-secret') ?? '');
  const [secretInput, setSecretInput] = useState(token);
  const [secretSaved, setSecretSaved] = useState(false);
  const auth = useAuthSession();
  // Auth 로그인 토큰이 있으면 우선 사용하고, 없으면 기존 실행 시크릿으로 폴백한다.
  const effectiveToken = auth.session?.token ?? token;
  const saveSecret = () => {
    const value = secretInput.trim();
    setToken(value);
    if (value) localStorage.setItem('api-gateway-secret', value);
    else localStorage.removeItem('api-gateway-secret');
    setSecretSaved(true);
    window.setTimeout(() => setSecretSaved(false), 1600);
  };

  // 게이트웨이 관리 화면처럼 한 섹션만 펼치는 아코디언 (IDE 탐색기 방식)
  const [openGroup, setOpenGroup] = useState<string | null>(() => {
    const hash = window.location.hash.replace(/^#/, '');
    return hash ? groupOf(decodeURIComponent(hash)) : 'video';
  });
  const [searchCollapsed, setSearchCollapsed] = useState<ReadonlySet<string>>(new Set());

  const load = useCallback(async (signal?: AbortSignal) => {
    setLoading(true);
    setLoadError(null);
    setHealthStatus('loading');
    try {
      const [jobs] = await Promise.all([
        fetchCatalog(signal),
        fetchHealth(signal)
          .then((body) => {
            setHealth(body);
            if (!signal?.aborted) setHealthStatus('ok');
          })
          .catch(() => {
            if (!signal?.aborted) setHealthStatus('error');
          }),
      ]);
      setCatalog(jobs);
      setSelectedId((current) => {
        if (current && jobs.some((j) => j.id === current)) return current;
        const preferred = jobs.find((j) => j.id === 'video.analyzeHighlights') ?? jobs[0];
        return preferred?.id ?? '';
      });
      setOpenGroup((current) => {
        if (current && jobs.some((j) => groupOf(j.id) === current)) return current;
        const preferred = jobs.find((j) => j.id === 'video.analyzeHighlights') ?? jobs[0];
        return preferred ? groupOf(preferred.id) : current;
      });
    } catch (err) {
      if (!signal?.aborted) {
        setLoadError(err instanceof Error ? err.message : '목록을 불러오지 못했어요');
      }
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);

  const selectJob = (id: string) => {
    setSelectedId(id);
    window.history.replaceState(null, '', `#${encodeURIComponent(id)}`);
  };

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return catalog;
    return catalog.filter((job) =>
      [job.id, job.name, job.description].some((field) => field.toLowerCase().includes(q))
    );
  }, [catalog, query]);

  const groups = useMemo(() => {
    const byGroup = new Map<string, JobCatalogEntry[]>();
    for (const job of filtered) {
      const key = groupOf(job.id);
      const list = byGroup.get(key) ?? [];
      list.push(job);
      byGroup.set(key, list);
    }
    const orderedKeys = [
      ...GROUP_ORDER.filter((key) => byGroup.has(key)),
      ...[...byGroup.keys()]
        .filter((key) => !(GROUP_ORDER as readonly string[]).includes(key))
        .sort(),
    ];
    return orderedKeys.map((key) => ({
      key,
      label: GROUP_LABELS[key] ?? key,
      jobs: byGroup.get(key) ?? [],
    }));
  }, [filtered]);

  const queryActive = query.trim().length > 0;

  useEffect(() => {
    if (!query.trim()) setSearchCollapsed(new Set());
  }, [query]);

  const isGroupOpen = (key: string): boolean =>
    queryActive ? !searchCollapsed.has(key) : openGroup === key;

  const toggleGroup = (key: string) => {
    if (queryActive) {
      setSearchCollapsed((prev) => {
        const next = new Set(prev);
        if (next.has(key)) next.delete(key);
        else next.add(key);
        return next;
      });
    } else {
      setOpenGroup((prev) => (prev === key ? null : key));
    }
  };

  const selected = catalog.find((job) => job.id === selectedId) ?? catalog[0];

  return (
    <div className="flex h-screen flex-col bg-[#0a0a0b] text-[#ececf1]">
      <header className="flex h-[52px] shrink-0 items-center gap-3.5 border-b border-[#26262b] bg-[#101012] px-4">
        <h1 className="whitespace-nowrap text-sm font-semibold tracking-[-0.01em]">Reportist API Gateway</h1>
        <span className="rounded-full bg-[#232329] px-2.5 py-1 text-xs font-semibold text-[#ececf1]">
          API {catalog.length}개
        </span>
        <div className="flex-1" />
        <span className="inline-flex items-center gap-2 text-xs font-medium text-[#9a9aa3]">
          <span
            className={`size-[7px] rounded-full ${
              healthStatus === 'ok' ? 'bg-[#3ecf8e]' : healthStatus === 'error' ? 'bg-[#f2555a]' : 'bg-[#4a4a52]'
            }`}
          />
          {healthStatus === 'ok'
            ? '서버 연결됨'
            : healthStatus === 'error'
              ? '연결이 어려워요'
              : '연결 상태 확인 중'}
        </span>
        <AuthControl auth={auth} />

        <div className="hidden items-center gap-2 sm:flex">
          <input
            type="password"
            value={secretInput}
            onChange={(event) => setSecretInput(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') saveSecret();
            }}
            placeholder="API_GATEWAY_SECRET"
            aria-label="실행 시크릿"
            className="h-9 w-[150px] rounded-lg border border-[#32323a] bg-[#17171a] px-3 text-[13.5px] text-[#ececf1] outline-none placeholder:text-[#6d6d76] focus:border-[#2f6fed] lg:w-[230px]"
          />
          <button
            type="button"
            onClick={saveSecret}
            className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg border border-[#32323a] bg-[#26262c] px-3.5 text-[13.5px] font-semibold text-[#ececf1] transition hover:bg-[#303038] active:scale-[0.98]"
          >
            {secretSaved && <Check className="size-4 text-[#3ecf8e]" />}
            {secretSaved ? '저장했어요' : '저장하기'}
          </button>
        </div>
      </header>

      <div className="flex min-h-0 flex-1 flex-col md:flex-row">
        <aside className="flex w-full shrink-0 flex-col border-b border-[#26262b] bg-[#101012] md:min-h-0 md:w-[304px] md:border-b-0 md:border-r">
          <div className="border-b border-[#26262b] p-3">
            <label className="relative block">
              <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-[#6d6d76]" />
              <input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="API 검색"
                className="h-9 w-full rounded-lg border border-[#32323a] bg-[#17171a] pl-9 pr-3 text-[13.5px] text-[#ececf1] outline-none placeholder:text-[#6d6d76] focus:border-[#2f6fed]"
              />
            </label>
          </div>

          <nav
            className="flex max-h-72 min-h-0 flex-1 flex-col overflow-y-auto md:max-h-none md:overflow-hidden"
            aria-label="API 목록"
          >
            {loading ? (
              <SidebarSkeleton />
            ) : loadError ? (
              <div className="p-5 text-center">
                <p className="text-sm font-semibold text-[#ececf1]">목록을 불러오지 못했어요</p>
                <p className="mt-1 text-[13px] text-[#9a9aa3]">잠시 뒤에 다시 불러와 주세요.</p>
                <button
                  type="button"
                  onClick={() => void load()}
                  className="mt-3 h-9 rounded-lg bg-[#2f6fed] px-3.5 text-[13.5px] font-semibold text-white transition hover:bg-[#3d7dff] active:scale-[0.98]"
                >
                  다시 불러오기
                </button>
              </div>
            ) : filtered.length === 0 ? (
              <div className="p-5 text-center">
                <p className="text-sm font-semibold text-[#ececf1]">검색 결과가 없어요</p>
                <p className="mt-1 text-[13px] text-[#9a9aa3]">다른 검색어를 입력해 보세요.</p>
              </div>
            ) : (
              groups.map((group) => {
                const open = isGroupOpen(group.key);
                return (
                  <div
                    key={group.key}
                    className={`flex min-h-0 shrink-0 flex-col border-b border-[#26262b] ${
                      open ? 'max-md:flex-none md:flex-1' : ''
                    }`}
                  >
                    <div className="flex shrink-0 items-center gap-1.5 py-1 pl-3.5 pr-2 transition hover:bg-[#1c1c20]">
                      <button
                        type="button"
                        onClick={() => toggleGroup(group.key)}
                        aria-expanded={open}
                        aria-label={`${group.label} ${open ? '접기' : '펼치기'}`}
                        className="flex min-w-0 flex-1 items-center gap-2 py-1 text-left focus-visible:outline-2 focus-visible:outline-[#2f6fed]"
                      >
                        <span className="truncate text-xs font-bold uppercase tracking-[0.07em] text-[#9a9aa3]">
                          {group.label}
                        </span>
                        <span className="shrink-0 rounded-full bg-[#232329] px-2 py-px text-[11px] font-semibold text-[#ececf1]">
                          {group.jobs.length}개
                        </span>
                        <ChevronDown
                          className={`ml-auto size-[18px] shrink-0 text-[#6d6d76] transition-transform duration-[180ms] ${
                            open ? 'rotate-180' : ''
                          }`}
                        />
                      </button>
                    </div>
                    {open && (
                      <div className="min-h-0 flex-1 overflow-y-auto px-2.5 pb-2 max-md:flex-none max-md:overflow-visible">
                        {group.jobs.map((job) => {
                          const active = job.id === selected?.id;
                          return (
                            <button
                              key={job.id}
                              type="button"
                              onClick={() => selectJob(job.id)}
                              aria-current={active ? 'true' : undefined}
                              className={`mb-1 block w-full rounded-[7px] border px-2 py-[7px] text-left transition focus-visible:outline-2 focus-visible:outline-[#2f6fed] ${
                                active
                                  ? 'border-[#32323a] bg-[#232329]'
                                  : 'border-transparent hover:bg-[#1c1c20]'
                              }`}
                            >
                              <span className="flex items-center gap-2">
                                <MethodBadge />
                                <span className="min-w-0 truncate text-[13.5px] font-semibold text-[#ececf1]">
                                  {job.name}
                                </span>
                                <span className="ml-auto shrink-0 rounded-full bg-[#232329] px-2 py-px text-[11px] font-semibold text-[#9a9aa3]">
                                  v{job.version}
                                </span>
                              </span>
                              <span className="mt-1 block truncate pl-[52px] font-mono text-xs text-[#9a9aa3]">
                                {job.id}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </nav>
        </aside>

        <main className="min-w-0 flex-1 overflow-y-auto bg-[#0a0a0b]">
          {loading ? (
            <div className="space-y-4 p-5" aria-hidden>
              <div className="h-8 w-72 animate-pulse rounded-lg bg-[#1c1c20]" />
              <div className="h-4 w-full max-w-xl animate-pulse rounded-lg bg-[#1c1c20]" />
              <div className="h-[340px] animate-pulse rounded-[10px] bg-[#101012]" />
              <div className="h-48 animate-pulse rounded-[10px] bg-[#101012]" />
            </div>
          ) : loadError || !selected ? (
            <div className="flex h-full items-center justify-center p-5">
              <div className="max-w-sm text-center">
                <p className="text-base font-bold text-[#ececf1]">아직 보여줄 API가 없어요</p>
                <p className="mt-1.5 text-sm leading-relaxed text-[#9a9aa3]">
                  서버를 먼저 켠 뒤에 다시 불러와 주세요. 왼쪽 목록에 API가 나타나면 여기서 바로 볼 수
                  있어요.
                </p>
                <button
                  type="button"
                  onClick={() => void load()}
                  className="mt-4 h-9 rounded-lg bg-[#2f6fed] px-4 text-[13.5px] font-semibold text-white transition hover:bg-[#3d7dff] active:scale-[0.98]"
                >
                  다시 불러오기
                </button>
              </div>
            </div>
          ) : (
            <>
              <div className="border-b border-[#26262b] bg-[#101012] px-5 py-4">
                <div className="flex flex-wrap items-center gap-2.5">
                  <MethodBadge />
                  <h2 className="text-xl font-bold tracking-[-0.01em] text-[#ececf1]">{selected.name}</h2>
                  <span className="rounded-full bg-[#232329] px-2 py-0.5 text-[11px] font-semibold text-[#9a9aa3]">
                    v{selected.version}
                  </span>
                </div>
                <p className="mt-1.5 font-mono text-[13px] text-[#9a9aa3]">/jobs/{selected.id}/execute</p>
                <p className="mt-2 max-w-3xl text-sm leading-relaxed text-[#9a9aa3]">{selected.description}</p>
              </div>

              <div className="space-y-4 px-5 py-5">
                <FlowDiagram entry={selected} />
                <TestForm key={selected.id} entry={selected} token={effectiveToken} />
                <SchemaTable title="입력 필드" schema={selected.inputSchema} />
                <SchemaTable title="출력 필드" schema={selected.outputSchema} />
                <CurlExample entry={selected} />
              </div>
            </>
          )}
        </main>
      </div>
    </div>
  );
}
