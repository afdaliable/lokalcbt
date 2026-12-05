import { rmSync } from "node:fs";
import { join } from "node:path";
import { asc, desc, eq } from "drizzle-orm";
import { Hono } from "hono";
import { type Env, currentUser, requireRole } from "../../auth/session";
import type { Db } from "../../db/client";
import { media } from "../../db/schema";
import { audit } from "../../lib/audit";
import { AppError } from "../../lib/http";
import { findMedia, mediaLimit, storeMedia } from "../../lib/media";
import { indexMediaReferences } from "../../lib/media-references";

export function mediaApiRoutes(db: Db, mediaDir: string) {
  const r = new Hono<Env>();
  r.post("/", requireRole("admin", "teacher"), async (c) => {
    const form = await c.req.formData().catch(() => null);
    const f = form?.get("file");
    if (!(f instanceof File))
      throw new AppError(400, "FILE_KOSONG", "Pilih file gambar atau audio.");
    const limit = mediaLimit(db);
    if (f.size > limit) throw new AppError(413, "MEDIA_BESAR", "File media terlalu besar.");
    const m = storeMedia(db, mediaDir, new Uint8Array(await f.arrayBuffer()), f.name, limit);
    audit(db, currentUser(c).id, "upload", "media", m.id);
    return c.json({ id: m.id, sha256: m.sha, mime: m.mime }, 201);
  });
  r.get("/", requireRole("admin"), (c) => {
    const items = db.select().from(media).orderBy(desc(media.createdAt), asc(media.id)).all();
    const references = indexMediaReferences(db, items);
    return c.json({
      items: items.map((item) => ({ ...item, references: references.get(item.id) ?? [] })),
    });
  });
  r.delete("/:id", requireRole("admin"), (c) => {
    const id = c.req.param("id");
    db.transaction(
      (tx) => {
        const item = tx.select().from(media).where(eq(media.id, id)).get();
        if (!item) throw new AppError(404, "MEDIA_TIDAK_ADA", "Media tidak ditemukan.");
        const refs = indexMediaReferences(tx, [item]).get(id);
        if (refs?.length)
          throw new AppError(409, "MEDIA_DIPAKAI", "Media masih dipakai dan tidak bisa dihapus.");
        tx.delete(media).where(eq(media.id, id)).run();
        rmSync(join(mediaDir, item.sha256), { force: true });
      },
      { behavior: "immediate" },
    );
    audit(db, currentUser(c).id, "delete", "media", id);
    return c.json({ ok: true });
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
