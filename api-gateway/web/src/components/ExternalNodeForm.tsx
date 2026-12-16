import { useRef } from 'react';
import type { ExternalDataType } from '../types';
import { cn } from '../lib/utils';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { Switch } from './ui/switch';
import { Textarea } from './ui/textarea';

/**
 * 외부 입력/출력 노드 설정 폼.
 * - 입력 노드: 필드명 + 데이터 종류(텍스트/이미지/영상/오디오/JSON) + 기본값.
 *   실행 시 워크플로 입력 JSON의 같은 필드명이 있으면 그 값을 쓰고, 없으면 기본값을 쓴다.
 *   "여러 개 받기"를 켜면 기본값을 줄 단위 목록으로 보고 배열(values)로 넘긴다 (이미지 여러 장 등).
 *   미디어 종류에서는 파일 선택으로 data URL을 채울 수 있다.
 * - 출력 노드: 필드명 + 데이터 종류. 들어온 값을 그 필드명으로 최종 결과에 담는다.
 */

export const EXTERNAL_DATA_TYPES: Array<{ value: ExternalDataType; label: string }> = [
  { value: 'text', label: '텍스트' },
  { value: 'image', label: '이미지' },
  { value: 'video', label: '영상' },
  { value: 'audio', label: '오디오' },
  { value: 'json', label: 'JSON' },
];

const SELECT_CLASS =
  'flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-xs outline-none focus-visible:border-ring focus-visible:ring-ring/50 focus-visible:ring-[3px] disabled:cursor-not-allowed disabled:opacity-50 dark:bg-input/30';
const NODE_SELECT_CLASS =
  'flex h-8 w-full rounded-md border border-input bg-transparent px-2 py-1 text-xs shadow-xs outline-none focus-visible:border-ring focus-visible:ring-ring/50 focus-visible:ring-[3px] disabled:cursor-not-allowed disabled:opacity-50';

const VALUE_PLACEHOLDERS: Record<string, string> = {
  text: '직접 입력할 텍스트 (비워 두면 실행 입력에서 가져와요)',
  image: '이미지 주소(URL) 또는 data URL (비워 두면 실행 입력에서 가져와요)',
  video: '영상 주소(URL) 또는 data URL (비워 두면 실행 입력에서 가져와요)',
  audio: '오디오 주소(URL) 또는 data URL (비워 두면 실행 입력에서 가져와요)',
  json: 'JSON 값 (비워 두면 실행 입력에서 가져와요)',
};

interface ExternalNodeFormProps {
  kind: 'input' | 'output';
  config: Record<string, unknown>;
  onFieldChange: (name: string, value: unknown) => void;
  variant: 'node' | 'panel';
}

export function ExternalNodeForm({ kind, config, onFieldChange, variant }: ExternalNodeFormProps) {
  const isCompact = variant === 'node';
  const labelClass = isCompact ? 'text-xs font-medium' : 'text-sm font-medium';
  const inputClass = isCompact ? 'h-8 text-xs' : undefined;
  const fieldName = typeof config.fieldName === 'string' ? config.fieldName : '';
  const dataType = typeof config.dataType === 'string' ? config.dataType : 'text';
  const value = typeof config.value === 'string' ? config.value : '';
  const multiple = config.multiple === true || config.multiple === 'true';
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const lineCount = value
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '').length;
  const isMediaType = dataType === 'image' || dataType === 'video' || dataType === 'audio';

  const appendFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const dataUrls = await Promise.all(
      [...files].map(
        (file) =>
          new Promise<string>((resolve) => {
            const reader = new FileReader();
            reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
            reader.onerror = () => resolve('');
            reader.readAsDataURL(file);
          })
      )
    );
    const clean = dataUrls.filter((url) => url !== '');
    if (clean.length === 0) return;
    if (!multiple) {
      onFieldChange('value', clean[0]);
      return;
    }
    const existing = value
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line !== '');
    onFieldChange('value', [...existing, ...clean].join('\n'));
  };

  return (
    <div
      className={cn('nodrag nopan space-y-3', variant === 'panel' && 'space-y-4')}
      onWheel={(e) => e.stopPropagation()}
    >
      <div className="space-y-1.5">
        <span className={labelClass}>필드명</span>
        <p className="text-xs text-muted-foreground">
          {kind === 'input'
            ? '실행 입력 JSON에서 이 이름으로 값을 받아요. 연결하면 이 이름으로 다음 노드에 넘겨요.'
            : '들어온 값을 최종 결과에 이 이름으로 담아요.'}
        </p>
        <Input
          className={inputClass}
          placeholder={kind === 'input' ? '예: imageUrl, prompt' : '예: result, answer'}
          value={fieldName}
          onChange={(e) => onFieldChange('fieldName', e.target.value === '' ? undefined : e.target.value)}
        />
      </div>

      <div className="space-y-1.5">
        <span className={labelClass}>데이터 종류</span>
        <p className="text-xs text-muted-foreground">
          {kind === 'input'
            ? '받을 값의 종류예요. 무엇을 넘길지 표시해 두는 용도이며 값은 그대로 전달해요.'
            : '넘겨받을 값의 종류예요. 무엇을 보낼지 표시해 두는 용도예요.'}
        </p>
        <select
          className={isCompact ? NODE_SELECT_CLASS : SELECT_CLASS}
          value={dataType}
          onChange={(e) => onFieldChange('dataType', e.target.value)}
        >
          {EXTERNAL_DATA_TYPES.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label} ({option.value})
            </option>
          ))}
        </select>
      </div>

      {kind === 'input' && (
        <>
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-3">
              <span className={labelClass}>여러 개 받기</span>
              <Switch
                checked={multiple}
                onCheckedChange={(checked) => onFieldChange('multiple', checked)}
                aria-label="여러 개 받기"
              />
            </div>
            <p className="text-xs text-muted-foreground">
              켜면 기본값을 한 줄에 하나씩 적은 목록으로 넘겨요. 이미지 여러 장을 받을 때 켜요.
              실행 입력에 같은 필드명의 배열이 있으면 그 배열을 그대로 써요.
            </p>
          </div>

          <div className="space-y-1.5">
            <span className={labelClass}>기본값</span>
            <p className="text-xs text-muted-foreground">
              실행 입력에 같은 필드명이 없을 때 쓸 값이에요. 이미지·영상은 주소(URL)나 data URL을 넣는
              경우가 많아요.
              {multiple ? ' 여러 개 받기는 한 줄에 하나씩 입력해요.' : ''}
            </p>
            <Textarea
              rows={isCompact ? 2 : 3}
              className={isCompact ? 'text-sm leading-5' : undefined}
              placeholder={
                multiple
                  ? `한 줄에 하나씩 입력해요\n${VALUE_PLACEHOLDERS[dataType] ?? VALUE_PLACEHOLDERS.text}`
                  : (VALUE_PLACEHOLDERS[dataType] ?? VALUE_PLACEHOLDERS.text)
              }
              value={value}
              onChange={(e) => onFieldChange('value', e.target.value === '' ? undefined : e.target.value)}
            />
            {multiple && lineCount > 0 && (
              <p className="text-xs text-muted-foreground">현재 {lineCount}개가 들어 있어요</p>
            )}
            {isMediaType && (
              <div>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept={`${dataType}/*`}
                  multiple={multiple}
                  className="hidden"
                  onChange={(e) => {
                    void appendFiles(e.target.files);
                    e.target.value = '';
                  }}
                />
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-7 px-2 text-xs"
                  onClick={() => fileInputRef.current?.click()}
                >
                  파일에서 고르기{multiple ? ' (여러 개 가능)' : ''}
                </Button>
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}
