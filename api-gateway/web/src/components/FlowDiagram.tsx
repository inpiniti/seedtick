import { memo, useMemo, useState } from 'react';
import {
  Background,
  BackgroundVariant,
  Controls,
  Handle,
  Position,
  ReactFlow,
  type Edge,
  type Node,
  type NodeProps,
} from '@xyflow/react';
import { Bot, Check, Database, Globe, Settings, Workflow, type LucideIcon } from 'lucide-react';
import type { JobCatalogEntry, JobFlowStep, JobFlowStepKind } from '../types';

const KIND_META: Record<JobFlowStepKind, { label: string; color: string; Icon: LucideIcon }> = {
  client: { label: '클라이언트', color: '#6ea8ff', Icon: Globe },
  process: { label: '게이트웨이 처리', color: '#9a9aa3', Icon: Settings },
  llm: { label: 'AI 게이트웨이 호출', color: '#3ecf8e', Icon: Bot },
  external: { label: '외부 데이터', color: '#f5c451', Icon: Database },
  output: { label: '응답', color: '#ececf1', Icon: Check },
};

type FlowNodeData = {
  step: JobFlowStep;
  index: number;
} & Record<string, unknown>;

type FlowNode = Node<FlowNodeData, 'flowStep'>;

const FlowStepNode = memo(function FlowStepNode({ data, selected }: NodeProps<FlowNode>) {
  const meta = KIND_META[data.step.kind];
  const Icon = meta.Icon;
  return (
    <div
      className={`w-[212px] rounded-[12px] border bg-[#151518] px-3.5 py-3 transition ${
        selected
          ? 'border-[#2f6fed] shadow-[0_0_0_3px_rgba(47,111,237,0.28)]'
          : 'border-[#32323a] hover:border-[#4a4a52]'
      }`}
    >
      <Handle
        type="target"
        position={Position.Left}
        className="!h-[9px] !w-[9px] !border-2 !border-solid !border-[#6d6d76] !bg-[#151518]"
      />
      <div className="flex items-center gap-2">
        <span
          className="flex size-8 shrink-0 items-center justify-center rounded-[9px]"
          style={{ backgroundColor: `${meta.color}1f`, color: meta.color }}
        >
          <Icon className="size-4" />
        </span>
        <div className="min-w-0">
          <p className="truncate text-[13px] font-bold leading-tight text-[#ececf1]">{data.step.label}</p>
          <p className="truncate text-[11px] leading-tight" style={{ color: meta.color }}>
            {meta.label}
          </p>
        </div>
        <span className="ml-auto shrink-0 text-[11px] font-bold text-[#6d6d76]">{data.index + 1}</span>
      </div>
      {data.step.sublabel && (
        <p className="mt-2 truncate font-mono text-[11px] text-[#9a9aa3]">{data.step.sublabel}</p>
      )}
      <Handle
        type="source"
        position={Position.Right}
        className="!h-[9px] !w-[9px] !border-2 !border-solid !border-[#6d6d76] !bg-[#151518]"
      />
    </div>
  );
});

const nodeTypes = { flowStep: FlowStepNode };

const COLUMN_GAP = 300;
const ROW_GAP = 150;
const MAX_COLUMN_ROWS = 3;

/**
 * 흐름 단계 배치.
 * LLM 단계가 있으면 그 단계를 가운데에 두고 앞 단계는 왼쪽 열, 뒤 단계는 오른쪽 열에 쌓는다 (n8n식 구성).
 * LLM 단계가 없으면 한 줄로 배치한다.
 */
function layoutSteps(steps: JobFlowStep[]): Array<{ step: JobFlowStep; index: number; x: number; y: number }> {
  const llmIndex = steps.findIndex((s) => s.kind === 'llm' || s.kind === 'external');
  if (llmIndex >= 0) {
    const left = steps.slice(0, llmIndex);
    const right = steps.slice(llmIndex + 1);
    if (left.length <= MAX_COLUMN_ROWS && right.length <= MAX_COLUMN_ROWS) {
      const rows = Math.max(left.length, right.length, 1);
      const centerY = ((rows - 1) * ROW_GAP) / 2;
      const positions = new Map<string, { x: number; y: number }>();
      const llmStep = steps[llmIndex];
      if (llmStep) positions.set(llmStep.id, { x: COLUMN_GAP, y: centerY });
      left.forEach((step, i) => positions.set(step.id, { x: 0, y: i * ROW_GAP }));
      right.forEach((step, i) => positions.set(step.id, { x: COLUMN_GAP * 2, y: i * ROW_GAP }));
      return steps.map((step, index) => {
        const pos = positions.get(step.id) ?? { x: index * COLUMN_GAP, y: 0 };
        return { step, index, x: pos.x, y: pos.y };
      });
    }
  }
  return steps.map((step, index) => ({ step, index, x: index * COLUMN_GAP, y: 0 }));
}

