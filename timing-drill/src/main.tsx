import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import { SharedResultPage } from "./components/SharedResultPage";
import { ThemeProvider } from "./components/ThemeProvider";
import { preventMobileZoom } from "./preventZoom";
import "./styles/tokens.css";
import "./styles/base.css";
import "./styles/layout.css";
import "./styles/lobby.css";
import "./styles/arena.css";
import "./styles/motion.css";
import "./styles/pages.css";

preventMobileZoom();

const rootElement = document.getElementById("root");
if (rootElement) {
  // `/r`는 앱 내부 화면으로 렌더링해 1번 완주 결과와 완전히 동일한 UI를 보여준다.
  const path = window.location.pathname.replace(/\/+$/, "");
  const isSharedResult = path === "/r";
  createRoot(rootElement).render(
    <StrictMode>
      <ThemeProvider>{isSharedResult ? <SharedResultPage /> : <App />}</ThemeProvider>
    </StrictMode>,
  );
}
