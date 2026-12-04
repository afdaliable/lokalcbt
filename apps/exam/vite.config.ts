import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  base: "/ujian/",
  plugins: [react()],
  server: {
    port: 5174,
    proxy: { "/api": "http://localhost:8080", "/media": "http://localhost:8080" },
  },
  build: { outDir: "dist", sourcemap: false },
});
