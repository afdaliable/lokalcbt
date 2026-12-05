import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createDb, migrate } from "../src/db/client";
import { migrations } from "../src/db/migrations.gen";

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
  test("question order migration preserves existing per-bank chronology with stable ties", () => {
    const old = new Database(":memory:");
    const init = migrations.find((migration) => migration.tag === "0000_init");
    if (!init) throw new Error("Missing initial migration");
    old.exec(init.sql);
    old.exec("CREATE TABLE _migrations (tag TEXT PRIMARY KEY, applied_at INTEGER NOT NULL)");
    old.exec("INSERT INTO _migrations VALUES ('0000_init', 1)");
    old.exec(
      "INSERT INTO question_banks (id, name, created_at, updated_at) VALUES ('a', 'A', 1, 1), ('b', 'B', 1, 1)",
    );
    const insert = old.query(
      "INSERT INTO questions (id, bank_id, type, stem_md, answer_key_json, created_at, updated_at) VALUES (?, ?, 'essay', 'soal', '{}', ?, 1)",
    );
    insert.run("q3", "a", 2);
    insert.run("q2", "a", 1);
    insert.run("q1", "a", 1);
    insert.run("q4", "b", 1);
    migrate(old);
    expect(
      old.query("SELECT id, sort_order, archived_at FROM questions ORDER BY id").all(),
    ).toEqual([
      { id: "q1", sort_order: 1, archived_at: null },
      { id: "q2", sort_order: 2, archived_at: null },
      { id: "q3", sort_order: 3, archived_at: null },
      { id: "q4", sort_order: 1, archived_at: null },
    ]);
    old.close();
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
