import {
  createContext,
  useContext,
  useEffect,
  useId,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import {
  configProvider,
  effortLabel,
  findModel,
  matchesInputType,
  modalityLabel,
  modelEfforts,
  modelInputTypeOptions,
  modelInputModalities,
  modelOutputModalities,
  modelSupportsReasoning,
  modelSupportsTools,
  modelsForJob,
  normalizeEffort,
  patchForModelChange,
  type ModelInputTypeFilter,
} from '../modelLogic';
import type { GatewayModel, JobCatalogEntry, SchemaProp } from '../types';
import { cn } from '../lib/utils';
import { Button } from './ui/button';
import {
  Combobox,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
} from './ui/combobox';
import { Input } from './ui/input';
import { Label } from './ui/label';
import { RadioGroup, RadioGroupItem } from './ui/radio-group';
import { Switch } from './ui/switch';
import { Textarea } from './ui/textarea';

/**
 * 잡 입력 폼 (노드 인라인 + 오른쪽 패널 공용).
 * - boolean은 Switch, 노력도는 RadioGroup, 모델은 유형 필터 + Combobox로 고른다.
 * - 선택한 모델 메타에 따라 노력도/도구/이미지 필드의 표시가 달라진다.
 * - 스크롤 컨테이너를 만들지 않는다 (노드가 내용만큼 커진다).
 */

export interface ModelCatalogState {
  models: GatewayModel[];
  status: 'loading' | 'ready' | 'error';
}

export const ModelCatalogContext = createContext<ModelCatalogState>({
  models: [],
  status: 'loading',
});

export function useModelCatalog(): ModelCatalogState {
  return useContext(ModelCatalogContext);
}

const LONG_FIELDS = ['prompt', 'system', 'text', 'instructions', 'input'];

const SELECT_CLASS =
  'flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-xs outline-none focus-visible:border-ring focus-visible:ring-ring/50 focus-visible:ring-[3px] disabled:cursor-not-allowed disabled:opacity-50 dark:bg-input/30';
const NODE_SELECT_CLASS =
  'flex h-8 w-full rounded-md border border-input bg-transparent px-2 py-1 text-xs shadow-xs outline-none focus-visible:border-ring focus-visible:ring-ring/50 focus-visible:ring-[3px] disabled:cursor-not-allowed disabled:opacity-50';

const FIELD_HELP: Record<string, string> = {
  provider:
    '호출할 제공사예요. OrcaRouter를 고르면 그쪽 모델 목록에서 골라요. 바꾸면 선택한 모델이 초기화돼요.',
  model: '유형을 먼저 고르고 모델을 검색해 골라요. 비워 두면 게이트웨이가 자동 선택해요.',
  tools:
    '모델이 직접 호출할 수 있는 함수 정의예요. 도구 호출을 지원하는 모델에서만 쓸 수 있어요.',
  dataCollection:
    '제공자가 내 요청·응답을 학습/보관해도 되는지예요. 거부하면 쓸 수 없는 모델이 생길 수 있어요.',
  zdr: 'ZDR(Zero Data Retention)이에요. 켜면 제공사에 요청·응답을 보관하지 말라고 요청해요.',
  extra:
    '추가 JSON을 업스트림 요청 본문에 그대로 병합해요. prompt/model 같은 핵심 필드는 덮어쓰지 않아요.',
  stream: '켜면 스트리밍 응답을 끝까지 합산해 text 하나로 돌려줘요.',
  imageUrl: '첨부할 이미지 주소예요. 프롬프트와 함께 모델에 보내요.',
  imageBase64: '첨부할 이미지를 base64로 넣어요. data URL도 허용해요.',
  images: '첨부할 이미지 주소 목록이에요.',
  messages: 'messages를 넣으면 prompt 대신 이 대화 기록을 써요.',
};

const EXAMPLE_TOOLS = JSON.stringify(
  [
    {
      type: 'function',
      function: {
        name: 'get_current_time',
        description: '현재 날짜와 시간을 돌려줘요',
        parameters: { type: 'object', properties: {} },
      },
    },
  ],
  null,
  2
);

type FormVariant = 'node' | 'panel';

interface JobConfigFormProps {
  jobId?: string;
  inputSchema: JobCatalogEntry['inputSchema'];
  config: Record<string, unknown>;
  onFieldChange: (name: string, value: unknown) => void;
  onPatch: (patch: Record<string, unknown>) => void;
  variant: FormVariant;
}

function jsonText(value: unknown): string {
  if (typeof value === 'string') return value;
  if (value == null) return '';
  return JSON.stringify(value, null, 2);
}

function modalitySummary(model: GatewayModel): string {
  const inputs = modelInputModalities(model)
    .map((m) => modalityLabel(m))
    .join('+');
  const outputs = modelOutputModalities(model)
    .map((m) => modalityLabel(m))
    .join('+');
  return `${inputs} 입력 → ${outputs} 출력`;
}

function ModelField({
  jobId,
  config,
  onPatch,
  variant,
}: {
  jobId?: string;
  config: Record<string, unknown>;
  onPatch: (patch: Record<string, unknown>) => void;
  variant: FormVariant;
}) {
  const { models, status } = useModelCatalog();
  const [typeFilter, setTypeFilter] = useState<ModelInputTypeFilter>('all');
  const currentId = typeof config.model === 'string' ? config.model : undefined;

  const provider = configProvider(config);
  const jobModels = useMemo(
    () => modelsForJob(jobId, models, provider),
    [jobId, models, provider]
  );
  const typeOptions = useMemo(() => modelInputTypeOptions(jobModels), [jobModels]);
  const filtered = useMemo(
    () => jobModels.filter((model) => matchesInputType(model, typeFilter)),
    [jobModels, typeFilter]
  );

  // 선택한 모델(목록에 없어도 표시되게 가짜 항목을 만들어 보여준다)
  const selected = useMemo<GatewayModel | null>(() => {
    if (!currentId) return null;
    const found = findModel(models, currentId, provider);
    if (found) return found;
    return {
      id: currentId,
      name: currentId,
      inputModalities: ['text'],
      outputModalities: ['text'],
    };
  }, [models, currentId, provider]);

  const items = useMemo(() => {
    if (!selected || filtered.some((model) => model.id === selected.id)) return filtered;
    return [selected, ...filtered];
  }, [filtered, selected]);

  const selectModel = (model: GatewayModel) => {
    onPatch({ model: model.id, ...patchForModelChange(config, model) });
  };

  const isCompact = variant === 'node';
  const selectClass = isCompact ? NODE_SELECT_CLASS : SELECT_CLASS;

  return (
    <div className="space-y-1.5">
      <span className={isCompact ? 'text-xs font-medium' : 'text-sm font-medium'}>
        모델
      </span>
      <p className="text-xs text-muted-foreground">{FIELD_HELP.model}</p>

      {status === 'loading' && models.length === 0 ? (
        <Input
          disabled
          className={isCompact ? 'h-8 text-xs' : 'h-9 text-sm'}
          placeholder="모델 목록을 불러오고 있어요"
        />
      ) : status === 'error' || models.length === 0 ? (
        <div className="space-y-1">
          <Input
            className={isCompact ? 'h-8 text-xs' : undefined}
            placeholder="모델 ID를 직접 입력해요"
            value={currentId ?? ''}
            onChange={(e) =>
              onPatch({
                model: e.target.value === '' ? undefined : e.target.value,
              })
            }
          />
          <p className="text-xs text-muted-foreground">
            모델 목록을 불러오지 못했어요. 모델 ID를 직접 입력해 주세요.
          </p>
        </div>
      ) : (
        <div className="space-y-1.5">
          <select
            aria-label="모델 유형"
            className={selectClass}
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value as ModelInputTypeFilter)}
          >
            {typeOptions.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label} ({option.count})
              </option>
            ))}
          </select>
          <Combobox
            items={items}
            value={selected}
            itemToStringLabel={(model) => model.name}
            itemToStringValue={(model) => model.id}
            isItemEqualToValue={(a, b) => a.id === b.id}
            onValueChange={(model) => {
              if (model) selectModel(model);
            }}
          >
            <ComboboxInput placeholder="모델을 검색해 고르세요" />
            <ComboboxContent>
              <ComboboxEmpty>조건에 맞는 모델이 없어요</ComboboxEmpty>
              <ComboboxList>
                {(model: GatewayModel) => (
                  <ComboboxItem key={model.id} value={model}>
                    <span className="min-w-0">
                      <span className="block truncate font-medium">{model.name}</span>
                      <span className="block truncate text-xs text-muted-foreground">
                        {model.id} · {modalitySummary(model)}
                      </span>
                    </span>
                  </ComboboxItem>
                )}
              </ComboboxList>
            </ComboboxContent>
          </Combobox>
          {selected && !models.some((model) => model.id === selected.id) && (
            <p className="text-xs text-muted-foreground">
              목록에 없는 모델 ID예요. 그대로 실행에 써요.
            </p>
          )}
        </div>
      )}
    </div>
  );
}

