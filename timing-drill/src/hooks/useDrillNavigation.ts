import { useCallback, useEffect, useState, type MouseEvent } from "react";

export type Page = "game" | "leaderboard" | "replay" | "player";

function readPlayerNickname(): string | null {
  if (typeof window === "undefined") return null;
  const match = window.location.pathname.match(/^\/player\/([^/]+)\/?$/);
  if (!match) return null;
  try {
    return decodeURIComponent(match[1]) || null;
  } catch {
    return null;
  }
}

function readPage(): Page {
  if (typeof window === "undefined") return "game";
  const path = window.location.pathname;
  if (path.startsWith("/leaderboard")) return "leaderboard";
  if (path === "/replay") return "replay";
  return readPlayerNickname() ? "player" : "game";
}

function isPlainLeftClick(event?: MouseEvent<HTMLAnchorElement>): boolean {
  if (!event) return true;
  return (
    event.button === 0 &&
    !event.metaKey &&
    !event.ctrlKey &&
    !event.shiftKey &&
    !event.altKey
  );
}

/**
 * 게임·순위표·리플레이·공개 통계 화면 간의 History API URL 동기화를 담당한다.
 * `<a>` 링크로 Cmd/Ctrl+클릭·새 탭 열기를 유지하면서 일반 클릭은 SPA 전환한다.
 */
export function useDrillNavigation() {
  const [activePage, setActivePage] = useState<Page>(readPage);
  const [playerNickname, setPlayerNickname] = useState<string>(
    () => readPlayerNickname() ?? "아무개",
  );

  const openLeaderboard = useCallback(
    (event?: MouseEvent<HTMLAnchorElement>) => {
      if (!isPlainLeftClick(event)) return;
      event?.preventDefault();
      if (activePage === "leaderboard") return;
      window.history.pushState({ timingDrillPage: "leaderboard" }, "", "/leaderboard");
      setActivePage("leaderboard");
    },
    [activePage],
  );

  const closeLeaderboard = useCallback(() => {
    if (activePage !== "leaderboard") return;
    if (window.history.state?.timingDrillPage === "leaderboard") {
      window.history.back();
    } else {
      window.history.replaceState({}, "", "/");
      setActivePage("game");
    }
  }, [activePage]);

  const openReplay = useCallback(
    (event?: MouseEvent<HTMLAnchorElement>) => {
      if (!isPlainLeftClick(event)) return;
      event?.preventDefault();
      if (activePage === "replay") return;
      window.history.pushState({ timingDrillPage: "replay" }, "", "/replay");
      setActivePage("replay");
    },
    [activePage],
  );

  const closeReplay = useCallback(() => {
    if (activePage !== "replay") return;
    if (window.history.state?.timingDrillPage === "replay") {
      window.history.back();
    } else {
      window.history.replaceState({}, "", "/");
      setActivePage("game");
    }
  }, [activePage]);

  const openPlayerStats = useCallback((nickname: string) => {
    const clean = nickname.trim() || "아무개";
    window.history.pushState(
      { timingDrillPage: "player" },
      "",
      `/player/${encodeURIComponent(clean)}`,
    );
    setPlayerNickname(clean);
    setActivePage("player");
  }, []);

  const closePlayerStats = useCallback(() => {
    if (activePage !== "player") return;
    if (window.history.state?.timingDrillPage === "player") {
      window.history.back();
    } else {
      window.history.replaceState({}, "", "/");
      setActivePage("game");
    }
  }, [activePage]);

  useEffect(() => {
    const onPopState = () => {
      const path = window.location.pathname;
      const nickname = readPlayerNickname();
      if (nickname) {
        setPlayerNickname(nickname);
        setActivePage("player");
      } else if (path.startsWith("/leaderboard")) {
        setActivePage("leaderboard");
      } else if (path === "/replay") {
        setActivePage("replay");
      } else {
        setActivePage("game");
      }
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

  useEffect(() => {
    if (activePage === "game") return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (activePage === "player") closePlayerStats();
      else if (activePage === "replay") closeReplay();
      else closeLeaderboard();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [activePage, closeLeaderboard, closePlayerStats, closeReplay]);

  return {
    activePage,
    playerNickname,
    openLeaderboard,
    closeLeaderboard,
    openReplay,
    closeReplay,
    openPlayerStats,
    closePlayerStats,
  };
}
