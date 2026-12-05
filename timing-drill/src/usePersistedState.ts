import { useEffect, useState, type Dispatch, type SetStateAction } from "react";

/**
 * 값을 localStorage에도 저장해 새로고침 후에도 게임 진행 상태를 되살린다.
 * 저장소가 막힌 환경(시크릿 모드·용량 초과)에서는 조용히 메모리 상태만 유지한다.
 */
export function usePersistedState<T>(
  key: string,
  initial: T,
  isValid: (value: unknown) => value is T,
): [T, Dispatch<SetStateAction<T>>] {
  const [value, setValue] = useState<T>(() => {
    try {
      const raw = window.localStorage.getItem(key);
      if (raw === null) return initial;
      const parsed: unknown = JSON.parse(raw);
      return isValid(parsed) ? parsed : initial;
    } catch {
      return initial;
    }
  });

  useEffect(() => {
    try {
      window.localStorage.setItem(key, JSON.stringify(value));
    } catch {
      // 저장할 수 없어도 현재 세션 동안은 메모리 상태가 유지된다.
    }
  }, [key, value]);

  return [value, setValue];
}
