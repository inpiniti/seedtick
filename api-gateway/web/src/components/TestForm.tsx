import { useEffect, useRef, useState, type FormEvent } from 'react';
import { CalendarIcon, Loader2, Play, Square } from 'lucide-react';
import { ko } from 'react-day-picker/locale';
import { executeJob } from '../api';
import { Calendar } from './ui/calendar';
import { Popover, PopoverContent, PopoverTrigger } from './ui/popover';
import {
  buildExampleValues,
  buildJobInput,
  fieldOptionsFor,
  isDateFieldName,
  parseDateInputValue,
  pickedDateFieldValue,
  type FieldOption,
} from '../testFormInput';
import {
  Autocomplete,
  AutocompleteContent,
  AutocompleteEmpty,
  AutocompleteInput,
  AutocompleteItem,
  AutocompleteList,
} from './ui/autocomplete';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './ui/select';
import type { JobCatalogEntry, SchemaProp } from '../types';

const LONG_TEXT_FIELDS = new Set(['text', 'prompt', 'system', 'input', 'message', 'messages']);

interface ExecuteOutcome {
  status: number;
  durationMs: number;
  ok: boolean;
  text: string;
}

const inputClass =
  'h-9 w-full rounded-lg border border-[#32323a] bg-[#17171a] px-3 text-[13.5px] text-[#ececf1] outline-none placeholder:text-[#6d6d76] focus:border-[#2f6fed]';

/**
 * 자동완성 필드. 팝업을 열면 입력값을 비워 전체 목록을 보여주고 타이핑하면 필터링한다.
 * 항목을 선택하지 않고 닫으면 이전에 확정된 값으로 되돌린다. 다만 목록 값을 정확히 입력했거나
 * Enter로 확정한 자유 입력(목록에 없는 코드)은 그대로 둔다.
 */
function AutocompleteField({
  name,
  options,
  value,
  onChange,
}: {
  name: string;
  options: FieldOption[];
  value: string;
  onChange: (value: string) => void;
}) {
  const [draft, setDraft] = useState(value);
  const draftRef = useRef(value);
  const committedRef = useRef(value);
  const committedInSessionRef = useRef(false);

  const updateDraft = (next: string) => {
    draftRef.current = next;
    setDraft(next);
  };

  const commit = (next: string) => {
    committedRef.current = next;
    committedInSessionRef.current = true;
    updateDraft(next);
    onChange(next);
  };

  // 예시 채우기처럼 외부에서 값이 바뀌면 표시값도 맞춘다.
  useEffect(() => {
    if (value !== committedRef.current) {
      committedRef.current = value;
      draftRef.current = value;
      setDraft(value);
    }
  }, [value]);

  return (
    <Autocomplete
      autoHighlight
      items={options}
      itemToStringValue={(item) => (item as FieldOption).value}
      value={draft}
      onValueChange={(next, details) => {
        updateDraft(next);
        if (details.reason === 'item-press') commit(next);
      }}
      onOpenChange={(open) => {
        if (open) {
          committedInSessionRef.current = false;
          updateDraft('');
        } else if (!committedInSessionRef.current) {
          const current = draftRef.current;
          // 빈 값은 팝업을 연 것만으로 확정하지 않는다(선택 안 함 항목을 직접 골라야 지운다).
          if (current !== '' && options.some((option) => option.value === current)) {
            commit(current);
          } else {
            updateDraft(committedRef.current);
          }
        }
      }}
    >
      <AutocompleteInput
        aria-label={name}
        placeholder={name}
        onKeyDown={(e) => {
          if (e.key !== 'Enter') return;
          const current = draftRef.current.trim();
          if (!current) return;
          const hasMatch = options.some((option) =>
            option.value.toLowerCase().includes(current.toLowerCase())
          );
          // 목록에 없는 자유 입력은 Enter로 확정한다. 매칭이 있으면 Enter는 항목 선택으로 처리된다.
          if (!hasMatch) {
            e.preventDefault();
            commit(current);
          }
        }}
      />
      <AutocompleteContent>
        <AutocompleteEmpty>목록에 없어요. Enter를 누르면 입력한 값을 그대로 쓸 수 있어요.</AutocompleteEmpty>
        <AutocompleteList>
          {(item) => {
            const option = item as FieldOption;
            return (
              <AutocompleteItem key={option.value} value={option}>
                {option.value === '' ? (
                  <span className="text-[#9a9aa3]">선택 안 함 (빈 값)</span>
                ) : (
                  <>
                    <span className="font-mono text-[12.5px] font-semibold text-[#ececf1]">{option.value}</span>
                    <span className="truncate text-[#9a9aa3]">{option.label.replace(`${option.value} — `, '')}</span>
                  </>
                )}
              </AutocompleteItem>
            );
          }}
        </AutocompleteList>
      </AutocompleteContent>
    </Autocomplete>
  );
}

