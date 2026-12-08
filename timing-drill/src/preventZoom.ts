/**
 * 차트 조작 중 의도치 않은 Safari 제스처 확대를 방지하되,
 * 일반 접근성 핀치 줌은 막지 않도록 비워 둔 훅. (더블탭 확대는 CSS touch-action: manipulation 처리)
 */
export function preventMobileZoom(): void {
  // 접근성 지침(web-design-guidelines)에 따라 브라우저 확대/축소는 허용한다.
}
