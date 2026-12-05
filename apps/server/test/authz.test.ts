import { beforeAll, describe, expect, test } from "bun:test";
import { rows } from "./authz-matrix";
import { addUser, call, login, makeApp } from "./helpers";

describe("authorization matrix", () => {
  const ctx = {} as Awaited<ReturnType<typeof makeApp>>;
  const cookies: Record<string, string> = {};
  beforeAll(async () => {
    Object.assign(ctx, await makeApp());
    for (const role of ["admin", "teacher", "proctor", "student"] as const) {
      await addUser(ctx, role);
      cookies[role] = await login(ctx, role);
    }
  });

  for (const [method, path, expected, fixture] of rows)
    for (const who of ["anon", "admin", "teacher", "proctor", "student"] as const)
      test(`${method} ${path} as ${who} -> ${expected[who]}`, async () => {
        const cookie =
          fixture?.freshSession && who !== "anon" ? await login(ctx, who) : cookies[who];
        const r = await call(ctx, method, path, { cookie, json: fixture?.json });
        expect(r.status).toBe(expected[who]);
      });

  test("unknown api route is 404 JSON", async () => {
    const r = await call(ctx, "GET", "/api/zzz", { cookie: cookies.admin });
    expect(r.status).toBe(404);
  });
});