/**
 * 날짜 입력 필드. 텍스트로 직접 입력해도 되고, 달력 아이콘으로 shadcn Calendar에서 골라도 된다.
 * DateTime 필드는 고른 날짜의 시작(하한)/종료(상한) 시각으로 채운다.
 */
function DateField({
  name,
  value,
  onChange,
}: {
  name: string;
  value: string;
  onChange: (value: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const lower = name.toLowerCase();
  const isDateTime = lower.includes('datetime');
  const isEnd = lower.startsWith('to') || lower.includes('end');
  const selected = parseDateInputValue(value);

  return (
    <div className="relative">
      <input
        aria-label={name}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={isDateTime ? 'YYYY-MM-DDTHH:MM:SSZ' : 'YYYY-MM-DD'}
        className={`${inputClass} pr-9`}
      />
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger
          type="button"
          aria-label={`${name} 날짜 선택`}
          className="absolute right-1 top-1/2 flex size-7 -translate-y-1/2 items-center justify-center rounded text-[#9a9aa3] outline-none transition hover:bg-[#232329] hover:text-[#ececf1]"
        >
          <CalendarIcon className="size-4" />
        </PopoverTrigger>
        <PopoverContent className="w-auto">
          <Calendar
            mode="single"
            locale={ko}
            selected={selected}
            defaultMonth={selected ?? new Date()}
            onSelect={(date) => {
              if (!date) return;
              onChange(pickedDateFieldValue(date, isDateTime, isEnd));
              setOpen(false);
            }}
          />
        </PopoverContent>
      </Popover>
    </div>
  );
}

function FieldControl({
  jobId,
  name,
  prop,
  value,
  required = false,
  onChange,
}: {
  jobId: string;
  name: string;
  prop: SchemaProp;
  value: string;
  required?: boolean;
  onChange: (value: string) => void;
}) {
  const options = fieldOptionsFor(jobId, name, prop);

  if (prop.enum && prop.enum.length > 0) {
    const items = prop.enum.map((option) => ({ label: option, value: option }));
    return (
      <Select items={items} value={value || null} onValueChange={(next) => onChange(next ?? '')}>
        <SelectTrigger aria-label={name}>
          <SelectValue placeholder="미지정" />
        </SelectTrigger>
        <SelectContent>
          {items.map((item) => (
            <SelectItem key={item.value} value={item.value}>
              {item.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    );
  }

  if (prop.type === 'boolean') {
    const items = [
      { label: '켜기', value: 'true' },
      { label: '끄기', value: 'false' },
    ];
    return (
      <Select items={items} value={value || null} onValueChange={(next) => onChange(next ?? '')}>
        <SelectTrigger aria-label={name}>
          <SelectValue placeholder="미지정" />
        </SelectTrigger>
        <SelectContent>
          {items.map((item) => (
            <SelectItem key={item.value} value={item.value}>
              {item.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    );
  }

  if (options && prop.type === 'array') {
    let current: string[] = [];
    try {
      const parsed = JSON.parse(value) as unknown;
      if (Array.isArray(parsed)) {
        current = parsed.filter((v): v is string => typeof v === 'string');
      }
    } catch {
      // JSON이 아니면 미지정으로 보여준다
    }
    return (
      <Select
        items={options}
        multiple
        value={current}
        onValueChange={(next) => onChange(next && next.length > 0 ? JSON.stringify(next) : '')}
      >
        <SelectTrigger aria-label={name}>
          <SelectValue placeholder="미지정" />
        </SelectTrigger>
        <SelectContent>
          {options.map((option) => (
            <SelectItem key={option.value} value={option.value}>
              {option.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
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

  if (options) {
    // 선택 필드는 값을 비울 수 있게 목록 맨 위에 빈 선택지를 둔다.
    const fieldOptions = required ? options : [{ value: '', label: '선택 안 함 (빈 값)' }, ...options];
    return <AutocompleteField name={name} options={fieldOptions} value={value} onChange={onChange} />;
  }

  if (prop.type === 'string' && isDateFieldName(name, prop.description)) {
    return <DateField name={name} value={value} onChange={onChange} />;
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
  const [values, setValues] = useState<Record<string, string>>(() => buildExampleValues(entry));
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
                    jobId={entry.id}
                    name={name}
                    prop={prop}
                    value={values[name] ?? ''}
                    required={required.has(name)}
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
