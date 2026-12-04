/**
 * 모바일에서 더블탭·핀치 제스처로 페이지가 확대되는 것을 막는다.
 *
 * iOS Safari는 viewport의 user-scalable=no를 접근성 이유로 무시하므로
 * Safari 전용 제스처 이벤트와 멀티터치 이동을 직접 차단해야 한다.
 * 더블탭 확대는 styles.css의 touch-action: manipulation으로 막는다.
 */
export function preventMobileZoom(): void {
  const blockZoom = (event: Event): void => {
    event.preventDefault();
  };

  document.addEventListener("gesturestart", blockZoom);
  document.addEventListener("gesturechange", blockZoom);
  document.addEventListener("gestureend", blockZoom);

  document.addEventListener(
    "touchmove",
    (event: TouchEvent) => {
      if (event.touches.length > 1) {
        event.preventDefault();
      }
    },
    { passive: false },
  );
}
