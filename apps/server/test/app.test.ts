import { describe, expect, test } from "bun:test";
import { createApp } from "../src/app";
import { createDb } from "../src/db/client";

const tmp = `${import.meta.dir}/fixtures`;
const assets = {
  "web/index.html": `${tmp}/web.html`,
  "exam/index.html": `${tmp}/exam.html`,
  "exam/assets/a.js": `${tmp}/a.js`,
};
const app = createApp({ db: createDb(":memory:"), assets, mediaDir: "/tmp/x" });

describe("app routes", () => {
  test("health returns version", async () => {
    const r = await app.request("/api/health");
    expect(r.status).toBe(200);
    expect((await r.json()).version).toMatch(/^\d+\.\d+\.\d+/);
  });
  test("unknown api route is JSON 404, not SPA html", async () => {
    const r = await app.request("/api/nope");
    expect(r.status).toBe(404);
    expect((await r.json()).error.code).toBe("NOT_FOUND");
  });
  test("web and exam apps are served separately", async () => {
    expect(await (await app.request("/")).text()).toContain("WEB");
    expect(await (await app.request("/ujian/")).text()).toContain("EXAM");
    expect(await (await app.request("/ujian/deep/route")).text()).toContain("EXAM");
    expect(await (await app.request("/admin/route")).text()).toContain("WEB");
  });
  test("missing asset with extension is 404; hashed asset is immutable", async () => {
    expect((await app.request("/ujian/assets/x.js")).status).toBe(404);
    const r = await app.request("/ujian/assets/a.js");
    expect(r.headers.get("cache-control")).toContain("immutable");
  });
  test("security headers cover both SPAs and API errors without allowing inline scripts", async () => {
    for (const path of ["/", "/ujian/", "/api/nope"]) {
      const response = await app.request(path);
      const policy = response.headers.get("Content-Security-Policy");
      expect(policy).toContain("script-src 'self';");
      expect(policy).toContain("frame-ancestors 'none'");
      expect(response.headers.get("X-Content-Type-Options")).toBe("nosniff");
      expect(response.headers.get("Referrer-Policy")).toBe("same-origin");
    }
  });

  test("rejects requests beyond the API body limit before parsing JSON", async () => {
    const response = await app.request("/api/setup", {
      method: "POST",
      headers: { "X-Requested-With": "test", "Content-Type": "application/json" },
      body: JSON.stringify({ schoolName: "x".repeat(2 * 1024 * 1024) }),
    });
    expect(response.status).toBe(413);
    expect((await response.json()).error.code).toBe("FILE_BESAR");
  });
});
