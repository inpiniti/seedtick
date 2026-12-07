import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import { SharedResultPage } from "./components/SharedResultPage";
import { preventMobileZoom } from "./preventZoom";
import "./styles.css";
import "./styles.desktop.css";

preventMobileZoom();

const rootElement = document.getElementById("root");
if (rootElement) {
  // `/r`는 앱 내부 화면으로 렌더링해 1번 완주 결과와 완전히 동일한 UI를 보여준다.
  const path = window.location.pathname.replace(/\/+$/, "");
  const isSharedResult = path === "/r";
  createRoot(rootElement).render(
    <StrictMode>
      {isSharedResult ? <SharedResultPage /> : <App />}
    </StrictMode>,
  );
}
