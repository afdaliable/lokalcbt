import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fakeClock } from "@lokalcbt/shared";
import { eq } from "drizzle-orm";
import { zipSync } from "fflate";
import { listenWithFallback, loadConfig } from "../src/config";
import { createDb } from "../src/db/client";
import { classes, examSessions, exams, questions, users } from "../src/db/schema";
import { storeMedia } from "../src/lib/media";
import { setSetting } from "../src/lib/settings";
import { seedDemo } from "../src/modules/demo";
import { BackupStore, applyPendingRestore } from "../src/modules/system/backups";
import { UpdateCheck } from "../src/modules/system/updates";
import { addUser, call, login, makeApp } from "./helpers";

const MINUTE = 60_000;
const scratch: string[] = [];
const dirs = () => {
  const dataDir = mkdtempSync(join(tmpdir(), "lcbt-system-"));
  scratch.push(dataDir);
  return loadConfig(["--data-dir", dataDir], {});
};
afterEach(() => {
  for (const dir of scratch.splice(0)) rmSync(dir, { recursive: true, force: true });
});

test("config priority and fallback from an occupied port", () => {
  const conf = dirs();
  expect(conf.port).toBe(8080);
  const blocked = Bun.serve({ port: 0, fetch: () => new Response() });
  try {
    const port = blocked.port ?? 8080;
    expect(loadConfig(["--data-dir", conf.dataDir, "--port", "8010"], { PORT: "8030" }).port).toBe(
      8010,
    );
    const server = listenWithFallback(port, (candidate) =>
      Bun.serve({ port: candidate, fetch: () => new Response() }),
    );
    try {
      expect(server.port).toBeGreaterThanOrEqual(8081);
      expect(server.port).toBeLessThanOrEqual(8090);
    } finally {
      server.stop(true);
    }
  } finally {
    blocked.stop(true);
  }
});

test("automatic backup uses 24 hours idle, 30 minutes open, and retains 48", () => {
  const { dataDir } = dirs();
  const db = createDb(":memory:");
  const clock = fakeClock(Date.UTC(2026, 0, 1));
  const store = new BackupStore(db, dataDir, clock);
  try {
    store.tick();
    clock.advance(30 * MINUTE);
    store.tick();
    expect(store.list()).toHaveLength(1);
    clock.advance((24 * 60 - 30) * MINUTE);
    store.tick();
    expect(store.list()).toHaveLength(2);
    db.insert(exams).values({ id: "exam", name: "Ujian", durationMinutes: 60 }).run();
    db.insert(examSessions)
      .values({
        id: "session",
        examId: "exam",
        name: "Sesi",
        status: "open",
        startsAt: 0,
        endsAt: 60 * MINUTE,
        token: "ABCDEF",
        tokenRotatedAt: 0,
      })
      .run();
    clock.advance(29 * MINUTE);
    store.tick();
    expect(store.list()).toHaveLength(2);
    clock.advance(MINUTE);
    store.tick();
    expect(store.list()).toHaveLength(3);
    const first = store.list().at(-1)?.file ?? "";
    for (let i = 0; i < 48; i++) {
      clock.advance(30 * MINUTE);
      store.tick();
    }
    expect(store.list()).toHaveLength(48);
    expect(() => store.download(first)).toThrow("Cadangan tidak ditemukan");
    expect(() => store.download("../config.json")).toThrow("Cadangan tidak ditemukan");
  } finally {
    db.sqlite.close();
  }
});

test("ZIP restore reinstates identical SQLite rows and media with a safety backup", () => {
  const { dataDir } = dirs();
  const dbPath = join(dataDir, "lokalcbt.db");
  const db = createDb(dbPath);
  const store = new BackupStore(db, dataDir, fakeClock(Date.UTC(2026, 0, 1)));
  const hashRows = (database: ReturnType<typeof createDb>) => {
    const tables = database.sqlite
      .query<{ name: string }, []>(
        "SELECT name FROM sqlite_schema WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
      )
      .all();
    const contents = tables.map(({ name }) =>
      database.sqlite.query(`SELECT * FROM "${name}" ORDER BY rowid`).all(),
    );
    return new Bun.CryptoHasher("sha256").update(JSON.stringify(contents)).digest("hex");
  };
  const bytes = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg" />');
  const mediaDir = join(dataDir, "media");
  const { sha } = storeMedia(db, mediaDir, bytes, "example.svg");
  db.insert(classes).values({ id: "original", name: "X-1" }).run();
  const before = hashRows(db);
  const backup = store.create();
  db.insert(classes).values({ id: "new", name: "X-2" }).run();
  rmSync(join(mediaDir, sha));
  expect(() => store.prepareRestore(zipSync({ "../config.json": bytes }))).toThrow(
    "Cadangan tidak valid",
  );
  const stage = store.prepareRestore(readFileSync(join(dataDir, "backups", backup.zip)));
  store.commitRestore(stage);
  expect(store.list()).toHaveLength(2);
  db.sqlite.close();
  expect(applyPendingRestore(dataDir)).toBe(true);
  expect(applyPendingRestore(dataDir)).toBe(false);
  const restored = createDb(dbPath);
  try {
    expect(hashRows(restored)).toBe(before);
    expect(new Uint8Array(readFileSync(join(mediaDir, sha)))).toEqual(bytes);
  } finally {
    restored.sqlite.close();
  }
});

