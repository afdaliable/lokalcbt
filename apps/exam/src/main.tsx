import { createRoot } from "react-dom/client";
import { App } from "./App";
import "./index.css";

if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    void navigator.serviceWorker.register("/ujian/sw.js", { scope: "/ujian/" }).catch(() => {
      /* dev server without sw.js or unsupported */
    });
  });
}

const root = document.getElementById("root");
if (root) createRoot(root).render(<App />);
