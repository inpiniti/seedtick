import { Handle, Position, useReactFlow, type NodeProps } from '@xyflow/react';
import { Loader2 } from 'lucide-react';
import type { FlowEdge, FlowNode, RunStatus } from '../types';
import { ExternalNodeForm } from './ExternalNodeForm';
import { JobConfigForm } from './JobConfigForm';
import { Badge } from './ui/badge';
import { cn } from '../lib/utils';

const STATUS_LABEL: Record<RunStatus, string> = {
  idle: '대기',
  running: '실행 중',
  success: '완료',
  error: '실패',
};

const KIND_LABEL: Record<string, string> = {
  job: '잡',
  group: '그룹',
  input: '외부 입력',
  output: '외부 출력',
};

export function JobNode({ id, data, selected }: NodeProps<FlowNode>) {
  const { setNodes } = useReactFlow<FlowNode, FlowEdge>();
  const status: RunStatus = data.status ?? 'idle';
  const configCount = Object.keys(data.config ?? {}).length;
  const isGroup = data.kind === 'group';
  const isExternal = data.kind === 'input' || data.kind === 'output';
  const fieldName =
    typeof data.config.fieldName === 'string' && data.config.fieldName !== ''
      ? data.config.fieldName
      : data.kind === 'input'
        ? 'value'
        : 'output';
  const subtitle = isExternal
    ? `${fieldName} · ${typeof data.config.dataType === 'string' ? data.config.dataType : 'text'}`
    : (data.jobId ?? data.workflowId);

  const patchConfig = (patch: Record<string, unknown>) => {
    setNodes((prev) =>
      prev.map((node) => {
        if (node.id !== id) return node;
        const config = { ...node.data.config };
        for (const [key, value] of Object.entries(patch)) {
          if (value === undefined) delete config[key];
          else config[key] = value;
        }
        return { ...node, data: { ...node.data, config } };
      })
    );
  };

  const setConfigValue = (name: string, value: unknown) => patchConfig({ [name]: value });

  return (
    <div
      className={cn(
        'rounded-xl border bg-card p-3 shadow-sm',
        isGroup ? 'w-[220px]' : 'w-[320px]',
        selected && 'ring-2 ring-ring ring-offset-1'
      )}
    >
      {data.kind !== 'input' && (
        <Handle
          type="target"
          position={Position.Left}
          style={{ width: 10, height: 10, background: '#171717' }}
        />
      )}
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="truncate text-sm font-semibold">{data.title}</div>
          <div className="truncate text-xs text-muted-foreground">{subtitle}</div>
        </div>
        <Badge variant={isGroup ? 'default' : 'secondary'}>{KIND_LABEL[data.kind] ?? '잡'}</Badge>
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

      {isGroup && selected && (
        <p className="mt-3 border-t pt-3 text-xs text-muted-foreground">
          그룹 입력값은 오른쪽 패널에서 설정해요.
        </p>
      )}

      {!isGroup && (
        <div className="mt-3 border-t pt-3">
          <h3 className="mb-2 text-xs font-semibold">입력</h3>
          {data.kind === 'job' ? (
            data.inputSchema ? (
              <JobConfigForm
                jobId={data.jobId}
                inputSchema={data.inputSchema}
                config={data.config}
                onFieldChange={setConfigValue}
                onPatch={patchConfig}
                variant="node"
              />
            ) : (
              <p className="text-xs text-muted-foreground">
                잡 목록을 불러온 뒤 다시 선택해 주세요.
              </p>
            )
          ) : (
            <ExternalNodeForm
              kind={data.kind as 'input' | 'output'}
              config={data.config}
              onFieldChange={setConfigValue}
              variant="node"
            />
          )}
        </div>
      )}

      <div className="mt-3 border-t pt-2.5">
        <h3 className="text-xs font-semibold">출력</h3>
        {data.error ? (
          <p className="mt-1.5 text-xs break-all text-destructive">{data.error}</p>
        ) : data.outputPreview ? (
          <pre className="mt-1.5 line-clamp-4 overflow-hidden rounded-md bg-muted p-1.5 font-mono text-[10px] break-all whitespace-pre-wrap">
            {data.outputPreview}
          </pre>
        ) : (
          <p className="mt-1 text-xs text-muted-foreground">실행하면 결과가 여기에 보여요</p>
        )}
      </div>

      {data.kind !== 'output' && (
        <Handle
          type="source"
          position={Position.Right}
          style={{ width: 10, height: 10, background: '#171717' }}
        />
      )}
    </div>
  );
}