test("demo is opt-in, requires an empty database and covers all six types", async () => {
  const { dataDir } = dirs();
  const mediaDir = join(dataDir, "media");
  const db = createDb(":memory:");
  try {
    expect(db.select().from(users).all()).toHaveLength(0);
    expect(await seedDemo(db, mediaDir)).toBe(true);
    const rows = db.select().from(questions).all();
    expect(rows).toHaveLength(90);
    expect(new Set(rows.map((row) => row.type)).size).toBe(6);
    expect(db.select().from(exams).all()).toHaveLength(2);
    expect(db.select().from(examSessions).all()).toHaveLength(1);
    expect(
      db.select().from(users).where(eq(users.username, "admin")).get()?.mustChangePassword,
    ).toBe(true);
    expect(await seedDemo(db, mediaDir)).toBe(false);
    expect(db.select().from(questions).all()).toHaveLength(90);
  } finally {
    db.sqlite.close();
  }
}, 15_000);

test("student UA policy applies to login, student and attempts, not staff", async () => {
  const ctx = await makeApp();
  await addUser(ctx, "student");
  await addUser(ctx, "admin");
  const student = await login(ctx, "student");
  setSetting(ctx.db, "allowed_user_agent_contains", "SchoolBrowser");
  const blocked = await call(ctx, "POST", "/api/auth/login", {
    json: { username: "student", password: "password123" },
  });
  expect(blocked.status).toBe(403);
  expect((await blocked.json()).error.code).toBe("BROWSER_SISWA");
  for (const path of ["/api/student/sessions", "/api/attempts/example/package"])
    expect((await call(ctx, "GET", path, { cookie: student })).status).toBe(403);
  expect(
    (
      await call(ctx, "GET", "/api/student/sessions", {
        cookie: student,
        headers: { "User-Agent": "SchoolBrowser/1" },
      })
    ).status,
  ).toBe(200);
  expect(await login(ctx, "admin")).toBeTruthy();
});

test("flagged admin cannot access operator routes until password changes", async () => {
  const ctx = await makeApp();
  const id = await addUser(ctx, "admin");
  ctx.db.update(users).set({ mustChangePassword: true }).where(eq(users.id, id)).run();
  const cookie = await login(ctx, "admin");
  const res = await call(ctx, "GET", "/api/settings", { cookie });
  expect(res.status).toBe(403);
  expect((await res.json()).error.code).toBe("GANTI_PASSWORD");
  const changed = await call(ctx, "POST", "/api/auth/change-password", {
    cookie,
    json: { oldPassword: "password123", newPassword: "newPassword123" },
  });
  expect(changed.status).toBe(200);
  const newCookie = await login(ctx, "admin", "newPassword123");
  expect((await call(ctx, "GET", "/api/settings", { cookie: newCookie })).status).toBe(200);
});

test("update check is disabled by default and fails silently when GitHub is unavailable", async () => {
  let calls = 0;
  const updates = new UpdateCheck("0.1.0", async () => {
    calls++;
    return Response.json({ tag_name: "v0.2.0" });
  });
  expect(await updates.check(false)).toBeNull();
  expect(calls).toBe(0);
  expect(await updates.check(true)).toEqual({
    version: "0.2.0",
    url: "https://github.com/afdaliable/lokalcbt/releases/tag/v0.2.0",
  });
  await updates.check(true);
  expect(calls).toBe(1);
  const offline = new UpdateCheck("0.1.0", async () => {
    throw new Error("offline");
  });
  expect(await offline.check(true)).toBeNull();
});
