import { Hono } from "hono";
import { z } from "zod";
import { type Env, currentUser, requireRole } from "../../auth/session";
import type { Db } from "../../db/client";
import { settings } from "../../db/schema";
import { audit } from "../../lib/audit";
import { body } from "../../lib/http";
import { setSetting } from "../../lib/settings";

const patch = z
  .object({
    schoolName: z.string().trim().min(1),
    npsn: z.string().trim(),
    level: z.string(),
    logoDataUrl: z.string().max(400_000),
    timezone: z.enum(["Asia/Jakarta", "Asia/Makassar", "Asia/Jayapura"]),
    language: z.enum(["id", "en"]),
    forcePasswordChange: z.boolean(),
    blockMultiDevice: z.boolean(),
    suspiciousThreshold: z.number().int().positive().max(1000),
    tokenRotationMinutes: z.number().int().positive().max(1440),
    allowed_user_agent_contains: z.string().trim().max(300),
    maxMediaBytes: z
      .number()
      .int()
      .min(1024)
      .max(20 * 1024 * 1024),
    checkForUpdates: z.boolean(),
    clearInitialPasswordsAfterFirstSession: z.boolean(),
  })
  .partial();

export function settingsRoutes(db: Db) {
  const r = new Hono<Env>();
  r.use("*", requireRole("admin"));
  r.get("/", (c) =>
    c.json({
      forcePasswordChange: false,
      blockMultiDevice: true,
      suspiciousThreshold: 3,
      tokenRotationMinutes: 15,
      allowed_user_agent_contains: "",
      maxMediaBytes: 5 * 1024 * 1024,
      checkForUpdates: false,
      clearInitialPasswordsAfterFirstSession: false,
      ...Object.fromEntries(
        db
          .select()
          .from(settings)
          .all()
          .map((s) => [s.key, JSON.parse(s.valueJson)]),
      ),
    }),
  );
  r.patch("/", async (c) => {
    const data = await body(c, patch);
    for (const [k, v] of Object.entries(data)) setSetting(db, k, v);
    audit(db, currentUser(c).id, "update", "settings", null, Object.keys(data));
    return c.json({ ok: true });
  });
  return r;
}
