import type { Role } from "@lokalcbt/shared";
import { and, eq, gt, isNull } from "drizzle-orm";
import type { Context, MiddlewareHandler } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { ulid } from "ulid";
import type { Db } from "../db/client";
import { loginSessions, users } from "../db/schema";
import { resolveClientIp } from "../lib/client-ip";
import { AppError } from "../lib/http";

export type AuthUser = {
  id: string;
  role: Role;
  username: string;
  fullName: string;
  classId: string | null;
  mustChangePassword: boolean;
};
export type Env = {
  Variables: {
    user: AuthUser | null;
    loginSessionId: string | null;
    loginDeviceId: string | null;
    socketIp: string | null;
  };
};

const COOKIE = "lcbt_session";
const HOURS_12 = 12 * 3600_000;

const sha256 = (s: string) => new Bun.CryptoHasher("sha256").update(s).digest("hex");
const newToken = () => Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("hex");

export function createLoginSession(
  db: Db,
  c: Context,
  userId: string,
  deviceId?: string,
  trustProxy = false,
) {
  const token = newToken();
  const now = Date.now();
  db.insert(loginSessions)
    .values({
      id: ulid(),
      userId,
      tokenHash: sha256(token),
      deviceId: deviceId ?? null,
      ip: resolveClientIp(c, trustProxy),
      createdAt: now,
      expiresAt: now + HOURS_12,
    })
    .run();
  setCookie(c, COOKIE, token, {
    httpOnly: true,
    sameSite: "Lax",
    path: "/",
    maxAge: HOURS_12 / 1000,
  });
}

export function revokeUserSessions(db: Pick<Db, "update">, userId: string, clearDevice = false) {
  db.update(loginSessions)
    .set({ revokedAt: Date.now(), ...(clearDevice ? { deviceId: null } : {}) })
    .where(and(eq(loginSessions.userId, userId), isNull(loginSessions.revokedAt)))
    .run();
}

export function endSession(db: Db, c: Context) {
  const token = getCookie(c, COOKIE);
  if (token)
    db.update(loginSessions)
      .set({ revokedAt: Date.now() })
      .where(eq(loginSessions.tokenHash, sha256(token)))
      .run();
  deleteCookie(c, COOKIE, { path: "/" });
}

/** Resolve the cookie to a user (or null). Never rejects: guards decide. */
export const authenticate =
  (db: Db): MiddlewareHandler<Env> =>
  async (c, next) => {
    let user: AuthUser | null = null;
    let loginSessionId: string | null = null;
    let loginDeviceId: string | null = null;
    const token = getCookie(c, COOKIE);
    if (token) {
      const row = db
        .select({
          id: users.id,
          role: users.role,
          username: users.username,
          fullName: users.fullName,
          classId: users.classId,
          mustChangePassword: users.mustChangePassword,
          active: users.active,
          loginSessionId: loginSessions.id,
          loginDeviceId: loginSessions.deviceId,
        })
        .from(loginSessions)
        .innerJoin(users, eq(users.id, loginSessions.userId))
        .where(
          and(
            eq(loginSessions.tokenHash, sha256(token)),
            isNull(loginSessions.revokedAt),
            gt(loginSessions.expiresAt, Date.now()),
            isNull(users.deletedAt),
          ),
        )
        .get();
      if (row?.active) {
        const { active: _a, loginSessionId: lsid, loginDeviceId: ldid, ...u } = row;
        user = u;
        loginSessionId = lsid;
        loginDeviceId = ldid;
      }
    }
    c.set("user", user);
    c.set("loginSessionId", loginSessionId);
    c.set("loginDeviceId", loginDeviceId);
    await next();
  };

/** Deny by default: every module router is mounted behind this. */
export const requireRole =
  (...roles: Role[]): MiddlewareHandler<Env> =>
  async (c, next) => {
    const user = c.get("user");
    if (!user) throw new AppError(401, "BELUM_LOGIN", "Silakan login terlebih dahulu.");
    if (roles.length > 0 && !roles.includes(user.role))
      throw new AppError(403, "DILARANG", "Kamu tidak punya akses ke halaman ini.");
    await next();
  };

export const currentUser = (c: Context<Env>): AuthUser => {
  const u = c.get("user");
  if (!u) throw new AppError(401, "BELUM_LOGIN", "Silakan login terlebih dahulu.");
  return u;
};

/** CSRF: non-GET needs X-Requested-With and, when Origin is present, it must match Host. */
export const csrf: MiddlewareHandler = async (c, next) => {
  if (!["GET", "HEAD", "OPTIONS"].includes(c.req.method)) {
    if (!c.req.header("x-requested-with"))
      throw new AppError(403, "CSRF", "Permintaan ditolak (header keamanan tidak ada).");
    const origin = c.req.header("origin");
    if (origin) {
      const parsed = URL.parse(origin);
      if (!parsed || parsed.host !== c.req.header("host"))
        throw new AppError(403, "CSRF", "Permintaan ditolak (asal tidak cocok).");
    }
  }
  await next();
};
