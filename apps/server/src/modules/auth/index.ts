import { loginInput, normalizeUsername } from "@lokalcbt/shared";
import { and, eq, isNull } from "drizzle-orm";
import { Hono } from "hono";
import { z } from "zod";
import { hashPassword, verifyPassword } from "../../auth/password";
import { RateLimiter } from "../../auth/rate-limit";
import {
  type Env,
  createLoginSession,
  currentUser,
  endSession,
  requireRole,
  revokeUserSessions,
} from "../../auth/session";
import type { Db } from "../../db/client";
import { users } from "../../db/schema";
import { audit } from "../../lib/audit";
import { AppError, body } from "../../lib/http";

const changePw = z.object({
  oldPassword: z.string().min(1),
  newPassword: z.string().min(8, "Password baru minimal 8 karakter"),
});

export function authRoutes(db: Db, limiter = new RateLimiter()) {
  const r = new Hono<Env>();

  r.post("/login", async (c) => {
    const input = await body(c, loginInput);
    const username = normalizeUsername(input.username);
    const ip = c.req.header("x-forwarded-for") ?? "local";
    const wait = Math.max(limiter.hit(`u:${username}`), limiter.hit(`ip:${ip}`));
    if (wait > 0)
      throw new AppError(
        429,
        "TERLALU_BANYAK",
        `Terlalu banyak percobaan. Coba lagi dalam ${wait} detik.`,
      );
    const u = db
      .select()
      .from(users)
      .where(and(eq(users.username, username), isNull(users.deletedAt)))
      .get();
    const ok = u?.active && (await verifyPassword(input.password, u.passwordHash));
    if (!u || !ok) throw new AppError(401, "LOGIN_GAGAL", "Username atau password salah.");
    limiter.reset(`u:${username}`);
    createLoginSession(db, c, u.id, input.deviceId);
    return c.json({
      user: {
        id: u.id,
        role: u.role,
        fullName: u.fullName,
        mustChangePassword: u.mustChangePassword,
      },
    });
  });

  r.post("/logout", (c) => {
    endSession(db, c);
    return c.json({ ok: true });
  });

  r.get("/me", requireRole(), (c) => c.json({ user: currentUser(c) }));

  r.post("/change-password", requireRole(), async (c) => {
    const me = currentUser(c);
    const input = await body(c, changePw);
    const u = db.select().from(users).where(eq(users.id, me.id)).get();
    if (!u || !(await verifyPassword(input.oldPassword, u.passwordHash)))
      throw new AppError(400, "PASSWORD_SALAH", "Password lama tidak cocok.");
    db.update(users)
      .set({
        passwordHash: await hashPassword(u.role, input.newPassword),
        mustChangePassword: false,
        plainInitialPassword: null,
        updatedAt: Date.now(),
      })
      .where(eq(users.id, me.id))
      .run();
    revokeUserSessions(db, me.id);
    createLoginSession(db, c, me.id);
    audit(db, me.id, "change_password", "user", me.id);
    return c.json({ ok: true });
  });
  return r;
}
