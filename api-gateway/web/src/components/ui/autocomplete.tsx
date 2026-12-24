import * as React from 'react';
import { Autocomplete as AutocompletePrimitive } from '@base-ui/react/autocomplete';
import { ChevronDownIcon } from 'lucide-react';
import { cn } from '../../lib/utils';

// shadcn(Base UI) Combobox/Autocomplete 스타일. 색상은 게이트웨이 다크 토큰에 맞춘다.
// Autocomplete는 선택이 아닌 자유 입력 + 제안 목록이라, 목록 밖 값도 그대로 쓸 수 있다.
function Autocomplete(props: React.ComponentProps<typeof AutocompletePrimitive.Root>) {
  return <AutocompletePrimitive.Root data-slot="autocomplete" {...props} />;
}

function AutocompleteInput({
  className,
  ...props
}: React.ComponentProps<typeof AutocompletePrimitive.Input>) {
  return (
    <div className="relative w-full">
      <AutocompletePrimitive.Input
        data-slot="autocomplete-input"
        className={cn(
          'h-9 w-full rounded-lg border border-[#32323a] bg-[#17171a] px-3 pr-9 text-[13.5px] text-[#ececf1] outline-none placeholder:text-[#6d6d76] focus:border-[#2f6fed]',
          className
        )}
        {...props}
      />
      <AutocompletePrimitive.Trigger
        tabIndex={-1}
        className="absolute right-2 top-1/2 flex size-6 -translate-y-1/2 items-center justify-center rounded text-[#9a9aa3] outline-none transition hover:text-[#ececf1]"
      >
        <ChevronDownIcon className="size-4" />
      </AutocompletePrimitive.Trigger>
    </div>
  );
}

function AutocompleteContent({
  className,
  children,
  ...props
}: React.ComponentProps<typeof AutocompletePrimitive.Popup>) {
  return (
    <AutocompletePrimitive.Portal>
      <AutocompletePrimitive.Positioner sideOffset={4} className="z-50 outline-none">
        <AutocompletePrimitive.Popup
          data-slot="autocomplete-content"
          className={cn(
            'max-h-64 min-w-[var(--anchor-width)] overflow-hidden rounded-lg border border-[#32323a] bg-[#151518] p-1 shadow-[0_8px_24px_rgba(0,0,0,0.55)] outline-none',
            className
          )}
          {...props}
        >
          {children}
        </AutocompletePrimitive.Popup>
      </AutocompletePrimitive.Positioner>
    </AutocompletePrimitive.Portal>
  );
}

function AutocompleteEmpty({
  className,
  ...props
}: React.ComponentProps<typeof AutocompletePrimitive.Empty>) {
  return (
    <AutocompletePrimitive.Empty
      data-slot="autocomplete-empty"
      className={cn('px-3 py-2 text-[13px] text-[#9a9aa3]', className)}
      {...props}
    />
  );
}

function AutocompleteList({
  className,
  ...props
}: React.ComponentProps<typeof AutocompletePrimitive.List>) {
  return (
    <AutocompletePrimitive.List
      data-slot="autocomplete-list"
      className={cn('max-h-60 overflow-y-auto outline-none', className)}
      {...props}
    />
  );
}

function AutocompleteItem({
  className,
  children,
  ...props
}: React.ComponentProps<typeof AutocompletePrimitive.Item>) {
  return (
    <AutocompletePrimitive.Item
      data-slot="autocomplete-item"
      className={cn(
        'relative flex cursor-default select-none items-center gap-2 rounded-md py-1.5 pl-2.5 pr-8 text-[13.5px] text-[#c9c9d1] outline-none data-highlighted:bg-[#232329] data-highlighted:text-[#ececf1]',
        className
      )}
      {...props}
    >
      {children}
    </AutocompletePrimitive.Item>
  );
}

export {
  Autocomplete,
  AutocompleteContent,
  AutocompleteEmpty,
  AutocompleteInput,
  AutocompleteItem,
  AutocompleteList,
};
