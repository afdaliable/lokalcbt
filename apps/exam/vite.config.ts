import { createHash } from "node:crypto";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { type Plugin, defineConfig } from "vite";

/**
 * Generates `/ujian/sw.js` with the exact list of built SPA assets for precaching.
 * Precaches the exam SPA shell & assets, uses cache-first for `/media/*`, and NEVER caches `/api/*`.
 */
function examServiceWorkerPlugin(): Plugin {
  return {
    name: "lokalcbt-exam-sw",
    apply: "build",
    generateBundle(_options, bundle) {
      const assets = ["/ujian/", "/ujian/index.html"];
      for (const fileName of Object.keys(bundle)) {
        if (fileName === "sw.js" || fileName.endsWith(".map")) continue;
        // Skip lazy KaTeX chunks from initial precache so they stay lazy, or cache them on demand
        if (fileName.toLowerCase().includes("katex")) continue;
        assets.push(`/ujian/${fileName}`);
      }
      const version = createHash("sha256").update(assets.join("|")).digest("hex").slice(0, 12);
      const swCode = `const CACHE_SHELL = "lcbt-exam-shell-${version}";
const CACHE_MEDIA = "lcbt-media-v1";
const PRECACHE = ${JSON.stringify(assets)};

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_SHELL).then((cache) => cache.addAll(PRECACHE)).then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((k) => k.startsWith("lcbt-exam-shell-") && k !== CACHE_SHELL)
          .map((k) => caches.delete(k)),
      ),
    ).then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  // Never cache API calls.
  if (url.pathname.startsWith("/api/")) return;

  // Media: cache-first, populate cache on miss.
  if (url.pathname.startsWith("/media/")) {
    event.respondWith(
      caches.open(CACHE_MEDIA).then((cache) =>
        cache.match(req).then((hit) => {
          if (hit) return hit;
          return fetch(req).then((res) => {
            if (res.ok) cache.put(req, res.clone());
            return res;
          });
        }),
      ),
    );
    return;
  }

  // Exam SPA navigation & assets: cache-first with SPA shell fallback.
  if (url.pathname === "/ujian" || url.pathname.startsWith("/ujian/")) {
    event.respondWith(
      caches.open(CACHE_SHELL).then((cache) =>
        cache.match(req).then((hit) => {
          if (hit) return hit;
          return fetch(req)
            .then((res) => {
              if (res.ok) cache.put(req, res.clone());
              return res;
            })
            .catch(() =>
              req.mode === "navigate"
                ? cache.match("/ujian/index.html").then((idx) => idx || cache.match("/ujian/"))
                : Promise.reject(new Error("offline")),
            );
        }),
      ),
    );
  }
});
`;
      this.emitFile({ type: "asset", fileName: "sw.js", source: swCode });
    },
  };
}

export default defineConfig({
  base: "/ujian/",
  plugins: [react(), tailwindcss(), examServiceWorkerPlugin()],
  server: {
    port: 5174,
    proxy: { "/api": "http://localhost:8080", "/media": "http://localhost:8080" },
  },
  build: { outDir: "dist", sourcemap: false },
});
