import { APP_NAME } from "@lokalcbt/shared";
import { createRoot } from "react-dom/client";

const root = document.getElementById("root");
if (root) createRoot(root).render(<h1>{APP_NAME} — Ujian</h1>);
