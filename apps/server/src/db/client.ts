import { Database } from "bun:sqlite";
import { drizzle } from "drizzle-orm/bun-sqlite";
import { migrations } from "./migrations.gen";
import * as schema from "./schema";

export type Db = ReturnType<typeof createDb>;

/** Open a SQLite file (or ":memory:") with the required pragmas and apply migrations. */
export function createDb(path: string) {
  const sqlite = new Database(path, { create: true });
  sqlite.exec("PRAGMA journal_mode = WAL");
  sqlite.exec("PRAGMA synchronous = NORMAL");
  sqlite.exec("PRAGMA busy_timeout = 5000");
  sqlite.exec("PRAGMA foreign_keys = ON");
  migrate(sqlite);
  return Object.assign(drizzle(sqlite, { schema }), { sqlite });
}

/** Apply pending migrations; each runs in its own transaction and is recorded by tag. */
export function migrate(sqlite: Database) {
  sqlite.exec(
    "CREATE TABLE IF NOT EXISTS _migrations (tag TEXT PRIMARY KEY, applied_at INTEGER NOT NULL)",
  );
  const done = new Set(
    sqlite
      .query<{ tag: string }, []>("SELECT tag FROM _migrations")
      .all()
      .map((r) => r.tag),
  );
  for (const m of migrations) {
    if (done.has(m.tag)) continue;
    sqlite.transaction(() => {
      for (const stmt of m.sql.split("--> statement-breakpoint"))
        if (stmt.trim()) sqlite.exec(stmt);
      sqlite
        .query("INSERT INTO _migrations (tag, applied_at) VALUES (?, ?)")
        .run(m.tag, Date.now());
    })();
  }
}
