import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { systemClock } from "@lokalcbt/shared";
import { ulid } from "ulid";
import { createApp } from "../src/app";
import { hashPassword } from "../src/auth/password";
import { RateLimiter } from "../src/auth/rate-limit";
import { createDb } from "../src/db/client";
import { users } from "../src/db/schema";
import { BackupStore } from "../src/modules/system/backups";

export async function makeApp(
  opts: Partial<
    Pick<
      Parameters<typeof createApp>[0],
      "clock" | "batchWriter" | "trustProxy" | "onAttemptSubmitted" | "loginLimiter"
    >
  > = {},
) {
  const db = createDb(":memory:");
  const dataDir = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), "lcbt-test-"));
  const mediaDir = join(dataDir, "media");
  mkdirSync(mediaDir);
  const app = createApp({
    db,
    assets: {},
    mediaDir,
    clock: opts.clock,
    batchWriter: opts.batchWriter,
    trustProxy: opts.trustProxy,
    onAttemptSubmitted: opts.onAttemptSubmitted,
    system: {
      backups: new BackupStore(db, dataDir, opts.clock ?? systemClock),
      dataDir,
      port: () => 8080,
      preferredPort: () => 8080,
      restore: async () => {},
    },
    loginLimiter: opts.loginLimiter ?? new RateLimiter(1000),
  });
  return { db, app, mediaDir };
}

type Ctx = Pick<Awaited<ReturnType<typeof makeApp>>, "db" | "app">;

export async function addUser(
  ctx: Ctx,
  role: "admin" | "teacher" | "proctor" | "student",
  username: string = role,
) {
  const id = ulid();
  ctx.db
    .insert(users)
    .values({
      id,
      role,
      username,
      fullName: `Test ${role}`,
      passwordHash: await hashPassword(role, "password123"),
    })
    .run();
  return id;
}

export async function login(ctx: Ctx, username: string, password = "password123"): Promise<string> {
  const r = await call(ctx, "POST", "/api/auth/login", { json: { username, password } });
  if (r.status !== 200) throw new Error(`login ${username} gagal: ${r.status}`);
  return (r.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
}

export function call(
  ctx: Ctx,
  method: string,
  path: string,
  o: { cookie?: string; json?: unknown; form?: FormData; headers?: Record<string, string> } = {},
) {
  const headers: Record<string, string> = {
    host: "localhost",
    "x-requested-with": "test",
    ...o.headers,
  };
  if (o.cookie) headers.cookie = o.cookie;
  let body: BodyInit | undefined;
  if (o.json !== undefined) {
    headers["content-type"] = "application/json";
    body = JSON.stringify(o.json);
  }
  if (o.form) body = o.form;
  return ctx.app.request(`http://localhost${path}`, { method, headers, body });
}
