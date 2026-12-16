import { Handle, Position, type NodeProps } from '@xyflow/react';
import { Loader2 } from 'lucide-react';
import type { FlowNode, RunStatus } from '../types';
import { Badge } from './ui/badge';
import { cn } from '../lib/utils';

const STATUS_LABEL: Record<RunStatus, string> = {
  idle: '대기',
  running: '실행 중',
  success: '완료',
  error: '실패',
};

export function JobNode({ data, selected }: NodeProps<FlowNode>) {
  const status: RunStatus = data.status ?? 'idle';
  const configCount = Object.keys(data.config ?? {}).length;
  const isGroup = data.kind === 'group';

  return (
    <div
      className={cn(
        'w-[220px] rounded-xl border bg-card p-3 shadow-sm',
        selected && 'ring-2 ring-ring ring-offset-1'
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
