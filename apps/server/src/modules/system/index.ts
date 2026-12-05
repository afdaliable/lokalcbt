import { statSync, statfsSync } from "node:fs";
import { cpus, freemem, totalmem } from "node:os";
import { join } from "node:path";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { z } from "zod";
import { type Env, currentUser, requireRole } from "../../auth/session";
import { lanAddresses, writeConfig } from "../../config";
import type { Db } from "../../db/client";
import { audit } from "../../lib/audit";
import { AppError, body } from "../../lib/http";
import { getSetting } from "../../lib/settings";
import { qrSvg } from "../cards";
import { type BackupStore, MAX_RESTORE_BYTES } from "./backups";
import { UpdateCheck } from "./updates";

export type SystemOptions = {
  backups: BackupStore;
  dataDir: string;
  port: () => number;
  preferredPort: () => number;
  connections: () => number;
  restore: (stage: string) => Promise<void>;
};

const portInput = z.object({ port: z.number().int().min(1).max(65535) });

export function systemRoutes(db: Db, version: string, ops: SystemOptions) {
  const r = new Hono<Env>();
  const updates = new UpdateCheck(version);
  r.use("*", requireRole("admin"));
  r.get("/lan", (c) => c.json(lanAddresses(ops.port())));
  r.get("/lan/qr.svg", (c) => {
    c.header("Content-Type", "image/svg+xml");
    return c.body(qrSvg(lanAddresses(ops.port()).url, 12));
  });
  r.get("/info", (c) => {
    let diskFree: number | null = null;
    let dbBytes = 0;
    try {
      const stats = statfsSync(ops.dataDir);
      diskFree = stats.bsize * stats.bavail;
    } catch {}
    for (const suffix of ["", "-wal"])
      dbBytes +=
        statSync(join(ops.dataDir, `lokalcbt.db${suffix}`), { throwIfNoEntry: false })?.size ?? 0;
    return c.json({
      version,
      uptime: process.uptime(),
      connections: ops.connections(),
      dbBytes,
      diskFree,
      cpu: { cores: cpus().length, model: cpus()[0]?.model ?? "" },
      ram: { total: totalmem(), free: freemem(), process: process.memoryUsage().rss },
      openSessions: ops.backups.openSessions(),
      activeParticipants: ops.backups.activeParticipants(),
    });
  });
  r.get("/config", (c) => c.json({ port: ops.preferredPort(), activePort: ops.port() }));
  r.patch("/config", async (c) => {
    const { port } = await body(c, portInput);
    writeConfig(ops.dataDir, port);
    audit(db, currentUser(c).id, "update", "system_config", null, { port });
    return c.json({ ok: true });
  });
  r.get("/update", async (c) =>
    c.json({ update: await updates.check(getSetting(db, "checkForUpdates", false)) }),
  );
  r.post("/backup", (c) => {
    audit(db, currentUser(c).id, "backup", "system");
    return c.json(ops.backups.create(), 201);
  });
  r.get("/backups", (c) => c.json({ items: ops.backups.list() }));
  r.get("/backups/:file", (c) => {
    const file = c.req.param("file");
    const contents = ops.backups.download(file);
    return new Response(contents, {
      headers: {
        "Content-Type": file.endsWith(".zip") ? "application/zip" : "application/octet-stream",
        "Content-Disposition": `attachment; filename="${file}"`,
        "Cache-Control": "no-store",
      },
    });
  });
  r.post(
    "/restore",
    bodyLimit({
      maxSize: MAX_RESTORE_BYTES + 8192,
      onError: () => {
        throw new AppError(413, "BACKUP_BESAR", "Cadangan melebihi batas 256 MB.");
      },
    }),
    async (c) => {
      const form = await c.req.formData().catch(() => null);
      const file = form?.get("file");
      if (form?.get("confirm") !== "RESTORE" || !(file instanceof File))
        throw new AppError(
          400,
          "KONFIRMASI_RESTORE",
          "Pilih file dan ketik RESTORE untuk melanjutkan.",
        );
      if (file.size > MAX_RESTORE_BYTES)
        throw new AppError(413, "BACKUP_BESAR", "Cadangan melebihi batas 256 MB.");
      const bytes = new Uint8Array(await file.arrayBuffer());
      const active = ops.backups.activeParticipants();
      if (ops.backups.openSessions() && form.get("activeParticipants") !== String(active))
        throw new AppError(
          409,
          "SESI_MASIH_BUKA",
          `Sesi masih terbuka. Jumlah peserta aktif: ${active}.`,
          { active },
        );
      const stage = ops.backups.prepareRestore(bytes);
      audit(db, currentUser(c).id, "restore", "system");
      await ops.restore(stage);
      return c.json({ restarting: true }, 202);
    },
  );
  return r;
}
