import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import { preventMobileZoom } from "./preventZoom";
import "./styles.css";
import "./styles.desktop.css";

preventMobileZoom();

const rootElement = document.getElementById("root");
if (rootElement) {
  createRoot(rootElement).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
}
