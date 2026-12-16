import * as React from 'react';
import { cn } from '../../lib/utils';

/**
 * 자동 높이 조절 textarea (준제어 컴포넌트).
 *
 * 완전 제어(value 고정) 방식은 한글 IME 조합 중에 리렌더가 일어나면
 * 브라우저가 조합 중인 글자를 prop 값으로 되돌려 앞부분이 사라진다.
 * 그래서 DOM은 uncontrolled로 두고, 부모가 타이핑이 아닌 다른 이유로
 * (프리셋 삽입, 워크플로 로드, 노드/패널 동기화) 값을 바꿀 때만 DOM에 반영한다.
 *
 * 높이 자동 조절은 네이티브 `field-sizing-content` 대신 직접 맞추되,
 * 조합 중에는 조절을 미루고 조합이 끝난 뒤 맞춘다.
 */
function Textarea({
  className,
  onChange,
  onInput,
  onCompositionStart,
  onCompositionEnd,
  value,
  ref: forwardedRef,
  ...props
}: React.ComponentProps<'textarea'>) {
  const innerRef = React.useRef<HTMLTextAreaElement | null>(null);
  const composingRef = React.useRef(false);
  // 마지막으로 부모에 알린 값. prop이 이 값과 다르면 외부에서 바뀐 것으로 본다.
  const lastEmittedRef = React.useRef<string | undefined>(
    value == null ? undefined : String(value)
  );

  const setRef = React.useCallback(
    (node: HTMLTextAreaElement | null) => {
      innerRef.current = node;
      if (typeof forwardedRef === 'function') {
        forwardedRef(node);
      } else if (forwardedRef && typeof forwardedRef === 'object') {
        (forwardedRef as React.RefObject<HTMLTextAreaElement | null>).current = node;
      }
    },
    [forwardedRef]
  );

  const resize = React.useCallback(() => {
    const el = innerRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight}px`;
  }, []);

  React.useLayoutEffect(() => {
    const el = innerRef.current;
    const next = value == null ? undefined : String(value);
    if (el && next !== lastEmittedRef.current) {
      const nextText = next ?? '';
      if (el.value !== nextText) el.value = nextText;
      lastEmittedRef.current = next;
    }
    if (!composingRef.current) resize();
  }, [value, resize]);

  return (
    <textarea
      ref={setRef}
      data-slot="textarea"
      spellCheck={false}
      className={cn(
        'border-input placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-ring/50 aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 aria-invalid:border-destructive dark:bg-input/30 flex min-h-16 w-full resize-none overflow-hidden rounded-md border bg-transparent px-3 py-2 text-base leading-5 shadow-xs transition-[color,box-shadow] outline-none focus-visible:ring-[3px] disabled:cursor-not-allowed disabled:opacity-50 md:text-sm',
        className
      )}
      defaultValue={value}
      onChange={(e) => {
        lastEmittedRef.current = e.target.value;
        onChange?.(e);
      }}
      onInput={(e) => {
        // 이벤트 자체가 조합 중인지 보고 판단한다 (플래그가 남는 경우에도 높이 조절이 막히지 않게).
        if (!(e.nativeEvent as InputEvent).isComposing) resize();
        onInput?.(e);
      }}
      onCompositionStart={(e) => {
        composingRef.current = true;
        onCompositionStart?.(e);
      }}
      onCompositionEnd={(e) => {
        composingRef.current = false;
        resize();
        onCompositionEnd?.(e);
      }}
      {...props}
    />
  );
}

export { Textarea };
