import { normalizeUsername, setupInput } from "@lokalcbt/shared";
import { and, eq, isNull } from "drizzle-orm";
import { Hono } from "hono";
import { ulid } from "ulid";
import { hashPassword } from "../../auth/password";
import { type Env, createLoginSession } from "../../auth/session";
import type { Db } from "../../db/client";
import { users } from "../../db/schema";
import { audit } from "../../lib/audit";
import { AppError, body } from "../../lib/http";
import { getSetting, setSetting } from "../../lib/settings";

export const hasAdmin = (db: Db) =>
  !!db
    .select({ id: users.id })
    .from(users)
    .where(and(eq(users.role, "admin"), isNull(users.deletedAt)))
    .get();

export function setupRoutes(db: Db) {
  const r = new Hono<Env>();

  r.get("/status", (c) => {
    c.header("Cache-Control", "no-store");
    return c.json({
      needsSetup: !hasAdmin(db),
      schoolName: getSetting<string | null>(db, "schoolName", null),
      logoDataUrl: getSetting<string | null>(db, "logoDataUrl", null),
      authenticated: Boolean(c.get("user")),
      language: getSetting(db, "language", "id"),
    });
  });

  r.post("/", async (c) => {
    const input = await body(c, setupInput);
    const hash = await hashPassword("admin", input.adminPassword);
    const adminId = ulid();
    // Check + insert in one transaction so two concurrent setups cannot both win.
    db.transaction((tx) => {
      const exists = tx
        .select({ id: users.id })
        .from(users)
        .where(and(eq(users.role, "admin"), isNull(users.deletedAt)))
        .get();
      if (exists) throw new AppError(403, "SUDAH_SETUP", "Aplikasi sudah dipasang.");
      tx.insert(users)
        .values({
          id: adminId,
          role: "admin",
          username: normalizeUsername(input.adminUsername),
          fullName: input.adminFullName,
          passwordHash: hash,
        })
        .run();
    });
    setSetting(db, "schoolName", input.schoolName);
    setSetting(db, "npsn", input.npsn ?? "");
    setSetting(db, "level", input.level);
    setSetting(db, "timezone", input.timezone);
    if (input.logoDataUrl) setSetting(db, "logoDataUrl", input.logoDataUrl);
    audit(db, adminId, "setup", "system");
    createLoginSession(db, c, adminId);
    return c.json({ ok: true });
  });
  return r;
}
