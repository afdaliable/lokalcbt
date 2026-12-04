import { describe, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createDb } from "../src/db/client";

describe("db", () => {
  const dir = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), "lcbt-"));
  const db = createDb(join(dir, "t.db"));
  const pragma = (n: string) =>
    Object.values(db.sqlite.query(`PRAGMA ${n}`).get() as Record<string, unknown>)[0];

  test("pragmas applied", () => {
    expect(pragma("journal_mode")).toBe("wal");
    expect(pragma("synchronous")).toBe(1);
    expect(pragma("busy_timeout")).toBe(5000);
    expect(pragma("foreign_keys")).toBe(1);
  });
  test("migrations are idempotent", () => {
    expect(() => createDb(join(dir, "t.db"))).not.toThrow();
  });
  test("username unique only among non-deleted", () => {
    const ins = (u: string, del: number | null) =>
      db.sqlite
        .query(
          "INSERT INTO users (id,role,username,full_name,password_hash,active,must_change_password,created_at,updated_at,deleted_at) VALUES (?,?,?,?,?,1,0,1,1,?)",
        )
        .run(crypto.randomUUID(), "student", u, "x", "h", del);
    ins("a", 5);
    ins("a", null);
    expect(() => ins("a", null)).toThrow();
    ins("a", 6);
  });
  test("foreign keys enforced", () => {
    expect(() =>
      db.sqlite
        .query("INSERT INTO exam_items (exam_id,question_id,position,points) VALUES ('x','y',1,1)")
        .run(),
    ).toThrow();
  });
});
