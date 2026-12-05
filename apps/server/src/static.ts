import { existsSync } from "node:fs";
import { join } from "node:path";
import type { Context } from "hono";

export type AppId = "web" | "exam";
/** Maps "<app>/<relative path>" to a file path (embedded in the binary or on disk). */
export type AssetMap = Record<string, string>;

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".webmanifest": "application/manifest+json",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".ttf": "font/ttf",
};

/** Build an asset map by reading dist folders from disk (used in dev / tests). */
export function diskAssets(root: string): AssetMap {
  const map: AssetMap = {};
  for (const app of ["web", "exam"] as const) {
    const dir = join(root, "apps", app, "dist");
    if (!existsSync(dir)) continue;
    for (const rel of new Bun.Glob("**/*").scanSync({ cwd: dir }))
      map[`${app}/${rel}`] = join(dir, rel);
  }
  return map;
}

function ext(path: string): string {
  const i = path.lastIndexOf(".");
  return i < 0 ? "" : path.slice(i);
}

/** Serve a static file for `app`; unknown extension-less paths fall back to the SPA index. */
export function serveStatic(assets: AssetMap, app: AppId, rel: string, c: Context): Response {
  const clean = rel.replace(/^\/+/, "");
  let key = `${app}/${clean || "index.html"}`;
  let file = assets[key];
  if (!file) {
    if (ext(clean)) return c.text("Not found", 404);
    key = `${app}/index.html`;
    file = assets[key];
  }
  if (!file) return c.text("Not found", 404);
  const immutable = key.includes("/assets/");
  return new Response(Bun.file(file), {
    headers: {
      "Content-Type": MIME[ext(key)] ?? "application/octet-stream",
      "Cache-Control": immutable ? "public, max-age=31536000, immutable" : "no-cache",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
