import { prefersReducedMotion } from "./gsapSetup";

const keyPressTimers = new WeakMap<HTMLElement, number>();

/** 버튼 클릭 지점(또는 키보드 입력 시 중앙)에서 퍼지는 리플을 생성한다. */
export function spawnButtonRipple(
  button: HTMLElement | null,
  clientX?: number,
  clientY?: number,
): void {
  if (!button || prefersReducedMotion()) return;
  if (button instanceof HTMLButtonElement && button.disabled) return;

  const rect = button.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return;

  const size = Math.max(rect.width, rect.height) * 1.9;
  const x = clientX !== undefined ? clientX - rect.left : rect.width / 2;
  const y = clientY !== undefined ? clientY - rect.top : rect.height / 2;

  const ripple = document.createElement("span");
  ripple.className = "btn-ripple";
  ripple.style.width = `${size}px`;
  ripple.style.height = `${size}px`;
  ripple.style.left = `${x}px`;
  ripple.style.top = `${y}px`;
  button.appendChild(ripple);

  let removed = false;
  const cleanup = () => {
    if (removed) return;
    removed = true;
    ripple.remove();
  };
  ripple.addEventListener("animationend", cleanup, { once: true });
  window.setTimeout(cleanup, 480);
}

/** 단축키 입력 시 대응하는 버튼과 `<kbd>` 배지가 물리적으로 눌리는 피드백을 준다. */
export function triggerHotkeyFeedback(root: HTMLElement | null, hotkey: string): void {
  if (!root) return;
  const button = root.querySelector<HTMLElement>(`[data-hotkey="${hotkey}"]`);
  if (!button) return;

  const prev = keyPressTimers.get(button);
  if (prev !== undefined) window.clearTimeout(prev);

  button.classList.remove("is-key-pressed");
  void button.offsetWidth;
  button.classList.add("is-key-pressed");
  spawnButtonRipple(button);

  const timer = window.setTimeout(() => {
    button.classList.remove("is-key-pressed");
    keyPressTimers.delete(button);
  }, 160);
  keyPressTimers.set(button, timer);
}
