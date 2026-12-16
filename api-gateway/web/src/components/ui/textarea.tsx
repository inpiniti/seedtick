import * as React from 'react';
import { cn } from '../../lib/utils';

/**
 * 자동 높이 조절 textarea.
 * 네이티브 `field-sizing-content`는 한글 IME 조합(preedit) 중 글자가 겹쳐 보이는
 * Chromium 렌더링 문제를 일으켜 쓰지 않는다. 대신 스크롤 높이에 맞춰 높이를 직접 조절하되,
 * 조합 중에는 조절을 미루고 조합이 끝난 뒤 맞춘다.
 */
function Textarea({
  className,
  onInput,
  onCompositionStart,
  onCompositionEnd,
  value,
  ref: forwardedRef,
  ...props
}: React.ComponentProps<'textarea'>) {
  const innerRef = React.useRef<HTMLTextAreaElement | null>(null);
  const composingRef = React.useRef(false);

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
      value={value}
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
