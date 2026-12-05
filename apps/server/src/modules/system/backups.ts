import { Database } from "bun:sqlite";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import type { Clock } from "@lokalcbt/shared";
import { unzipSync, zipSync } from "fflate";
import type { Db } from "../../db/client";
import { migrations } from "../../db/migrations.gen";
import { AppError } from "../../lib/http";

const MINUTE = 60_000;
const KEEP = 48;
export const MAX_RESTORE_BYTES = 256 * 1024 * 1024;
const MAX_ENTRIES = 20_000;
const DB = "lokalcbt.db";
const BACKUP = /^lokalcbt-\d{8}-\d{4}\.(?:db|zip)$/;
const MEDIA = /^[a-f0-9]{64}$/;
const PENDING = ".restore-pending";

const tooLarge = () => new AppError(413, "BACKUP_BESAR", "Cadangan melebihi batas 256 MB.");
const invalid = () =>
  new AppError(400, "BACKUP_TIDAK_VALID", "Cadangan tidak valid atau versinya tidak didukung.");

function basename(time: number) {
  const stamp = new Date(time).toISOString().replaceAll("-", "").replaceAll(":", "");
  return `lokalcbt-${stamp.slice(0, 8)}-${stamp.slice(9, 13)}`;
}

function validateDatabase(path: string) {
  const source = new Database(path, { readonly: true });
  const reference = new Database(":memory:");
  try {
    source.exec("PRAGMA trusted_schema = OFF");
    const tags = source
      .query<{ tag: string }, []>("SELECT tag FROM _migrations ORDER BY tag")
      .all();
    if (!tags.length || tags.some(({ tag }, i) => tag !== migrations[i]?.tag)) throw invalid();
    reference.exec("CREATE TABLE _migrations (tag TEXT PRIMARY KEY, applied_at INTEGER NOT NULL)");
    for (const migration of migrations.slice(0, tags.length))
      for (const statement of migration.sql.split("--> statement-breakpoint"))
        if (statement.trim()) reference.exec(statement);
    const schema = (db: Database) =>
      db.query("SELECT type, name, sql FROM sqlite_schema ORDER BY type, name").all();
    if (JSON.stringify(schema(source)) !== JSON.stringify(schema(reference))) throw invalid();
    const checks = source.query<{ integrity_check: string }, []>("PRAGMA integrity_check").all();
    if (checks.length !== 1 || checks[0]?.integrity_check !== "ok") throw invalid();
    if (source.query("PRAGMA foreign_key_check").get()) throw invalid();
    return source
      .query<{ sha256: string; size: number }, []>("SELECT sha256, size FROM media")
      .all();
  } finally {
    source.close();
    reference.close();
  }
}

export class BackupStore {
  private readonly dir: string;
  private readonly media: string;

  constructor(
    private readonly db: Db,
    private readonly dataDir: string,
    private readonly clock: Clock,
  ) {
    this.dir = join(dataDir, "backups");
    this.media = join(dataDir, "media");
    mkdirSync(this.dir, { recursive: true, mode: 0o700 });
  }

  openSessions() {
    return (
      this.db.sqlite.query("SELECT 1 FROM exam_sessions WHERE status = 'open' LIMIT 1").get() !==
      null
    );
  }

  activeParticipants(): number {
    return (
      this.db.sqlite
        .query<{ total: number }, []>(
          `SELECT count(*) AS total FROM session_participants p JOIN exam_sessions s ON s.id = p.session_id
       WHERE s.status = 'open' AND p.status = 'in_progress'`,
        )
        .get()?.total ?? 0
    );
  }

  list() {
    return readdirSync(this.dir, { withFileTypes: true })
      .filter((entry) => entry.isFile() && BACKUP.test(entry.name) && entry.name.endsWith(".db"))
      .map(({ name: file }) => {
        const { size, mtimeMs: createdAt } = statSync(join(this.dir, file));
        const zip = file.replace(/\.db$/, ".zip");
        return { file, size, createdAt, zip: existsSync(join(this.dir, zip)) ? zip : null };
      })
      .sort((a, b) => b.createdAt - a.createdAt || b.file.localeCompare(a.file));
  }

