import { Hono } from "hono";
import pkg from "../../../package.json";
import { type AssetMap, serveStatic } from "./static";

export const VERSION: string = pkg.version;

export function createApp(assets: AssetMap) {
  const app = new Hono();

  const api = new Hono();
  api.get("/health", (c) => c.json({ ok: true, version: VERSION }));
  api.all("*", (c) =>
    c.json({ error: { code: "NOT_FOUND", message: "Alamat API tidak ditemukan." } }, 404),
  );
  app.route("/api", api);

  app.get("/ujian", (c) => c.redirect("/ujian/"));
  app.get("/ujian/*", (c) =>
    serveStatic(assets, "exam", new URL(c.req.url).pathname.slice("/ujian/".length), c),
  );
  app.get("*", (c) => serveStatic(assets, "web", new URL(c.req.url).pathname, c));
  return app;
}
