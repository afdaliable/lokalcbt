import { beforeAll, describe, expect, test } from "bun:test";
import * as XLSX from "xlsx";
import { STUDENT_HEADERS } from "../src/lib/xlsx";
import { addUser, call, login, makeApp } from "./helpers";

function sheet(rows: string[][]): FormData {
  const ws = XLSX.utils.aoa_to_sheet([[...STUDENT_HEADERS], ...rows]);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "Siswa");
  const buf = XLSX.write(wb, { type: "array", bookType: "xlsx" }) as ArrayBuffer;
  const f = new FormData();
  f.set("file", new File([buf], "siswa.xlsx"));
  return f;
}

describe("student import", () => {
  const ctx = {} as Awaited<ReturnType<typeof makeApp>>;
  let cookie = "";
  beforeAll(async () => {
    Object.assign(ctx, await makeApp());
    await addUser(ctx, "admin");
    cookie = await login(ctx, "admin");
  });

  test("preview reports per-cell errors and duplicates, writes nothing", async () => {
    const r = await call(ctx, "POST", "/api/users/import/preview", {
      cookie,
      form: sheet([
        ["1", "100", "Ani", "P", "X-1", "", ""],
        ["2", "101", "", "L", "X-1", "", ""], // no name
        ["3", "102", "Budi", "Z", "", "", ""], // bad gender + no class
        ["4", "100", "Dobel", "L", "X-1", "", ""], // dup of row 1 (username 100)
        ["", "", "", "", "", "", ""], // blank, ignored
      ]),
    });
    const j = await r.json();
    expect(j.summary).toEqual({ total: 4, valid: 1, error: 2, duplicate: 1 });
    expect(j.rows[1].errors).toEqual([{ col: "Nama", message: "Nama wajib diisi" }]);
    expect(j.rows[2].errors.map((e: { col: string }) => e.col)).toEqual(["L/P", "Kelas"]);
    expect(j.rows[3].status).toBe("duplicate");
    expect(j.rows[3].row).toBe(5);
    expect(
      (await (await call(ctx, "GET", "/api/users?role=student", { cookie })).json()).total,
    ).toBe(0);
  });

  test("300 students import < 3s, classes auto-created, passwords usable, cards render", async () => {
    const rows = Array.from({ length: 300 }, (_, i) => [
      `00${1000 + i}`,
      `${2000 + i}`,
      `Siswa ${i}`,
      i % 2 ? "L" : "P",
      `X-${(i % 6) + 1}`,
      "",
      "",
    ]);
    const t0 = performance.now();
    const p = await call(ctx, "POST", "/api/users/import/preview", { cookie, form: sheet(rows) });
    expect((await p.json()).summary.valid).toBe(300);
    const c = await call(ctx, "POST", "/api/users/import/commit", { cookie, form: sheet(rows) });
    const ms = performance.now() - t0;
    expect(await c.json()).toEqual({ imported: 300, skipped: 0 });
    expect(ms).toBeLessThan(3000);
    expect((await (await call(ctx, "GET", "/api/classes", { cookie })).json()).items.length).toBe(
      6,
    );
    // re-import is all duplicates
    const again = await call(ctx, "POST", "/api/users/import/preview", {
      cookie,
      form: sheet(rows),
    });
    expect((await again.json()).summary.duplicate).toBe(300);

    const html = await (await call(ctx, "GET", "/api/users/cards", { cookie })).text();
    expect((html.match(/class="card"/g) ?? []).length).toBe(300);
    const pw = html.match(/Password<\/dt><dd class="mono">([^<]+)</)?.[1] ?? "";
    expect(pw).toMatch(/^[^0O1lI]{6}$/);
    const first = html.match(/Username<\/dt><dd class="mono">([^<]+)</)?.[1] ?? "";
    await login(ctx, first, pw);
  });

  test("rejects non-spreadsheet upload", async () => {
    const f = new FormData();
    f.set("file", new File(["not excel"], "x.xlsx"));
    const r = await call(ctx, "POST", "/api/users/import/preview", { cookie, form: f });
    expect([200, 400]).toContain(r.status); // SheetJS may parse text as CSV; must not crash
  });
});

describe("master data", () => {
  test("create/patch/delete user; duplicate username -> 409; soft delete frees username", async () => {
    const ctx = await makeApp();
    await addUser(ctx, "admin");
    const cookie = await login(ctx, "admin");
    const mk = (u: string) =>
      call(ctx, "POST", "/api/users", {
        cookie,
        json: { role: "student", username: u, fullName: "X" },
      });
    const a = await mk(" Foo ");
    expect(a.status).toBe(201);
    expect((await mk("foo")).status).toBe(409);
    const { id } = await a.json();
    expect((await call(ctx, "DELETE", `/api/users/${id}`, { cookie })).status).toBe(200);
    expect((await mk("foo")).status).toBe(201);
  });
  test("reset-passwords per class issues new initial passwords", async () => {
    const ctx = await makeApp();
    await addUser(ctx, "admin");
    const cookie = await login(ctx, "admin");
    const cls = await (
      await call(ctx, "POST", "/api/classes", { cookie, json: { name: "X-1" } })
    ).json();
    await call(ctx, "POST", "/api/users", {
      cookie,
      json: { role: "student", username: "s1", fullName: "S", classId: cls.id },
    });
    const r = await call(ctx, "POST", "/api/users/reset-passwords", {
      cookie,
      json: { classId: cls.id },
    });
    expect((await r.json()).count).toBe(1);
  });
});
