import { useRef, useState, type FormEvent } from 'react';
import { Loader2, Play, Square } from 'lucide-react';
import { executeJob } from '../api';
import type { JobCatalogEntry, SchemaProp } from '../types';

const LONG_TEXT_FIELDS = new Set(['text', 'prompt', 'system', 'input', 'message', 'messages']);

/**
 * 폼 문자열 값들을 잡 입력 객체로 변환한다.
 * 빈 선택값은 보내지 않고(서버 기본값 사용), 필수 누락과 JSON 오류는 메시지를 던진다.
 */
export function buildJobInput(
  entry: Pick<JobCatalogEntry, 'inputSchema'>,
  values: Record<string, string>
): Record<string, unknown> {
  const props = entry.inputSchema.properties ?? {};
  const required = new Set(entry.inputSchema.required ?? []);
  const out: Record<string, unknown> = {};
  const missing: string[] = [];

  for (const [name, prop] of Object.entries(props) as Array<[string, SchemaProp]>) {
    const raw = values[name] ?? '';
    const trimmed = raw.trim();
    if (trimmed === '') {
      if (required.has(name)) missing.push(name);
      continue;
    }
    if (prop.type === 'boolean') {
      out[name] = trimmed === 'true';
    } else if (prop.type === 'integer') {
      const parsed = Number(trimmed);
      if (!Number.isInteger(parsed)) throw new Error(`${name}은(는) 정수여야 해요`);
      out[name] = parsed;
    } else if (prop.type === 'number') {
      const parsed = Number(trimmed);
      if (!Number.isFinite(parsed)) throw new Error(`${name}은(는) 숫자여야 해요`);
      out[name] = parsed;
    } else if (prop.type === 'array') {
      let parsed: unknown;
      try {
        parsed = JSON.parse(trimmed) as unknown;
      } catch {
        throw new Error(`${name}은(는) JSON 배열로 입력해 주세요`);
      }
      if (!Array.isArray(parsed)) throw new Error(`${name}은(는) JSON 배열로 입력해 주세요`);
      out[name] = parsed;
    } else if (prop.type === 'object') {
      let parsed: unknown;
      try {
        parsed = JSON.parse(trimmed) as unknown;
      } catch {
        throw new Error(`${name}은(는) JSON 객체로 입력해 주세요`);
      }
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new Error(`${name}은(는) JSON 객체로 입력해 주세요`);
      }
      out[name] = parsed;
    } else {
      out[name] = raw;
    }
  }

  if (missing.length > 0) {
    throw new Error(`필수 필드를 입력해 주세요: ${missing.join(', ')}`);
  }
  return out;
}

interface ExecuteOutcome {
  status: number;
  durationMs: number;
  ok: boolean;
  text: string;
}

const inputClass =
  'h-9 w-full rounded-lg border border-[#32323a] bg-[#17171a] px-3 text-[13.5px] text-[#ececf1] outline-none placeholder:text-[#6d6d76] focus:border-[#2f6fed]';

function FieldControl({
  name,
  prop,
  value,
  onChange,
}: {
  name: string;
  prop: SchemaProp;
  value: string;
  onChange: (value: string) => void;
}) {
  if (prop.enum && prop.enum.length > 0) {
    return (
      <select
        aria-label={name}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className={inputClass}
      >
        <option value="">미지정</option>
        {prop.enum.map((option) => (
          <option key={option} value={option}>
            {option}
          </option>
        ))}
      </select>
    );
  }
  if (prop.type === 'boolean') {
    return (
      <select
        aria-label={name}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className={inputClass}
      >
        <option value="">미지정</option>
        <option value="true">켜기</option>
        <option value="false">끄기</option>
      </select>
    );
  }
  if (prop.type === 'array' || prop.type === 'object') {
    return (
      <textarea
        aria-label={name}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        rows={3}
        placeholder={prop.type === 'array' ? '["값"]  (JSON 배열)' : '{}  (JSON 객체)'}
        className="w-full resize-y rounded-lg border border-[#32323a] bg-[#17171a] px-3 py-2 font-mono text-xs leading-relaxed text-[#ececf1] outline-none placeholder:text-[#6d6d76] focus:border-[#2f6fed]"
      />
    );
  }
  if (prop.type === 'string' && LONG_TEXT_FIELDS.has(name)) {
    return (
      <textarea
        aria-label={name}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        rows={3}
        placeholder={name}
        className="w-full resize-y rounded-lg border border-[#32323a] bg-[#17171a] px-3 py-2 text-[13.5px] leading-relaxed text-[#ececf1] outline-none placeholder:text-[#6d6d76] focus:border-[#2f6fed]"
      />
    );
  }
  return (
    <input
      aria-label={name}
      type={prop.type === 'integer' || prop.type === 'number' ? 'number' : 'text'}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      placeholder={name}
      className={inputClass}
    />
  );
}