  create() {
    const now = this.clock.now();
    let time = now;
    while (existsSync(join(this.dir, `${basename(time)}.db`))) time += MINUTE;
    const stem = basename(time);
    const dbFile = join(this.dir, `${stem}.db`);
    const zipFile = join(this.dir, `${stem}.zip`);
    const stage = mkdtempSync(join(this.dir, ".backup-"));
    try {
      const snapshot = join(stage, DB);
      this.db.sqlite.query("VACUUM INTO ?").run(snapshot);
      chmodSync(snapshot, 0o600);
      let total = statSync(snapshot).size;
      if (total > MAX_RESTORE_BYTES) throw tooLarge();
      const entries: Record<string, Uint8Array> = { [DB]: readFileSync(snapshot) };
      for (const entry of existsSync(this.media)
        ? readdirSync(this.media, { withFileTypes: true })
        : []) {
        if (!entry.isFile() || !MEDIA.test(entry.name)) continue;
        const path = join(this.media, entry.name);
        total += statSync(path).size;
        if (total > MAX_RESTORE_BYTES || Object.keys(entries).length >= MAX_ENTRIES)
          throw tooLarge();
        entries[`media/${entry.name}`] = readFileSync(path);
      }
      const zip = zipSync(entries, { level: 0 });
      if (zip.byteLength > MAX_RESTORE_BYTES) throw tooLarge();
      const archive = join(stage, "backup.zip");
      writeFileSync(archive, zip, { mode: 0o600 });
      const stamp = new Date(now);
      utimesSync(snapshot, stamp, stamp);
      renameSync(archive, zipFile);
      renameSync(snapshot, dbFile);
    } catch (error) {
      rmSync(zipFile, { force: true });
      throw error;
    } finally {
      rmSync(stage, { recursive: true, force: true });
    }
    for (const old of this.list().slice(KEEP)) {
      rmSync(join(this.dir, old.file));
      if (old.zip) rmSync(join(this.dir, old.zip));
    }
    return { file: `${stem}.db`, zip: `${stem}.zip` };
  }

  tick() {
    const latest = this.list()[0];
    const delay = (this.openSessions() ? 30 : 24 * 60) * MINUTE;
    if (!latest || this.clock.now() - latest.createdAt >= delay) this.create();
  }

  download(file: string) {
    if (!BACKUP.test(file))
      throw new AppError(404, "BACKUP_TIDAK_ADA", "Cadangan tidak ditemukan.");
    const entry = readdirSync(this.dir, { withFileTypes: true }).find(
      (entry) => entry.name === file,
    );
    if (!entry?.isFile()) throw new AppError(404, "BACKUP_TIDAK_ADA", "Cadangan tidak ditemukan.");
    return Bun.file(join(this.dir, file));
  }

  prepareRestore(bytes: Uint8Array) {
    if (bytes.byteLength > MAX_RESTORE_BYTES) throw tooLarge();
    const stage = mkdtempSync(join(this.dataDir, ".restore-"));
    try {
      const sqliteMagic = "SQLite format 3\0";
      const isDb = (input: Uint8Array) =>
        new TextDecoder().decode(input.subarray(0, 16)) === sqliteMagic;
      let database: Uint8Array | undefined = bytes;
      let entries: Record<string, Uint8Array> | undefined;
      if (!isDb(bytes)) {
        let total = 0;
        const seen = new Set<string>();
        entries = unzipSync(bytes, {
          filter: ({ name, originalSize }) => {
            if (seen.has(name) || (name !== DB && !/^media\/[a-f0-9]{64}$/.test(name)))
              throw invalid();
            total += originalSize;
            seen.add(name);
            if (total > MAX_RESTORE_BYTES || seen.size > MAX_ENTRIES) throw tooLarge();
            return true;
          },
        });
        database = entries[DB];
      }
      if (!database || !isDb(database)) throw invalid();
      const dbPath = join(stage, DB);
      writeFileSync(dbPath, database, { mode: 0o600 });
      const mediaRows = validateDatabase(dbPath);
      if (entries) {
        const target = join(stage, "media");
        mkdirSync(target, { mode: 0o700 });
        for (const { sha256, size } of mediaRows) {
          if (!MEDIA.test(sha256)) throw invalid();
          const content = entries[`media/${sha256}`];
          if (
            !content ||
            content.byteLength !== size ||
            new Bun.CryptoHasher("sha256").update(content).digest("hex") !== sha256
          )
            throw invalid();
          writeFileSync(join(target, sha256), content, { mode: 0o600 });
        }
      }
      return stage;
    } catch (error) {
      rmSync(stage, { recursive: true, force: true });
      throw error instanceof AppError ? error : invalid();
    }
  }

  commitRestore(stage: string) {
    try {
      this.create();
      renameSync(stage, join(this.dataDir, PENDING));
    } catch (error) {
      rmSync(stage, { recursive: true, force: true });
      throw error;
    }
  }
}

export const RESTORE_EXIT_CODE = 75;

export function applyPendingRestore(dataDir: string) {
  const pending = join(dataDir, PENDING);
  if (!existsSync(pending)) return false;
  // A rename moves each item only once, so restarting after interrupted swaps resumes the restore.
  for (const name of [DB, "media"]) {
    const incoming = join(pending, name);
    if (!existsSync(incoming)) continue;
    const current = join(dataDir, name);
    const previous = join(pending, `previous-${name}`);
    if (name === DB)
      for (const suffix of ["-wal", "-shm", "-journal"]) rmSync(current + suffix, { force: true });
    if (existsSync(current)) renameSync(current, previous);
    renameSync(incoming, current);
  }
  rmSync(pending, { recursive: true, force: true });
  return true;
}
