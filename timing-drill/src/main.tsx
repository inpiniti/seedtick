import { lazy, StrictMode, Suspense } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import { ThemeProvider } from "./components/ThemeProvider";

// 공유 결과 화면은 일반 방문자에게 필요 없으므로 해당 경로일 때만 불러온다.
// 앱 본체는 정적 import로 유지해 첫 화면 청크 워터폴을 만들지 않는다.
const SharedResultPage = lazy(() =>
  import("./components/SharedResultPage").then((module) => ({ default: module.SharedResultPage })),
);
import { preventMobileZoom } from "./preventZoom";
import "./styles/tokens.css";
import "./styles/base.css";
import "./styles/layout.css";
import "./styles/lobby.css";
import "./styles/arena.css";
import "./styles/motion.css";
import "./styles/pages.css";
import "./styles/dropdown-menu.css";

preventMobileZoom();

const rootElement = document.getElementById("root");
if (rootElement) {
  // `/r`는 앱 내부 화면으로 렌더링해 1번 완주 결과와 완전히 동일한 UI를 보여준다.
  const path = window.location.pathname.replace(/\/+$/, "");
  const isSharedResult = path === "/r";
  createRoot(rootElement).render(
    <StrictMode>
      <ThemeProvider>
        <Suspense fallback={null}>
          {isSharedResult ? <SharedResultPage /> : <App />}
        </Suspense>
      </ThemeProvider>
    </StrictMode>,
  );
}
