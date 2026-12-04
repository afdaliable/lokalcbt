import {
  classInput,
  generatePassword,
  normalizeUsername,
  roomInput,
  subjectInput,
  userInput,
} from "@lokalcbt/shared";
import { and, asc, eq, isNull, like, ne, or, sql } from "drizzle-orm";
import type { SQLiteTable } from "drizzle-orm/sqlite-core";
import { Hono } from "hono";
import { ulid } from "ulid";
import { z } from "zod";
import { hashPassword } from "../../auth/password";
import { type Env, currentUser, requireRole, revokeUserSessions } from "../../auth/session";
import type { Db } from "../../db/client";
import { classes, rooms, subjects, users } from "../../db/schema";
import { audit } from "../../lib/audit";
import { AppError, body, parse } from "../../lib/http";

// biome-ignore lint/suspicious/noExplicitAny: generic over three simple master tables
type AnyTable = SQLiteTable & { id: any; deletedAt: any; name: any };

function crud(db: Db, name: string, table: AnyTable, schema: z.ZodType<Record<string, unknown>>) {
  // biome-ignore lint/suspicious/noExplicitAny: drizzle generics do not unify across tables
  const t = table as any;
  const r = new Hono<Env>();
  const writer = requireRole("admin");
  const duplicateNameMessage = "Nama sudah dipakai.";
  const checkName = (tx: Pick<Db, "select">, value: unknown, exceptId?: string) => {
    if (typeof value !== "string") return;
    const duplicate = tx
      .select({ id: table.id })
      .from(table)
      .where(
        and(
          eq(table.name, value),
          isNull(table.deletedAt),
          exceptId ? ne(table.id, exceptId) : undefined,
        ),
      )
      .get();
    if (duplicate) throw new AppError(409, "DUPLIKAT", duplicateNameMessage);
  };
  r.get("/", requireRole("admin", "teacher", "proctor"), (c) =>
    c.json({
      items: db.select().from(t).where(isNull(table.deletedAt)).all(),
    }),
  );
  r.post("/", writer, async (c) => {
    const data = await body(c, schema);
    const id = ulid();
    uniqueGuard(
      () =>
        db.transaction(
          (tx) => {
            checkName(tx, data.name);
            tx.insert(t)
              .values({ id, ...data })
              .run();
          },
          { behavior: "immediate" },
        ),
      duplicateNameMessage,
    );
    audit(db, currentUser(c).id, "create", name, id, data);
    return c.json({ id }, 201);
  });
  r.patch("/:id", writer, async (c) => {
    const data = await body(c, (schema as z.ZodObject<z.ZodRawShape>).partial());
    const id = c.req.param("id");
    uniqueGuard(
      () =>
        db.transaction(
          (tx) => {
            checkName(tx, data.name, id);
            tx.update(t)
              .set({ ...data, updatedAt: Date.now() })
              .where(eq(table.id, id))
              .run();
          },
          { behavior: "immediate" },
        ),
      duplicateNameMessage,
    );
    audit(db, currentUser(c).id, "update", name, id, data);
    return c.json({ ok: true });
  });
  r.delete("/:id", writer, (c) => {
    db.update(t)
      .set({ deletedAt: Date.now() })
      .where(eq(table.id, c.req.param("id")))
      .run();
    audit(db, currentUser(c).id, "delete", name, c.req.param("id"));
    return c.json({ ok: true });
  });
  return r;
}

/** Wrap known unique-index violations into friendly errors. */
function uniqueGuard<T>(fn: () => T, message = "Username atau nama sudah dipakai."): T {
  try {
    return fn();
  } catch (e) {
    if (String(e).includes("UNIQUE")) throw new AppError(409, "DUPLIKAT", message);
    throw e;
  }
}

const publicUser = {
  id: users.id,
  role: users.role,
  username: users.username,
  fullName: users.fullName,
  nisn: users.nisn,
  nis: users.nis,
  nip: users.nip,
  gender: users.gender,
  classId: users.classId,
  active: users.active,
  hasInitialPassword: sql<boolean>`${users.plainInitialPassword} is not null`,
};