export default function TestForm({ entry, token }: { entry: JobCatalogEntry; token: string }) {
  const props = entry.inputSchema.properties ?? {};
  const required = new Set(entry.inputSchema.required ?? []);
  const [values, setValues] = useState<Record<string, string>>({});
  const [running, setRunning] = useState(false);
  const [outcome, setOutcome] = useState<ExecuteOutcome | null>(null);
  const [clientError, setClientError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const setValue = (name: string, value: string) =>
    setValues((prev) => ({ ...prev, [name]: value }));

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (running) return;
    let input: Record<string, unknown>;
    try {
      input = buildJobInput(entry, values);
    } catch (err) {
      setClientError(err instanceof Error ? err.message : '입력을 확인해 주세요');
      setOutcome(null);
      return;
    }
    setClientError(null);
    setOutcome(null);
    setRunning(true);
    const controller = new AbortController();
    abortRef.current = controller;
    try {
      const result = await executeJob(entry.id, input, token, controller.signal);
      const envelope = result.body as Record<string, unknown> | null;
      const payload =
        envelope && typeof envelope === 'object' && 'output' in envelope
          ? envelope.output
          : result.body;
      setOutcome({
        status: result.status,
        durationMs: result.durationMs,
        ok: result.status >= 200 && result.status < 300 && envelope?.ok !== false,
        text: JSON.stringify(payload ?? result.body, null, 2),
      });
    } catch (err) {
      if (controller.signal.aborted) {
        setClientError('테스트 실행을 멈췄어요');
      } else {
        setClientError(
          err instanceof Error ? err.message : '실행에 실패했어요. 서버 연결을 확인해 주세요'
        );
      }
    } finally {
      setRunning(false);
      abortRef.current = null;
    }
  };

  return (
    <section className="rounded-[10px] border border-[#26262b] bg-[#101012]">
      <div className="flex flex-wrap items-center gap-3 border-b border-[#26262b] px-4 py-3">
        <h3 className="text-sm font-bold text-[#ececf1]">테스트 실행</h3>
        <span className="text-xs text-[#6d6d76]">입력을 채우고 실행하면 이 화면에서 바로 응답을 볼 수 있어요</span>
        <span className="ml-auto flex items-center gap-2">
          {running && (
            <button
              type="button"
              onClick={() => abortRef.current?.abort()}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#32323a] bg-[#26262c] px-3.5 text-[13.5px] font-semibold text-[#ececf1] transition hover:bg-[#303038] active:scale-[0.98]"
            >
              <Square className="size-3.5" />
              중지
            </button>
          )}
          <button
            type="submit"
            form={`test-form-${entry.id}`}
            disabled={running}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#2f6fed] px-3.5 text-[13.5px] font-semibold text-white transition hover:bg-[#3d7dff] active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-60"
          >
            {running ? <Loader2 className="size-4 animate-spin" /> : <Play className="size-4" />}
            {running ? '실행 중…' : '실행하기'}
          </button>
        </span>
      </div>

      <form id={`test-form-${entry.id}`} onSubmit={handleSubmit} className="px-4 py-4">
        {Object.keys(props).length === 0 ? (
          <p className="text-sm text-[#6d6d76]">입력 필드가 없어요. 바로 실행할 수 있어요.</p>
        ) : (
          <div className="grid gap-4 md:grid-cols-2">
            {Object.entries(props).map(([name, prop]) => (
              <div key={name} className={prop.type === 'array' || prop.type === 'object' ? 'md:col-span-2' : ''}>
                <div className="flex flex-wrap items-center gap-2">
                  <label htmlFor={`field-${entry.id}-${name}`} className="font-mono text-[13px] font-semibold text-[#ececf1]">
                    {name}
                  </label>
                  {required.has(name) && (
                    <span className="rounded-full border border-[rgba(110,168,255,0.45)] bg-[rgba(47,111,237,0.13)] px-2 py-px text-[11px] font-bold text-[#6ea8ff]">
                      필수
                    </span>
                  )}
                  <span className="font-mono text-[11px] text-[#6d6d76]">
                    {prop.type ?? 'any'}
                    {prop.enum && prop.enum.length > 0 ? ` (${prop.enum.join(' | ')})` : ''}
                  </span>
                </div>
                {prop.description && <p className="mb-1.5 mt-1 text-xs leading-relaxed text-[#9a9aa3]">{prop.description}</p>}
                <div id={`field-${entry.id}-${name}`}>
                  <FieldControl
                    name={name}
                    prop={prop}
                    value={values[name] ?? ''}
                    onChange={(value) => setValue(name, value)}
                  />
                </div>
              </div>
            ))}
          </div>
        )}

        {clientError && (
          <p
            role="alert"
            className="mt-4 rounded-lg border border-[rgba(242,85,90,0.45)] bg-[rgba(242,85,90,0.1)] px-3.5 py-2.5 text-sm text-[#ff8f94]"
          >
            {clientError}
          </p>
        )}

        <div className="mt-5 border-t border-[#26262b] pt-4" aria-live="polite">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[13px] font-bold text-[#ececf1]">응답</span>
            {outcome && (
              <>
                <span
                  className={`rounded-full border px-2.5 py-px text-[11px] font-bold ${
                    outcome.ok
                      ? 'border-[rgba(62,207,142,0.4)] bg-[rgba(47,191,113,0.1)] text-[#3ecf8e]'
                      : 'border-[rgba(242,85,90,0.45)] bg-[rgba(242,85,90,0.1)] text-[#ff8f94]'
                  }`}
                >
                  {outcome.status} {outcome.ok ? '성공' : '실패'}
                </span>
                <span className="text-xs text-[#9a9aa3]">{outcome.durationMs.toLocaleString()}ms</span>
              </>
            )}
          </div>
          {outcome ? (
            <pre className="mt-3 max-h-[420px] overflow-auto rounded-lg border border-[#26262b] bg-[#0d0d0f] p-3.5 font-mono text-xs leading-relaxed text-[#ececf1]">
              {outcome.text}
            </pre>
          ) : (
            <p className="mt-2 text-sm text-[#6d6d76]">
              {running ? '실행 중이에요. 응답이 오면 여기에 나타나요.' : '실행하면 응답이 여기에 나타나요.'}
            </p>
          )}
        </div>
      </form>
    </section>
  );
}
