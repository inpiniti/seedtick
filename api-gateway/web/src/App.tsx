import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  Check,
  Copy,
  Cpu,
  Globe,
  ListTree,
  Rows3,
  Search,
  Settings,
} from 'lucide-react';
import { fetchCatalog, fetchHealth } from './api';
import type {
  HealthBody,
  JobCatalogEntry,
  JobFlowStepKind,
  JsonSchemaView,
  SchemaProp,
} from './types';

const GROUP_ORDER = ['video', 'llm', 'youtube', 'supabase'] as const;
const GROUP_LABELS: Record<string, string> = {
  video: '영상',
  llm: 'LLM',
  youtube: 'YouTube',
  supabase: 'Supabase',
};

const KIND_STYLE: Record<JobFlowStepKind, { label: string; color: string; Icon: typeof Globe }> = {
  client: { label: '클라이언트', color: '#3182f6', Icon: Globe },
  process: { label: '게이트웨이 처리', color: '#4e5968', Icon: Settings },
  llm: { label: 'AI 게이트웨이 호출', color: '#03b26c', Icon: Cpu },
  output: { label: '응답', color: '#191f28', Icon: Check },
};

function groupOf(jobId: string): string {
  return jobId.split('.')[0] ?? jobId;
}

function typeLabel(prop: SchemaProp): string {
  if (prop.enum && prop.enum.length > 0) return `${prop.type ?? 'string'} (${prop.enum.join(' | ')})`;
  if (prop.type === 'array') return 'array';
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

function SchemaTable({ title, schema }: { title: string; schema: JsonSchemaView }) {
  const props = schema.properties ?? {};
  const required = new Set(schema.required ?? []);
  const entries = Object.entries(props);
  return (
    <section className="rounded-2xl border border-[#e5e8eb] bg-white p-5 shadow-[0_2px_8px_rgba(0,0,0,0.06)]">
      <h3 className="text-base font-bold text-[#191f28]">{title}</h3>
      {entries.length === 0 ? (
        <p className="mt-3 text-sm text-[#8b95a1]">필드 정보가 없어요</p>
      ) : (
        <div className="mt-3 overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-[#e5e8eb] text-[#8b95a1]">
                <th className="py-2 pr-3 font-medium">필드</th>
                <th className="py-2 pr-3 font-medium">타입</th>
                <th className="py-2 pr-3 font-medium">필수</th>
                <th className="py-2 font-medium">설명</th>
              </tr>
            </thead>
            <tbody>
              {entries.map(([name, prop]) => (
                <tr key={name} className="border-b border-[#f2f4f6] align-top">
                  <td className="py-2 pr-3 font-mono text-[13px] font-semibold text-[#191f28]">{name}</td>
                  <td className="py-2 pr-3 font-mono text-[13px] text-[#4e5968]">{typeLabel(prop)}</td>
                  <td className="py-2 pr-3 text-[#4e5968]">{required.has(name) ? '필수' : '-'}</td>
                  <td className="py-2 text-[#4e5968]">{prop.description ?? '-'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <details className="mt-4">
        <summary className="cursor-pointer text-sm font-medium text-[#3182f6]">원본 스키마 JSON 보기</summary>
        <pre className="mt-2 overflow-x-auto rounded-xl bg-[#f7f9fc] p-3 text-xs leading-relaxed text-[#4e5968]">
          {JSON.stringify(schema, null, 2)}
        </pre>
      </details>
    </section>
  );
}

function FlowDiagram({ entry }: { entry: JobCatalogEntry }) {
  const flow = entry.flow;
  return (
    <section className="rounded-2xl border border-[#e5e8eb] bg-white p-5 shadow-[0_2px_8px_rgba(0,0,0,0.06)]">
      <div className="flex items-center gap-2">
        <Rows3 className="size-5 text-[#3182f6]" />
        <h3 className="text-base font-bold text-[#191f28]">로직 흐름</h3>
      </div>
      <div className="mt-4 overflow-x-auto pb-1">
        <div className="flex min-w-max items-stretch gap-2">
          {flow.map((step, index) => {
            const style = KIND_STYLE[step.kind] ?? KIND_STYLE.process;
            const Icon = style.Icon;
            return (
              <div key={step.id} className="flex items-center gap-2">
                {index > 0 && <ArrowRight className="size-5 shrink-0 text-[#b0b8c1]" />}
                <div className="w-[200px] rounded-xl border border-[#e5e8eb] bg-white p-3 shadow-[0_2px_8px_rgba(0,0,0,0.06)]">
                  <div className="flex items-center gap-1.5">
                    <span
                      className="flex size-6 items-center justify-center rounded-lg"
                      style={{ backgroundColor: `${style.color}1a`, color: style.color }}
                    >
                      <Icon className="size-3.5" />
                    </span>
                    <span className="text-[11px] font-semibold" style={{ color: style.color }}>
                      {style.label}
                    </span>
                    <span className="ml-auto text-[11px] font-bold text-[#b0b8c1]">{index + 1}</span>
                  </div>
                  <p className="mt-2 text-sm font-bold text-[#191f28]">{step.label}</p>
                  {step.sublabel && (
                    <p className="mt-0.5 break-all font-mono text-[11px] text-[#8b95a1]">{step.sublabel}</p>
                  )}
                  {step.description && (
                    <p className="mt-1.5 text-xs leading-relaxed text-[#4e5968]">{step.description}</p>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>
      <ol className="mt-4 space-y-1.5 border-t border-[#f2f4f6] pt-4">
        {flow.map((step, index) => (
          <li key={step.id} className="text-sm text-[#4e5968]">
            <span className="mr-2 font-bold text-[#191f28]">{index + 1}.</span>
            <span className="font-semibold text-[#191f28]">{step.label}</span>
            {step.description ? <span className="text-[#4e5968]"> — {step.description}</span> : null}
          </li>
        ))}
      </ol>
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
    <section className="rounded-2xl border border-[#e5e8eb] bg-white p-5 shadow-[0_2px_8px_rgba(0,0,0,0.06)]">
      <div className="flex items-center justify-between gap-3">
        <h3 className="text-base font-bold text-[#191f28]">호출 예시</h3>
        <button
          type="button"
          onClick={copy}
          className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#e5e8eb] bg-white px-3 text-sm font-semibold text-[#4e5968] transition hover:bg-[#f7f9fc] active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-[#3182f6]"
        >
          {copied ? <Check className="size-4 text-[#03b26c]" /> : <Copy className="size-4" />}
          {copied ? '복사했어요' : '복사하기'}
        </button>
      </div>
      <pre className="mt-3 overflow-x-auto rounded-xl bg-[#191f28] p-4 text-xs leading-relaxed text-white">
        {curl}
      </pre>
      <p className="mt-3 text-sm text-[#8b95a1]">
        실행은 API로만 해요. 이 화면은 읽기 전용이에요.
      </p>
    </section>
  );
}

function SidebarSkeleton() {
  return (
    <div className="space-y-2 p-4" aria-hidden>
      {Array.from({ length: 7 }).map((_, i) => (
        <div key={i} className="h-14 animate-pulse rounded-xl bg-[#f2f4f6]" />
      ))}
    </div>
  );
}

export default function App() {
  const [catalog, setCatalog] = useState<JobCatalogEntry[]>([]);
  const [health, setHealth] = useState<HealthBody | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [selectedId, setSelectedId] = useState<string>(() => {
    const hash = window.location.hash.replace(/^#/, '');
    return hash ? decodeURIComponent(hash) : '';
  });

  const load = useCallback(async (signal?: AbortSignal) => {
    setLoading(true);
    setLoadError(null);
    try {
      const [jobs] = await Promise.all([
        fetchCatalog(signal),
        fetchHealth(signal)
          .then(setHealth)
          .catch(() => setHealth(null)),
      ]);
      setCatalog(jobs);
      setSelectedId((current) => {
        if (current && jobs.some((j) => j.id === current)) return current;
        const preferred = jobs.find((j) => j.id === 'video.analyzeHighlights') ?? jobs[0];
        return preferred?.id ?? '';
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
      ...[...byGroup.keys()].filter((key) => !(GROUP_ORDER as readonly string[]).includes(key)).sort(),
    ];
    return orderedKeys.map((key) => ({ key, label: GROUP_LABELS[key] ?? key, jobs: byGroup.get(key) ?? [] }));
  }, [filtered]);

  const selected = catalog.find((job) => job.id === selectedId) ?? catalog[0];

  return (
    <div className="flex h-screen flex-col bg-[#f7f9fc] md:flex-row">
      <aside className="flex w-full shrink-0 flex-col border-b border-[#e5e8eb] bg-white md:h-full md:w-[300px] md:border-b-0 md:border-r">
        <div className="border-b border-[#e5e8eb] p-4">
          <div className="flex items-center gap-2">
            <span className="flex size-8 items-center justify-center rounded-lg bg-[#3182f6] text-white">
              <ListTree className="size-4" />
            </span>
            <div>
              <h1 className="text-base font-bold leading-tight text-[#191f28]">Reportist API Gateway</h1>
              <p className="text-xs text-[#8b95a1]">{catalog.length}개의 API를 보고 있어요</p>
            </div>
          </div>
          <label className="relative mt-3 block">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-[#8b95a1]" />
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="API 검색"
              className="h-11 w-full rounded-xl border border-[#e5e8eb] bg-[#f7f9fc] pl-9 pr-3 text-sm text-[#191f28] outline-none placeholder:text-[#8b95a1] focus:border-[#3182f6] focus:bg-white"
            />
          </label>
        </div>

        <nav className="max-h-72 overflow-y-auto md:max-h-none md:flex-1" aria-label="API 목록">
          {loading ? (
            <SidebarSkeleton />
          ) : loadError ? (
            <div className="p-5 text-center">
              <p className="text-sm font-semibold text-[#191f28]">목록을 불러오지 못했어요</p>
              <p className="mt-1 text-sm text-[#8b95a1]">잠시 뒤에 다시 불러와 주세요.</p>
              <button
                type="button"
                onClick={() => void load()}
                className="mt-3 h-10 rounded-xl bg-[#3182f6] px-4 text-sm font-bold text-white transition hover:bg-[#2276e8] active:scale-[0.98]"
              >
                다시 불러오기
              </button>
            </div>
          ) : filtered.length === 0 ? (
            <div className="p-5 text-center">
              <p className="text-sm font-semibold text-[#191f28]">검색 결과가 없어요</p>
              <p className="mt-1 text-sm text-[#8b95a1]">다른 검색어를 입력해 보세요.</p>
            </div>
          ) : (
            groups.map((group) => (
              <div key={group.key} className="px-2 py-2">
                <p className="px-2 pb-1 pt-2 text-xs font-bold uppercase tracking-wide text-[#8b95a1]">
                  {group.label}
                </p>
                {group.jobs.map((job) => {
                  const active = job.id === selected?.id;
                  return (
                    <button
                      key={job.id}
                      type="button"
                      onClick={() => selectJob(job.id)}
                      aria-current={active ? 'true' : undefined}
                      className={`mb-1 block w-full rounded-xl px-3 py-2.5 text-left transition focus-visible:outline-2 focus-visible:outline-[#3182f6] ${
                        active ? 'bg-[#e8f2fe]' : 'hover:bg-[#f7f9fc]'
                      }`}
                    >
                      <span className="flex items-center gap-2">
                        <span
                          className={`truncate text-sm ${active ? 'font-bold text-[#3182f6]' : 'font-semibold text-[#191f28]'}`}
                        >
                          {job.name}
                        </span>
                        <span className="ml-auto shrink-0 rounded-md bg-[#f2f4f6] px-1.5 py-0.5 text-[11px] font-semibold text-[#4e5968]">
                          v{job.version}
                        </span>
                      </span>
                      <span className="mt-0.5 block truncate font-mono text-[11px] text-[#8b95a1]">
                        {job.id}
                      </span>
                    </button>
                  );
                })}
              </div>
            ))
          )}
        </nav>
      </aside>

      <main className="min-w-0 flex-1 overflow-y-auto">
        {loading ? (
          <div className="mx-auto max-w-4xl space-y-4 p-5" aria-hidden>
            <div className="h-9 w-64 animate-pulse rounded-lg bg-[#e5e8eb]" />
            <div className="h-4 w-full animate-pulse rounded-lg bg-[#e5e8eb]" />
            <div className="h-44 animate-pulse rounded-2xl bg-white" />
            <div className="h-56 animate-pulse rounded-2xl bg-white" />
          </div>
        ) : loadError || !selected ? (
          <div className="flex h-full items-center justify-center p-5">
            <div className="max-w-sm text-center">
              <p className="text-lg font-bold text-[#191f28]">아직 보여줄 API가 없어요</p>
              <p className="mt-1 text-sm text-[#4e5968]">
                서버를 먼저 켠 뒤에 다시 불러와 주세요. 왼쪽 목록에 API가 나타나면 여기서 바로 볼 수 있어요.
              </p>
              <button
                type="button"
                onClick={() => void load()}
                className="mt-4 h-11 rounded-xl bg-[#3182f6] px-5 text-sm font-bold text-white transition hover:bg-[#2276e8] active:scale-[0.98]"
              >
                다시 불러오기
              </button>
            </div>
          </div>
        ) : (
          <div className="mx-auto max-w-4xl space-y-4 p-5">
            <header>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-2xl font-bold text-[#191f28]">{selected.name}</h2>
                <span className="rounded-md bg-[#191f28] px-2 py-0.5 font-mono text-[11px] font-bold text-white">
                  POST
                </span>
                <span className="rounded-md bg-[#f2f4f6] px-2 py-0.5 text-[11px] font-semibold text-[#4e5968]">
                  v{selected.version}
                </span>
                {health && (
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#03b26c]">
                    <span className="size-2 rounded-full bg-[#03b26c]" />
                    서버 연결됨
                  </span>
                )}
              </div>
              <p className="mt-1 font-mono text-sm text-[#4e5968]">/jobs/{selected.id}/execute</p>
              <p className="mt-3 text-[15px] leading-relaxed text-[#4e5968]">{selected.description}</p>
            </header>

            <FlowDiagram entry={selected} />
            <SchemaTable title="입력 필드" schema={selected.inputSchema} />
            <SchemaTable title="출력 필드" schema={selected.outputSchema} />
            <CurlExample entry={selected} />
          </div>
        )}
      </main>
    </div>
  );
}