export default function FlowDiagram({ entry }: { entry: JobCatalogEntry }) {
  const steps = entry.flow;
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const selectedStep =
    steps.find((s) => s.id === selectedId) ??
    steps.find((s) => s.kind === 'llm' || s.kind === 'external') ??
    steps[0];

  const laidOut = useMemo(() => layoutSteps(steps), [steps]);

  const nodes: FlowNode[] = useMemo(
    () =>
      laidOut.map(({ step, index, x, y }) => ({
        id: step.id,
        type: 'flowStep',
        position: { x, y },
        selected: selectedStep?.id === step.id,
        data: { step, index },
      })),
    [laidOut, selectedStep]
  );

  const edges: Edge[] = useMemo(
    () =>
      laidOut.slice(0, -1).flatMap((current, i) => {
        const next = laidOut[i + 1];
        if (!next) return [];
        const active = selectedStep?.id === current.step.id || selectedStep?.id === next.step.id;
        return [
          {
            id: `${current.step.id}->${next.step.id}`,
            source: current.step.id,
            target: next.step.id,
            animated: active,
            style: {
              stroke: active ? '#2f6fed' : '#3a3a42',
              strokeWidth: active ? 2 : 1.5,
            },
          },
        ];
      }),
    [laidOut, selectedStep]
  );

  return (
    <section className="rounded-[10px] border border-[#26262b] bg-[#101012]">
      <div className="flex items-center gap-2 border-b border-[#26262b] px-4 py-3">
        <Workflow className="size-4 text-[#6ea8ff]" />
        <h3 className="text-sm font-bold text-[#ececf1]">로직 흐름</h3>
        <span className="ml-auto text-xs text-[#6d6d76]">노드를 클릭하면 단계 설명이 아래에 나타나요</span>
      </div>

      <div className="h-[340px] w-full">
        <ReactFlow
          key={entry.id}
          nodes={nodes}
          edges={edges}
          nodeTypes={nodeTypes}
          colorMode="dark"
          fitView
          fitViewOptions={{ padding: 0.18 }}
          minZoom={0.4}
          maxZoom={1.3}
          nodesDraggable={false}
          nodesConnectable={false}
          elementsSelectable
          deleteKeyCode={null}
          panOnDrag
          zoomOnScroll={false}
          preventScrolling={false}
          onNodeClick={(_, node) => setSelectedId(node.id)}
          proOptions={{ hideAttribution: false }}
        >
          <Background variant={BackgroundVariant.Dots} gap={18} size={1} color="#26262b" />
          <Controls showInteractive={false} position="bottom-left" />
        </ReactFlow>
      </div>

      {selectedStep && (
        <div className="border-t border-[#26262b] bg-[#151518] px-4 py-3">
          <p className="flex flex-wrap items-center gap-2 text-sm">
            <span className="font-bold text-[#ececf1]">
              {steps.findIndex((s) => s.id === selectedStep.id) + 1}. {selectedStep.label}
            </span>
            <span style={{ color: KIND_META[selectedStep.kind].color }} className="text-xs font-semibold">
              {KIND_META[selectedStep.kind].label}
            </span>
            {selectedStep.sublabel && (
              <span className="font-mono text-xs text-[#9a9aa3]">{selectedStep.sublabel}</span>
            )}
          </p>
          {selectedStep.description && (
            <p className="mt-1 text-sm leading-relaxed text-[#9a9aa3]">{selectedStep.description}</p>
          )}
        </div>
      )}

      <ol className="divide-y divide-[#1c1c20] border-t border-[#26262b]">
        {steps.map((step, index) => {
          const active = selectedStep?.id === step.id;
          return (
            <li key={step.id}>
              <button
                type="button"
                onClick={() => setSelectedId(step.id)}
                aria-current={active ? 'true' : undefined}
                className={`flex w-full items-baseline gap-2.5 px-4 py-2.5 text-left text-sm transition focus-visible:outline-2 focus-visible:outline-[#2f6fed] ${
                  active ? 'bg-[#232329]' : 'hover:bg-[#1c1c20]'
                }`}
              >
                <span className={`shrink-0 font-bold ${active ? 'text-[#6ea8ff]' : 'text-[#6d6d76]'}`}>
                  {index + 1}
                </span>
                <span className={`shrink-0 font-semibold ${active ? 'text-[#ececf1]' : 'text-[#c9c9d1]'}`}>
                  {step.label}
                </span>
                {step.description && (
                  <span className="min-w-0 truncate text-[#9a9aa3]">{step.description}</span>
                )}
              </button>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
