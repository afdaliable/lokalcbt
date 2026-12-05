import { generatePassword, guessGradeLevel, normalizeUsername } from "@lokalcbt/shared";
import { and, eq, inArray, isNull } from "drizzle-orm";
import { Hono } from "hono";
import { ulid } from "ulid";
import { hashPassword } from "../../auth/password";
import { type Env, currentUser, requireRole } from "../../auth/session";
import type { Db } from "../../db/client";
import { classes, users } from "../../db/schema";
import { audit } from "../../lib/audit";
import { AppError } from "../../lib/http";
import { readSheet, studentTemplate } from "../../lib/xlsx";

export type CellError = { col: string; message: string };
export type ImportRow = {
  row: number; // spreadsheet row number (header = 1)
  nisn: string;
  nis: string;
  name: string;
  gender: "L" | "P" | null;
  className: string;
  username: string;
  password: string;
  errors: CellError[];
  status: "valid" | "error" | "duplicate";
};

const MAX_BYTES = 5 * 1024 * 1024;

async function upload(c: { req: { formData(): Promise<FormData> } }): Promise<ArrayBuffer> {
  const form = await c.req.formData().catch(() => null);
  const f = form?.get("file");
  if (!(f instanceof File))
    throw new AppError(400, "FILE_KOSONG", "Pilih file Excel (.xlsx) terlebih dahulu.");
  if (f.size > MAX_BYTES)
    throw new AppError(413, "FILE_BESAR", "File terlalu besar (maksimal 5 MB).");
  return f.arrayBuffer();
}

export function parseStudentRows(db: Db, data: ArrayBuffer): ImportRow[] {
  let raw: Record<string, string>[];
  try {
    raw = readSheet(data);
  } catch (error) {
    if (error instanceof AppError && error.status === 413) throw error;
    throw new AppError(
      400,
      "FILE_RUSAK",
      "File tidak bisa dibaca. Pastikan formatnya .xlsx sesuai template.",
    );
  }
  const existing = new Set(
    db
      .select({ u: users.username })
      .from(users)
      .where(isNull(users.deletedAt))
      .all()
      .map((r) => r.u),
  );
  const seen = new Set<string>();
  const rows: ImportRow[] = [];
  raw.forEach((r, i) => {
    const nisn = r.nisn ?? "";
    const nis = r.nis ?? "";
    const name = r.nama ?? "";
    if (!nisn && !nis && !name && !r.kelas) return; // blank line
    const gRaw = (r["l/p"] ?? "").toUpperCase();
    const errors: CellError[] = [];
    if (!name) errors.push({ col: "Nama", message: "Nama wajib diisi" });
    if (gRaw && gRaw !== "L" && gRaw !== "P") errors.push({ col: "L/P", message: "Isi L atau P" });
    if (!r.kelas) errors.push({ col: "Kelas", message: "Kelas wajib diisi" });
    const username = normalizeUsername(r.username || nis || nisn);
    if (!username) errors.push({ col: "Username", message: "Isi Username, NIS, atau NISN" });
    let status: ImportRow["status"] = errors.length ? "error" : "valid";
    if (username && !errors.length) {
      if (existing.has(username)) {
        errors.push({ col: "Username", message: "Username sudah terdaftar" });
        status = "duplicate";
      } else if (seen.has(username)) {
        errors.push({ col: "Username", message: "Username dobel di dalam file" });
        status = "duplicate";
      }
    }
    if (username) seen.add(username);
    rows.push({
      row: i + 2,
      nisn,
      nis,
      name,
      gender: gRaw === "L" || gRaw === "P" ? gRaw : null,
      className: r.kelas ?? "",
      username,
      password: r.password ?? "",
      errors,
      status,
    });
  });
  return rows;
}

export function importRoutes(db: Db) {
  const r = new Hono<Env>();
  r.use("*", requireRole("admin"));

  r.get(
    "/import/template",
    () =>
      new Response(studentTemplate() as BodyInit, {
        headers: {
          "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          "Content-Disposition": 'attachment; filename="import-siswa.xlsx"',
        },
      }),
  );

  r.post("/import/preview", async (c) => {
    const rows = parseStudentRows(db, await upload(c));
    const count = (s: ImportRow["status"]) => rows.filter((x) => x.status === s).length;
    return c.json({
      rows,
      summary: {
        total: rows.length,
        valid: count("valid"),
        error: count("error"),
        duplicate: count("duplicate"),
      },
    });
  });

  r.post("/import/commit", async (c) => {
    const rows = parseStudentRows(db, await upload(c));
    const valid = rows.filter((x) => x.status === "valid");
    // Hash outside the transaction (async + CPU-heavy), in parallel.
    const prepared = await Promise.all(
      valid.map(async (x) => {
        const password = x.password || generatePassword();
        return { ...x, password, hash: await hashPassword("student", password) };
      }),
    );
    const classIds = new Map<string, string>();
    db.transaction((tx) => {
      const names = [...new Set(prepared.map((x) => x.className))];
      if (names.length)
        for (const row of tx
          .select({ id: classes.id, name: classes.name })
          .from(classes)
          .where(and(inArray(classes.name, names), isNull(classes.deletedAt)))
          .all())
          classIds.set(row.name, row.id);
      for (const name of names) {
        if (classIds.has(name)) continue;
        const id = ulid();
        tx.insert(classes)
          .values({ id, name, gradeLevel: guessGradeLevel(name) })
          .run();
        classIds.set(name, id);
      }
      for (const x of prepared)
        tx.insert(users)
          .values({
            id: ulid(),
            role: "student",
            username: x.username,
            fullName: x.name,
            passwordHash: x.hash,
            nisn: x.nisn || null,
            nis: x.nis || null,
            gender: x.gender,
            classId: classIds.get(x.className) ?? null,
            plainInitialPassword: x.password,
          })
          .run();
    });
    audit(db, currentUser(c).id, "import_students", "user", null, {
      imported: prepared.length,
      skipped: rows.length - prepared.length,
    });
    return c.json({ imported: prepared.length, skipped: rows.length - prepared.length });
  });
  return r;
}