function EffortField({
  prop,
  required,
  model,
  value,
  onChange,
  variant,
}: {
  prop: SchemaProp;
  required: boolean;
  model: GatewayModel | undefined;
  value: unknown;
  onChange: (value: unknown) => void;
  variant: FormVariant;
}) {
  const uid = useId().replace(/:/g, '');
  const efforts = modelEfforts(model);
  const current = normalizeEffort(value) ?? '';
  const help =
    variant === 'panel' && prop.description
      ? prop.description
      : '추론(thinking) 노력도예요. 높을수록 오래 생각하지만 느려요.';

  return (
    <div className={cn('space-y-1.5', !modelSupportsReasoning(model) && 'opacity-60')}>
      <span className={variant === 'node' ? 'text-xs font-medium' : 'text-sm font-medium'}>
        노력도{required && <span className="text-destructive"> *</span>}
      </span>
      <p className="text-xs text-muted-foreground">{help}</p>
      {!modelSupportsReasoning(model) ? (
        <p className="rounded-md bg-muted/60 px-2 py-1.5 text-xs text-muted-foreground">
          이 모델은 추론(thinking)을 지원하지 않아요. (비활성화됨)
        </p>
      ) : (
        <div className="space-y-1.5">
          <RadioGroup
            value={current}
            onValueChange={(next) => onChange(next)}
            className={variant === 'node' ? 'grid-cols-2 gap-1.5' : 'grid-cols-3 gap-1.5'}
            aria-label="노력도"
          >
            {efforts.map((effort) => {
              const itemId = `${uid}-effort-${effort}`;
              return (
                <div key={effort} className="flex items-center gap-2">
                  <RadioGroupItem id={itemId} value={effort} />
                  <Label htmlFor={itemId} className="cursor-pointer text-xs font-normal">
                    {effortLabel(effort)}
                    <span className="text-muted-foreground"> ({effort})</span>
                  </Label>
                </div>
              );
            })}
          </RadioGroup>
          {current && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-6 px-1.5 text-xs text-muted-foreground"
              onClick={() => onChange(undefined)}
            >
              노력도 지우기
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

export function JobConfigForm({
  jobId,
  inputSchema,
  config,
  onFieldChange,
  onPatch,
  variant,
}: JobConfigFormProps) {
  const { models } = useModelCatalog();
  const props = inputSchema.properties ?? {};
  const required = inputSchema.required ?? [];
  const isCompact = variant === 'node';
  const compactClass = isCompact ? 'h-8 text-xs' : undefined;
  // 노드 안 긴 글 입력칸은 줌아웃해도 읽히도록 키우지 않고 글자 크기만 확보한다.
  const textareaClass = isCompact ? 'text-sm leading-5' : undefined;

  const currentModelId = typeof config.model === 'string' ? config.model : undefined;
  const selectedModel = currentModelId
    ? findModel(models, currentModelId, configProvider(config))
    : undefined;
  const supportsTools = modelSupportsTools(selectedModel);
  const modelInputs = selectedModel ? modelInputModalities(selectedModel) : undefined;

  // 저장된 설정에 모델이 못 받는 값이 남아 있으면 한 번 정리해 비활성화 상태와 맞춘다.
  useEffect(() => {
    if (!currentModelId) return;
    const model = findModel(models, currentModelId, configProvider(config));
    if (!model) return;
    const patch = patchForModelChange(config, model);
    if (Object.keys(patch).length > 0) onPatch(patch);
  }, [currentModelId, models, config, onPatch]);

  const isImageField = (name: string) =>
    name === 'imageUrl' || name === 'imageBase64' || name === 'imageMimeType' || name === 'images';

  const renderField = (name: string, prop: SchemaProp) => {
    const value = config[name];
    const isRequired = required.includes(name);
    // 모든 필드에 설명을 보여준다. 핵심 필드는 짧은 도움말을, 나머지는 스키마 설명을 쓴다.
    const help = FIELD_HELP[name] ?? prop.description;

    const label = (
      <span className={isCompact ? 'text-xs font-medium' : 'text-sm font-medium'}>
        {name}
        {isRequired && <span className="text-destructive"> *</span>}
      </span>
    );

    // 모델은 전용 선택기로 대체한다 (모델 유형 필터 + Combobox).
    if (name === 'model') {
      return <ModelField key={name} jobId={jobId} config={config} onPatch={onPatch} variant={variant} />;
    }

    // 노력도는 모델 메타에 따라 달라지는 RadioGroup으로 대체한다.
    if (name === 'reasoningEffort') {
      return (
        <EffortField
          key={name}
          prop={prop}
          required={isRequired}
          model={selectedModel}
          value={value}
          onChange={(next) => onFieldChange(name, next)}
          variant={variant}
        />
      );
    }

    // 이미지 필드는 선택한 모델이 이미지를 못 받으면 숨기지 않고 비활성화로 보여준다.
    if (isImageField(name) && modelInputs && !modelInputs.includes('image')) {
      return (
        <div key={name} className="space-y-1.5 opacity-60">
          {label}
          <p className="text-xs text-muted-foreground">
            이 모델은 이미지 입력을 지원하지 않아요. (비활성화됨)
          </p>
          {name === 'images' ? (
            <Textarea
              disabled
              rows={isCompact ? 2 : 3}
              className={cn('font-mono', textareaClass)}
              value={jsonText(value)}
            />
          ) : (
            <Input
              disabled
              className={compactClass}
              value={value == null ? '' : String(value)}
            />
          )}
        </div>
      );
    }

    let control: ReactNode = null;

    if (name === 'tools') {
      if (!supportsTools) {
        return (
          <div key={name} className="space-y-1.5 opacity-60">
            {label}
            <p className="text-xs text-muted-foreground">
              이 모델은 도구 호출을 지원하지 않아요. (비활성화됨)
            </p>
            <Textarea
              disabled
              rows={isCompact ? 2 : 3}
              className={cn('font-mono', textareaClass)}
              placeholder="JSON 배열 (tools 정의)"
              value={jsonText(value)}
            />
            {(value !== undefined && value !== '') || config.toolChoice !== undefined ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-7 px-2 text-xs"
                onClick={() => onPatch({ tools: undefined, toolChoice: undefined })}
              >
                도구 설정 지우기
              </Button>
            ) : null}
          </div>
        );
      }
      control = (
        <div className="space-y-1.5">
          <Textarea
            rows={isCompact ? 2 : 3}
            className={cn('font-mono', textareaClass)}
            placeholder="JSON 배열 (tools 정의)"
            value={jsonText(value)}
            onChange={(e) => onFieldChange(name, e.target.value === '' ? undefined : e.target.value)}
          />
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-7 px-2 text-xs"
            onClick={() => onFieldChange(name, EXAMPLE_TOOLS)}
          >
            예시 도구 넣기
          </Button>
        </div>
      );
    } else if (prop.type === 'boolean') {
      control = (
        <div className="flex items-center justify-between gap-3">
          <span className="min-w-0">
            <span className="block text-xs text-muted-foreground">
              {value === true || value === 'true' ? '켜져 있어요' : '꺼져 있어요'}
            </span>
          </span>
          <Switch
            checked={value === true || value === 'true'}
            onCheckedChange={(checked) => onFieldChange(name, checked)}
            aria-label={name}
          />
        </div>
      );
    } else if (name === 'provider' && Array.isArray(prop.enum)) {
      const uid = `${name}-${variant}`;
      control = (
        <RadioGroup
          value={configProvider(config)}
          onValueChange={(next) =>
            onPatch({
              provider: next === 'reportist' ? undefined : next,
              model: undefined,
              tools: undefined,
              toolChoice: undefined,
            })
          }
          className="grid-cols-2 gap-1.5"
          aria-label={name}
        >
          {prop.enum.map((option) => {
            const itemId = `${uid}-${option}`;
            return (
              <div key={option} className="flex items-center gap-2">
                <RadioGroupItem id={itemId} value={option} />
                <Label htmlFor={itemId} className="cursor-pointer text-xs font-normal">
                  {option === 'orcarouter' ? 'OrcaRouter' : 'Reportist 게이트웨이'}
                </Label>
              </div>
            );
          })}
        </RadioGroup>
      );
    } else if (name === 'dataCollection' && Array.isArray(prop.enum)) {
      const uid = `${name}-${variant}`;
      control = (
        <RadioGroup
          value={typeof value === 'string' ? value : ''}
          onValueChange={(next) => onFieldChange(name, next)}
          className="grid-cols-2 gap-1.5"
          aria-label={name}
        >
          {prop.enum.map((option) => {
            const itemId = `${uid}-${option}`;
            return (
              <div key={option} className="flex items-center gap-2">
                <RadioGroupItem id={itemId} value={option} />
                <Label htmlFor={itemId} className="cursor-pointer text-xs font-normal">
                  {option === 'allow' ? '허용 (allow)' : '거부 (deny)'}
                </Label>
              </div>
            );
          })}
        </RadioGroup>
      );
    } else if (Array.isArray(prop.enum) && prop.enum.length > 0) {
      control = (
        <select
          className={isCompact ? NODE_SELECT_CLASS : SELECT_CLASS}
          value={value == null ? '' : String(value)}
          onChange={(e) => onFieldChange(name, e.target.value === '' ? undefined : e.target.value)}
        >
          <option value="">선택 안 함</option>
          {prop.enum.map((option) => (
            <option key={option} value={option}>
              {option}
            </option>
          ))}
        </select>
      );
    } else if (prop.type === 'number' || prop.type === 'integer') {
      control = (
        <Input
          type="number"
          step={prop.type === 'integer' ? '1' : 'any'}
          className={compactClass}
          value={value == null ? '' : String(value)}
          onChange={(e) => onFieldChange(name, e.target.value === '' ? undefined : e.target.value)}
        />
      );
    } else if (prop.type === 'array' || prop.type === 'object') {
      control = (
        <Textarea
          rows={isCompact ? 2 : 3}
          className={cn('font-mono', textareaClass)}
          placeholder={prop.type === 'array' ? 'JSON 배열' : 'JSON 객체'}
          value={jsonText(value)}
          onChange={(e) => onFieldChange(name, e.target.value === '' ? undefined : e.target.value)}
        />
      );
    } else if (LONG_FIELDS.includes(name)) {
      control = (
        <Textarea
          rows={isCompact ? 2 : 4}
          className={textareaClass}
          value={value == null ? '' : String(value)}
          onChange={(e) => onFieldChange(name, e.target.value === '' ? undefined : e.target.value)}
        />
      );
    } else {
      control = (
        <Input
          className={compactClass}
          value={value == null ? '' : String(value)}
          onChange={(e) => onFieldChange(name, e.target.value === '' ? undefined : e.target.value)}
        />
      );
    }

    return (
      <div key={name} className="space-y-1.5" title={prop.description}>
        {label}
        {help && <p className="text-xs text-muted-foreground">{help}</p>}
        {control}
      </div>
    );
  };

  const entries = Object.entries(props);
  const hasModel = 'model' in props;
  const rest = entries.filter(([name]) => name !== 'model');

  return (
    <div
      className={cn('nodrag nopan space-y-3', variant === 'panel' && 'space-y-4')}
      onWheel={(e) => e.stopPropagation()}
    >
      {entries.length === 0 ? (
        <p className="text-xs text-muted-foreground">입력 항목이 없는 잡이에요.</p>
      ) : (
        <>
          {hasModel && props.model && renderField('model', props.model)}
          {rest.map(([name, prop]) => renderField(name, prop))}
        </>
      )}
    </div>
  );
}
