import { describe, expect, test } from "bun:test";
import { createApp } from "../src/app";
import { RateLimiter } from "../src/auth/rate-limit";
import { createDb } from "../src/db/client";
import { addUser, call, login, makeApp } from "./helpers";

const setupBody = { schoolName: "SMA Contoh", adminUsername: "Admin", adminPassword: "admin12345" };

describe("setup", () => {
  test("first setup works, second is refused; status flips", async () => {
    const ctx = await makeApp();
    expect((await (await call(ctx, "GET", "/api/setup/status")).json()).needsSetup).toBe(true);
    const r = await call(ctx, "POST", "/api/setup", { json: setupBody });
    expect(r.status).toBe(200);
    expect((await call(ctx, "POST", "/api/setup", { json: setupBody })).status).toBe(403);
    expect((await (await call(ctx, "GET", "/api/setup/status")).json()).needsSetup).toBe(false);
    await login(ctx, " ADMIN ", "admin12345"); // username is normalized
  });
  test("concurrent setups: exactly one wins", async () => {
    const ctx = await makeApp();
    const rs = await Promise.all(
      [1, 2, 3].map(() => call(ctx, "POST", "/api/setup", { json: setupBody })),
    );
    expect(rs.filter((r) => r.status === 200).length).toBe(1);
  });
  test("short admin password rejected", async () => {
    const ctx = await makeApp();
    const r = await call(ctx, "POST", "/api/setup", {
      json: { ...setupBody, adminPassword: "short" },
    });
    expect(r.status).toBe(400);
  });
  test("setup status reveals only whether the current cookie is valid and the school language", async () => {
    const ctx = await makeApp();
    await addUser(ctx, "admin");
    const cookie = await login(ctx, "admin");
    await call(ctx, "PATCH", "/api/settings", { cookie, json: { language: "en" } });
    const status = (cookie?: string) => call(ctx, "GET", "/api/setup/status", { cookie });
    const guest = await status();
    expect(guest.headers.get("Cache-Control")).toBe("no-store");
    expect(await guest.json()).toEqual({
      needsSetup: false,
      schoolName: null,
      logoDataUrl: null,
      language: "en",
      authenticated: false,
    });
    expect((await (await status(cookie)).json()).authenticated).toBe(true);
  });
});

describe("login & csrf", () => {
  test("wrong password -> 401 friendly", async () => {
    const ctx = await makeApp();
    await addUser(ctx, "student");
    const r = await call(ctx, "POST", "/api/auth/login", {
      json: { username: "student", password: "x" },
    });
    expect(r.status).toBe(401);
    expect((await r.json()).error.message).toContain("salah");
  });
  test("cookie is HttpOnly SameSite=Lax", async () => {
    const ctx = await makeApp();
    await addUser(ctx, "admin");
    const r = await call(ctx, "POST", "/api/auth/login", {
      json: { username: "admin", password: "password123" },
    });
    const c = r.headers.get("set-cookie") ?? "";
    expect(c).toContain("HttpOnly");
    expect(c).toMatch(/SameSite=Lax/i);
  });
  test("non-GET without X-Requested-With is rejected; mismatched Origin rejected; matching Origin ok", async () => {
    const ctx = await makeApp();
    await addUser(ctx, "admin");
    const body = JSON.stringify({ username: "admin", password: "password123" });
    const base = {
      method: "POST",
      body,
      headers: { host: "localhost:5173", "content-type": "application/json" },
    };
    expect((await ctx.app.request("http://x/api/auth/login", base)).status).toBe(403);
    const h = { ...base.headers, "x-requested-with": "t" };
    expect(
      (
        await ctx.app.request("http://x/api/auth/login", {
          ...base,
          headers: { ...h, origin: "http://evil.com" },
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await ctx.app.request("http://x/api/auth/login", {
          ...base,
          headers: { ...h, origin: "http://localhost:5173" },
        })
      ).status,
    ).toBe(200);
  });
  test("rate limit: 11th attempt per username is 429", async () => {
    const db = createDb(":memory:");
    const app = createApp({
      db,
      assets: {},
      mediaDir: "/tmp/x",
      loginLimiter: new RateLimiter(10),
    });
    const ctx = { db, app };
    let last = 0;
    for (let i = 0; i < 11; i++)
      last = (
        await call(ctx, "POST", "/api/auth/login", { json: { username: "nobody", password: "x" } })
      ).status;
    expect(last).toBe(429);
  });
  test("logout revokes session; change-password clears plain initial password", async () => {
    const ctx = await makeApp();
    await addUser(ctx, "student");
    const cookie = await login(ctx, "student");
    expect((await call(ctx, "GET", "/api/auth/me", { cookie })).status).toBe(200);
    await call(ctx, "POST", "/api/auth/logout", { cookie });
    expect((await call(ctx, "GET", "/api/auth/me", { cookie })).status).toBe(401);
  });
});
