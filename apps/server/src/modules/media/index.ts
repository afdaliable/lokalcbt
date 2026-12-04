import { join } from "node:path";
import { Hono } from "hono";
import { type Env, requireRole } from "../../auth/session";
import type { Db } from "../../db/client";
import { AppError } from "../../lib/http";
import { MAX_MEDIA_BYTES, findMedia, storeMedia } from "../../lib/media";

export function mediaUploadRoutes(db: Db, mediaDir: string) {
  const r = new Hono<Env>();
  r.post("/", requireRole("admin", "teacher"), async (c) => {
    const form = await c.req.formData().catch(() => null);
    const f = form?.get("file");
    if (!(f instanceof File))
      throw new AppError(400, "FILE_KOSONG", "Pilih file gambar atau audio.");
    const m = storeMedia(
      db,
      mediaDir,
      new Uint8Array(await f.arrayBuffer()),
      f.name,
      MAX_MEDIA_BYTES,
    );
    return c.json({ id: m.id, sha256: m.sha, mime: m.mime }, 201);
  });
  return r;
}

/** GET /media/:key (id or sha256). Any logged-in user; content is immutable. */
export function mediaServeRoutes(db: Db, mediaDir: string) {
  const r = new Hono<Env>();
  r.get("/:key", requireRole(), (c) => {
    const m = findMedia(db, c.req.param("key"));
    if (!m) return c.text("Not found", 404);
    return new Response(Bun.file(join(mediaDir, m.sha256)), {
      headers: {
        "Content-Type": m.mime,
        "Cache-Control": "private, max-age=31536000, immutable",
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox",
      },
    });
  });
  return r;
}
