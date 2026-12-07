import { useCallback, useSyncExternalStore } from "react";

/**
 * CSS 미디어쿼리와 같은 조건을 JS에서도 읽는다.
 * 레이아웃 위치가 바뀌는 HUD·모달 애니메이션 분기에만 쓰고,
 * 스타일 자체는 CSS가 담당한다(단일 마운트로 상태를 유지한다).
 */
export function useMediaQuery(query: string): boolean {
  const subscribe = useCallback(
    (onStoreChange: () => void) => {
      const media = window.matchMedia(query);
      media.addEventListener("change", onStoreChange);
      return () => media.removeEventListener("change", onStoreChange);
    },
    [query],
  );

  const getSnapshot = useCallback(() => window.matchMedia(query).matches, [query]);
  const getServerSnapshot = useCallback(() => false, []);

  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}
