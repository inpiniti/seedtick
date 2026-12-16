import { Handle, Position, useReactFlow, type NodeProps } from '@xyflow/react';
import { Loader2 } from 'lucide-react';
import type { FlowEdge, FlowNode, RunStatus, SchemaProp } from '../types';
import { Badge } from './ui/badge';
import { Input } from './ui/input';
import { Textarea } from './ui/textarea';
import { cn } from '../lib/utils';

const STATUS_LABEL: Record<RunStatus, string> = {
  idle: '대기',
  running: '실행 중',
  success: '완료',
  error: '실패',
};

const LONG_FIELDS = ['prompt', 'system', 'text', 'instructions', 'input'];

const INLINE_SELECT_CLASS =
  'nodrag nopan flex h-8 w-full rounded-md border border-input bg-transparent px-2 py-1 text-xs shadow-xs outline-none focus-visible:border-ring focus-visible:ring-ring/50 focus-visible:ring-[3px] disabled:cursor-not-allowed disabled:opacity-50';

function fieldKind(name: string, prop: SchemaProp) {
  if (Array.isArray(prop.enum) && prop.enum.length > 0) return 'enum';
  if (prop.type === 'boolean') return 'boolean';
  if (prop.type === 'number' || prop.type === 'integer') return 'number';
  if (prop.type === 'array' || prop.type === 'object') return 'json';
  if (LONG_FIELDS.includes(name)) return 'long';
  return 'text';
}

function InlineField({
  name,
  prop,
  required,
  value,
  onChange,
}: {
  name: string;
  prop: SchemaProp;
  required: boolean;
  value: unknown;
  onChange: (value: unknown) => void;
}) {
  const kind = fieldKind(name, prop);
  return (
    <div className="space-y-1" title={prop.description}>
      <div className="flex items-center justify-between">
        <span className="text-xs font-medium">
          {name}
          {required && <span className="text-destructive"> *</span>}
        </span>
      </div>
      {kind === 'enum' && (
        <select
          className={INLINE_SELECT_CLASS}
          value={value == null ? '' : String(value)}
          onChange={(e) => onChange(e.target.value === '' ? undefined : e.target.value)}
        >
          <option value="">선택 안 함</option>
          {(prop.enum ?? []).map((option) => (
            <option key={option} value={option}>
              {option}
            </option>
          ))}
        </select>
      )}
      {kind === 'boolean' && (
        <select
          className={INLINE_SELECT_CLASS}
          value={value === true ? 'true' : value === false ? 'false' : ''}
          onChange={(e) =>
            onChange(e.target.value === '' ? undefined : e.target.value === 'true')
          }
        >
          <option value="">선택 안 함</option>
          <option value="true">켜기</option>
          <option value="false">끄기</option>
        </select>
      )}
      {kind === 'number' && (
        <Input
          type="number"
          step={prop.type === 'integer' ? '1' : 'any'}
          className="nodrag nopan h-8 text-xs"
          value={value == null ? '' : String(value)}
          onChange={(e) => onChange(e.target.value === '' ? undefined : e.target.value)}
        />
      )}
      {kind === 'json' && (
        <Textarea
          rows={3}
          className="nodrag nopan min-h-14 font-mono text-xs"
          placeholder={prop.type === 'array' ? 'JSON 배열' : 'JSON 객체'}
          value={typeof value === 'string' ? value : value == null ? '' : JSON.stringify(value, null, 2)}
          onChange={(e) => onChange(e.target.value === '' ? undefined : e.target.value)}
        />
      )}
      {kind === 'long' && (
        <Textarea
          rows={3}
          className="nodrag nopan min-h-14 text-xs"
          value={value == null ? '' : String(value)}
          onChange={(e) => onChange(e.target.value === '' ? undefined : e.target.value)}
        />
      )}
      {kind === 'text' && (
        <Input
          className="nodrag nopan h-8 text-xs"
          value={value == null ? '' : String(value)}
          onChange={(e) => onChange(e.target.value === '' ? undefined : e.target.value)}
        />
      )}
    </div>
  );
}

export function JobNode({ id, data, selected }: NodeProps<FlowNode>) {
  const { setNodes } = useReactFlow<FlowNode, FlowEdge>();
  const status: RunStatus = data.status ?? 'idle';
  const configCount = Object.keys(data.config ?? {}).length;
  const isGroup = data.kind === 'group';
  const props = data.inputSchema?.properties ?? {};
  const required = data.inputSchema?.required ?? [];

  const setConfigValue = (name: string, value: unknown) => {
    setNodes((prev) =>
      prev.map((node) => {
        if (node.id !== id) return node;
        const config = { ...node.data.config };
        if (value === undefined) delete config[name];
        else config[name] = value;
        return { ...node, data: { ...node.data, config } };
      })
    );
  };

  return (
    <div
      className={cn(
        'w-[220px] rounded-xl border bg-card p-3 shadow-sm',
        selected && 'w-[320px] ring-2 ring-ring ring-offset-1'
      )}
    >
      <Handle
        type="target"
        position={Position.Left}
        style={{ width: 10, height: 10, background: '#171717' }}
      />
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="truncate text-sm font-semibold">{data.title}</div>
          <div className="truncate text-xs text-muted-foreground">{data.jobId ?? data.workflowId}</div>
        </div>
        <Badge variant={isGroup ? 'default' : 'secondary'}>{isGroup ? '그룹' : '잡'}</Badge>
      </div>

      <div className="mt-2 flex items-center justify-between gap-2">
        <span className="text-xs text-muted-foreground">
          {configCount > 0 ? `입력 ${configCount}개를 설정했어요` : '입력값이 아직 없어요'}
        </span>
        <Badge
          variant={status === 'error' ? 'destructive' : 'outline'}
          className={cn(
            status === 'success' && 'border-transparent bg-emerald-600 text-white',
            status === 'running' && 'border-transparent bg-primary text-primary-foreground'
          )}
        >
          {status === 'running' && <Loader2 className="animate-spin" />}
          {STATUS_LABEL[status]}
        </Badge>
      </div>

      {selected && isGroup && (
        <p className="mt-3 border-t pt-3 text-xs text-muted-foreground">
          그룹 입력값은 오른쪽 패널에서 설정해요.
        </p>
      )}

      {selected && !isGroup && (
        <div
          className="nodrag nopan mt-3 max-h-72 space-y-2.5 overflow-y-auto border-t pt-3 pr-1"
          onWheel={(e) => e.stopPropagation()}
        >
          {Object.keys(props).length === 0 ? (
            <p className="text-xs text-muted-foreground">
              {data.inputSchema
                ? '입력 항목이 없는 잡이에요.'
                : '잡 목록을 불러온 뒤 다시 선택해 주세요.'}
            </p>
          ) : (
            Object.entries(props).map(([name, prop]) => (
              <InlineField
                key={name}
                name={name}
                prop={prop}
                required={required.includes(name)}
                value={data.config[name]}
                onChange={(value) => setConfigValue(name, value)}
              />
            ))
          )}
        </div>
      )}

      {data.error && <p className="mt-2 line-clamp-2 text-xs text-destructive">{data.error}</p>}
      {data.outputPreview && (
        <pre className="mt-2 line-clamp-4 overflow-hidden rounded-md bg-muted p-1.5 font-mono text-[10px] break-all whitespace-pre-wrap">
          {data.outputPreview}
        </pre>
      )}

      <Handle
        type="source"
        position={Position.Right}
        style={{ width: 10, height: 10, background: '#171717' }}
      />
    </div>
  );
}
