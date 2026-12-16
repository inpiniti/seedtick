import * as React from 'react';
import { cn } from '../../lib/utils';

/**
 * 준제어(sem-controlled) input.
 * 완전 제어 방식은 한글 IME 조합 중 리렌더가 일어나면 조합 중인 글자가 사라질 수 있어,
 * DOM은 uncontrolled로 두고 부모가 외부 이유로 값을 바꿀 때만 반영한다. (Textarea와 같은 규칙)
 */
function Input({
  className,
  type,
  onChange,
  value,
  ref: forwardedRef,
  ...props
}: React.ComponentProps<'input'>) {
  const innerRef = React.useRef<HTMLInputElement | null>(null);
  const lastEmittedRef = React.useRef<string | undefined>(
    value == null ? undefined : String(value)
  );

  const setRef = React.useCallback(
    (node: HTMLInputElement | null) => {
      innerRef.current = node;
      if (typeof forwardedRef === 'function') {
        forwardedRef(node);
      } else if (forwardedRef && typeof forwardedRef === 'object') {
        (forwardedRef as React.RefObject<HTMLInputElement | null>).current = node;
      }
    },
    [forwardedRef]
  );

  React.useLayoutEffect(() => {
    const el = innerRef.current;
    const next = value == null ? undefined : String(value);
    if (el && next !== lastEmittedRef.current) {
      const nextText = next ?? '';
      if (el.value !== nextText) el.value = nextText;
      lastEmittedRef.current = next;
    }
  }, [value]);

  return (
    <input
      ref={setRef}
      type={type}
      data-slot="input"
      className={cn(
        'file:text-foreground placeholder:text-muted-foreground selection:bg-primary selection:text-primary-foreground dark:bg-input/30 border-input flex h-9 w-full min-w-0 rounded-md border bg-transparent px-3 py-1 text-base shadow-xs transition-[color,box-shadow] outline-none file:inline-flex file:h-7 file:border-0 file:bg-transparent file:text-sm file:font-medium disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50 md:text-sm',
        'focus-visible:border-ring focus-visible:ring-ring/50 focus-visible:ring-[3px]',
        'aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 aria-invalid:border-destructive',
        className
      )}
      defaultValue={value}
      onChange={(e) => {
        lastEmittedRef.current = e.target.value;
        onChange?.(e);
      }}
      {...props}
    />
  );
}

export { Input };