export function masterRoutes(db: Db) {
  const r = new Hono<Env>();
  r.route("/classes", crud(db, "class", classes, classInput));
  r.route("/rooms", crud(db, "room", rooms, roomInput));
  r.route("/subjects", crud(db, "subject", subjects, subjectInput));

  const u = new Hono<Env>();
  u.use("*", requireRole("admin"));
  u.get("/", (c) => {
    const { role, classId, q } = c.req.query();
    const limit = Math.min(Number(c.req.query("limit") ?? 100), 500);
    const offset = Number(c.req.query("offset") ?? 0);
    const conds = [isNull(users.deletedAt)];
    if (role) conds.push(eq(users.role, role as "admin"));
    if (classId) conds.push(eq(users.classId, classId));
    if (q) {
      const like_ = `%${q}%`;
      const m = or(
        like(users.fullName, like_),
        like(users.username, like_),
        like(users.nis, like_),
        like(users.nisn, like_),
      );
      if (m) conds.push(m);
    }
    const where = and(...conds);
    const items = db
      .select(publicUser)
      .from(users)
      .where(where)
      .orderBy(asc(users.fullName))
      .limit(limit)
      .offset(offset)
      .all();
    const total = db.select({ n: sql<number>`count(*)` }).from(users).where(where).get()?.n ?? 0;
    return c.json({ items, total });
  });
  u.post("/", async (c) => {
    const input = await body(c, userInput);
    const password = input.password ?? generatePassword();
    const id = ulid();
    const hash = await hashPassword(input.role, password);
    uniqueGuard(() =>
      db
        .insert(users)
        .values({
          id,
          role: input.role,
          username: normalizeUsername(input.username),
          fullName: input.fullName,
          passwordHash: hash,
          nisn: input.nisn ?? null,
          nis: input.nis ?? null,
          nip: input.nip ?? null,
          gender: input.gender ?? null,
          classId: input.classId ?? null,
          active: input.active,
          plainInitialPassword: input.role === "student" ? password : null,
        })
        .run(),
    );
    audit(db, currentUser(c).id, "create", "user", id, {
      role: input.role,
      username: input.username,
    });
    return c.json({ id, password }, 201);
  });
  u.patch("/:id", async (c) => {
    const input = await body(c, userInput.omit({ role: true, password: true }).partial());
    const set: Record<string, unknown> = { ...input, updatedAt: Date.now() };
    if (input.username) set.username = normalizeUsername(input.username);
    uniqueGuard(() =>
      db
        .update(users)
        .set(set)
        .where(eq(users.id, c.req.param("id")))
        .run(),
    );
    audit(db, currentUser(c).id, "update", "user", c.req.param("id"), input);
    return c.json({ ok: true });
  });
  u.delete("/:id", (c) => {
    const id = c.req.param("id");
    if (id === currentUser(c).id)
      throw new AppError(400, "DIRI_SENDIRI", "Tidak bisa menghapus akun sendiri.");
    db.update(users).set({ deletedAt: Date.now(), active: false }).where(eq(users.id, id)).run();
    revokeUserSessions(db, id);
    audit(db, currentUser(c).id, "delete", "user", id);
    return c.json({ ok: true });
  });
  u.post("/reset-passwords", async (c) => {
    const { classId } = parse(
      z.object({ classId: z.string().min(1) }),
      await c.req.json().catch(() => ({})),
    );
    const rows = db
      .select({ id: users.id })
      .from(users)
      .where(and(eq(users.classId, classId), eq(users.role, "student"), isNull(users.deletedAt)))
      .all();
    const fresh = await Promise.all(
      rows.map(async (s) => {
        const pw = generatePassword();
        return { id: s.id, pw, hash: await hashPassword("student", pw) };
      }),
    );
    db.transaction((tx) => {
      for (const f of fresh)
        tx.update(users)
          .set({
            passwordHash: f.hash,
            plainInitialPassword: f.pw,
            mustChangePassword: false,
            updatedAt: Date.now(),
          })
          .where(eq(users.id, f.id))
          .run();
    });
    for (const f of fresh) revokeUserSessions(db, f.id);
    audit(db, currentUser(c).id, "reset_passwords", "class", classId, { count: fresh.length });
    return c.json({ count: fresh.length });
  });
  r.route("/users", u);
  return r;
}
