import { readFileSync } from "node:fs";
import { join } from "node:path";
import { QUESTION_TYPES, type QuestionDraft, validateQuestion } from "@lokalcbt/shared";
import { and, asc, eq, isNotNull, isNull, like, max, sql } from "drizzle-orm";
import { zipSync } from "fflate";
import { Hono } from "hono";
import { ulid } from "ulid";
import { z } from "zod";
import { type AuthUser, type Env, currentUser, requireRole } from "../../auth/session";
import type { Db } from "../../db/client";
import { media, questionBanks, questions, stimuli, subjects } from "../../db/schema";
import { audit } from "../../lib/audit";
import { exportBankWorkbook, parseBankWorkbook } from "../../lib/bank-excel";
import {
  hashBytes,
  mapMediaText,
  mapQuestionMedia,
  readBankPackage,
  stableIds,
  writeBankPackage,
} from "../../lib/bank-package";
import { extractWordBank } from "../../lib/bank-word";
import { AppError, body, parse } from "../../lib/http";
import { findMedia, mediaLimit, sanitizeSvg, sniffMime, storeMedia } from "../../lib/media";
import { markdownKeys } from "../../lib/media-references";
import { readBoundedZip } from "../../lib/zip";

const bankInput = z.object({
  name: z.string().trim().min(1, "Nama bank soal wajib diisi"),
  subjectId: z.string().nullish(),
  gradeLevel: z.number().int().nullish(),
  description: z.string().nullish(),
});

const questionInput = z.object({
  type: z.enum(QUESTION_TYPES as [string, ...string[]]),
  stemMd: z.string(),
  explanationMd: z.string().nullish(),
  stimulusId: z.string().nullish(),
  options: z.unknown().default(null),
  answerKey: z.unknown().default({}),
  scoring: z.object({ mode: z.enum(["all_or_nothing", "proportional"]).optional() }).nullish(),
  defaultPoints: z.number().default(1),
  difficultyLabel: z.string().nullish(),
  tags: z.array(z.string().trim().min(1)).default([]),
});

const stimulusInput = z.object({
  title: z.string().trim().min(1, "Judul wajib diisi"),
  contentMd: z.string().min(1, "Isi wajib diisi"),
});

const moveInput = z.object({ direction: z.enum(["up", "down"]) });
const archiveFilter = z.enum(["true", "false"]).optional();
const questionOrder = [asc(questions.sortOrder), asc(questions.createdAt), asc(questions.id)];

function bankQuestions(bankId: string, archived = false) {
  return and(
    eq(questions.bankId, bankId),
    isNull(questions.deletedAt),
    archived ? isNotNull(questions.archivedAt) : isNull(questions.archivedAt),
  );
}

function nextQuestionOrder(db: Pick<Db, "select">, bankId: string) {
  const row = db
    .select({ last: max(questions.sortOrder) })
    .from(questions)
    .where(eq(questions.bankId, bankId))
    .get();
  return (row?.last ?? 0) + 1;
}

type QRow = typeof questions.$inferSelect;
const toApi = (r: QRow) => ({
  id: r.id,
  bankId: r.bankId,
  type: r.type,
  stemMd: r.stemMd,
  explanationMd: r.explanationMd,
  stimulusId: r.stimulusId,
  options: r.optionsJson ? JSON.parse(r.optionsJson) : null,
  answerKey: JSON.parse(r.answerKeyJson),
  scoring: r.scoringJson ? JSON.parse(r.scoringJson) : null,
  defaultPoints: r.defaultPoints,
  difficultyLabel: r.difficultyLabel,
  tags: JSON.parse(r.tagsJson) as string[],
  version: r.version,
  archivedAt: r.archivedAt,
});

function checkDraft(d: z.infer<typeof questionInput>) {
  const errs = validateQuestion({
    ...d,
    type: d.type as QuestionDraft["type"],
    scoring: d.scoring ?? null,
  });
  if (errs.length) throw new AppError(400, "SOAL_TIDAK_VALID", errs.join("; "), errs);
}

const toColumns = (d: z.infer<typeof questionInput>) => ({
  type: d.type as QRow["type"],
  stemMd: d.stemMd,
  explanationMd: d.explanationMd ?? null,
  stimulusId: d.stimulusId ?? null,
  optionsJson: d.options == null ? null : JSON.stringify(d.options),
  answerKeyJson: JSON.stringify(d.answerKey),
  scoringJson: d.scoring ? JSON.stringify(d.scoring) : null,
  defaultPoints: d.defaultPoints,
  difficultyLabel: d.difficultyLabel ?? null,
  tagsJson: JSON.stringify(d.tags),
});

function loadBank(db: Db, user: AuthUser, id: string) {
  const b = db
    .select()
    .from(questionBanks)
    .where(and(eq(questionBanks.id, id), isNull(questionBanks.deletedAt)))
    .get();
  if (!b) throw new AppError(404, "BANK_TIDAK_ADA", "Bank soal tidak ditemukan.");
  if (user.role !== "admin" && b.ownerId !== user.id)
    throw new AppError(403, "DILARANG", "Bank soal ini milik guru lain.");
  return b;
}

type Upload = { xlsx: Uint8Array; files: Map<string, Uint8Array> };
async function readUpload(c: { req: { formData(): Promise<FormData> } }): Promise<
  Upload | { word: Uint8Array }
> {
  const form = await c.req.formData().catch(() => null);
  const f = form?.get("file");
  if (!(f instanceof File))
    throw new AppError(400, "FILE_KOSONG", "Pilih file .xlsx, .zip, atau .docx terlebih dahulu.");
  if (f.size > 64 * 1024 * 1024) throw new AppError(413, "FILE_BESAR", "File terlalu besar.");
  const bytes = new Uint8Array(await f.arrayBuffer());
  if (f.name.toLowerCase().endsWith(".docx")) return { word: bytes };
  if (!f.name.toLowerCase().endsWith(".zip")) return { xlsx: bytes, files: new Map() };
  let entries: Record<string, Uint8Array>;
  try {
    entries = readBoundedZip(bytes, { maxEntries: 1000, maxBytes: 128 * 1024 * 1024 });
  } catch (err) {
    if (err instanceof AppError) throw err;
    throw new AppError(400, "FILE_RUSAK", "File ZIP tidak bisa dibaca.");
  }
  const files = new Map<string, Uint8Array>();
  let xlsx: Uint8Array | undefined;
  for (const [name, data] of Object.entries(entries)) {
    const base = name.split("/").pop() ?? name;
    if (name.endsWith("/")) continue;
    if (/^media\//i.test(name)) {
      if (files.has(base)) throw new AppError(400, "FILE_RUSAK", "Nama file media di ZIP dobel.");
      files.set(base, data);
    } else if (/\.xlsx$/i.test(name) && (!xlsx || base.toLowerCase() === "soal.xlsx")) xlsx = data;
  }
  if (!xlsx)
    throw new AppError(400, "XLSX_TIDAK_ADA", "ZIP harus berisi soal.xlsx dan folder media/.");
  return { xlsx, files };
}

export function bankRoutes(db: Db, mediaDir: string) {
  const r = new Hono<Env>();
  r.use("/banks", requireRole("admin", "teacher"));
  r.use("/banks/*", requireRole("admin", "teacher"));

  r.get("/banks", (c) => {
    const u = currentUser(c);
    const own = u.role === "admin" ? undefined : eq(questionBanks.ownerId, u.id);
    const items = db
      .select({
        id: questionBanks.id,
        name: questionBanks.name,
        subjectId: questionBanks.subjectId,
        packageSubject: questionBanks.packageSubject,
        gradeLevel: questionBanks.gradeLevel,
        description: questionBanks.description,
        ownerId: questionBanks.ownerId,
        questionCount: sql<number>`(select count(*) from questions q where q.bank_id = ${questionBanks}.${sql.identifier(questionBanks.id.name)} and q.deleted_at is null and q.archived_at is null)`,
      })
      .from(questionBanks)
      .where(and(isNull(questionBanks.deletedAt), own))
      .orderBy(asc(questionBanks.name))
      .all();
    return c.json({ items });
  });
  r.post("/banks", async (c) => {
    const u = currentUser(c);
    const input = await body(c, bankInput);
    const id = ulid();
    db.insert(questionBanks)
      .values({
        id,
        ownerId: u.id,
        name: input.name,
        subjectId: input.subjectId ?? null,
        gradeLevel: input.gradeLevel ?? null,
        description: input.description ?? null,
      })
      .run();
    audit(db, u.id, "create", "bank", id);
    return c.json({ id }, 201);
  });
  r.post("/banks/import-package", async (c) => {
    const u = currentUser(c);
    const f = (await c.req.formData().catch(() => null))?.get("file");
    if (!(f instanceof File) || !f.name.toLowerCase().endsWith(".lokalcbt"))
      throw new AppError(400, "FILE_KOSONG", "Pilih file paket .lokalcbt terlebih dahulu.");
    if (f.size > 64 * 1024 * 1024) throw new AppError(413, "FILE_BESAR", "File terlalu besar.");
    const {
      data,
      hash,
      media: files,
    } = readBankPackage(new Uint8Array(await f.arrayBuffer()), mediaLimit(db));
    const id = db.transaction((tx) => {
      const prior = tx
        .select({ id: questionBanks.id })
        .from(questionBanks)
        .where(
          and(
            eq(questionBanks.ownerId, u.id),
            eq(questionBanks.packageHash, hash),
            isNull(questionBanks.deletedAt),
          ),
        )
        .get();
      if (prior) throw new AppError(409, "PAKET_DUPLIKAT", "Isi paket ini sudah pernah diimpor.");
      const match =
        data.subject &&
        tx
          .select({ id: subjects.id })
          .from(subjects)
          .where(
            and(
              eq(subjects.code, data.subject.code),
              eq(subjects.name, data.subject.name),
              isNull(subjects.deletedAt),
            ),
          )
          .get();
      const bankId = ulid();
      tx.insert(questionBanks)
        .values({
          id: bankId,
          ownerId: u.id,
          name: data.name,
          description: data.description,
          gradeLevel: data.gradeLevel,
          subjectId: match?.id ?? null,
          packageHash: hash,
          packageSubject: data.subject,
        })
        .run();
      const localMedia = new Map<string, string>();
      for (const [key, bytes] of files)
        localMedia.set(key, storeMedia(tx, mediaDir, bytes, key).id);
      const map = (key: string) => localMedia.get(key) ?? key;
      const localStimuli = new Map<string, string>();
      for (const s of data.stimuli) {
        const stimulusId = ulid();
        localStimuli.set(s.id, stimulusId);
        tx.insert(stimuli)
          .values({
            id: stimulusId,
            bankId,
            title: s.title,
            contentMd: mapMediaText(s.contentMd, map),
          })
          .run();
      }
      for (const [i, q] of data.questions.entries()) {
        tx.insert(questions)
          .values({
            id: ulid(),
            bankId,
            sortOrder: i + 1,
            ...toColumns({
              ...q,
              ...mapQuestionMedia(q, map),
              stimulusId: q.stimulusId ? localStimuli.get(q.stimulusId) : null,
            }),
          })
          .run();
      }
      return bankId;
    });
    audit(db, u.id, "import_bank_package", "bank", id, { hash, imported: data.questions.length });
    return c.json({ id, imported: data.questions.length }, 201);
  });
  r.patch("/banks/:id", async (c) => {
    const u = currentUser(c);
    const b = loadBank(db, u, c.req.param("id"));
    const input = await body(c, bankInput.partial());
    db.update(questionBanks)
      .set({
        ...input,
        ...(input.subjectId !== undefined ? { packageSubject: null } : {}),
        updatedAt: Date.now(),
      })
      .where(eq(questionBanks.id, b.id))
      .run();
    audit(db, u.id, "update", "bank", b.id);
    return c.json({ ok: true });
  });
  r.delete("/banks/:id", (c) => {
    const u = currentUser(c);
    const b = loadBank(db, u, c.req.param("id"));
    db.update(questionBanks).set({ deletedAt: Date.now() }).where(eq(questionBanks.id, b.id)).run();
    audit(db, u.id, "delete", "bank", b.id);
    return c.json({ ok: true });
  });

  // ---- questions
  r.get("/banks/:id/questions", (c) => {
    const b = loadBank(db, currentUser(c), c.req.param("id"));
    const { type, tag, q, stimulusId, archived } = c.req.query();
    const conds = [bankQuestions(b.id, parse(archiveFilter, archived) === "true")];
    if (type) conds.push(eq(questions.type, type as QRow["type"]));
    if (q) conds.push(like(questions.stemMd, `%${q}%`));
    if (stimulusId) conds.push(eq(questions.stimulusId, stimulusId));
    if (tag)
      conds.push(sql`exists (select 1 from json_each(${questions.tagsJson}) where value = ${tag})`);
    const items = db
      .select()
      .from(questions)
      .where(and(...conds))
      .orderBy(...questionOrder)
      .all()
      .map(toApi);
    return c.json({ items });
  });
  r.get("/banks/:id/tags", (c) => {
    const b = loadBank(db, currentUser(c), c.req.param("id"));
    const archived = parse(archiveFilter, c.req.query("archived")) === "true";
    const rows = db.all<{ tag: string; n: number }>(
      sql`select value as tag, count(*) as n from questions, json_each(questions.tags_json) where ${bankQuestions(b.id, archived)} group by value order by n desc, value`,
    );
    return c.json({ items: rows });
  });
  r.post("/banks/:id/questions", async (c) => {
    const u = currentUser(c);
    const b = loadBank(db, u, c.req.param("id"));
    const input = await body(c, questionInput);
    checkDraft(input);
    const id = ulid();
    db.transaction(
      (tx) => {
        tx.insert(questions)
          .values({ id, bankId: b.id, sortOrder: nextQuestionOrder(tx, b.id), ...toColumns(input) })
          .run();
      },
      { behavior: "immediate" },
    );
    audit(db, u.id, "create", "question", id);
    return c.json({ id }, 201);
  });
  const loadQuestion = (u: AuthUser, bankId: string, qid: string) => {
    const b = loadBank(db, u, bankId);
    const row = db
      .select()
      .from(questions)
      .where(and(eq(questions.id, qid), eq(questions.bankId, b.id), isNull(questions.deletedAt)))
      .get();
    if (!row) throw new AppError(404, "SOAL_TIDAK_ADA", "Soal tidak ditemukan.");
    return row;
  };
  r.get("/banks/:id/questions/:qid", (c) =>
    c.json(toApi(loadQuestion(currentUser(c), c.req.param("id"), c.req.param("qid")))),
  );
  r.put("/banks/:id/questions/:qid", async (c) => {
    const u = currentUser(c);
    const row = loadQuestion(u, c.req.param("id"), c.req.param("qid"));
    const input = await body(c, questionInput);
    checkDraft(input);
    db.update(questions)
      .set({ ...toColumns(input), version: row.version + 1, updatedAt: Date.now() })
      .where(eq(questions.id, row.id))
      .run();
    audit(db, u.id, "update", "question", row.id);
    return c.json({ ok: true, version: row.version + 1 });
  });
  r.delete("/banks/:id/questions/:qid", (c) => {
    const u = currentUser(c);
    const row = loadQuestion(u, c.req.param("id"), c.req.param("qid"));
    db.update(questions).set({ deletedAt: Date.now() }).where(eq(questions.id, row.id)).run();
    audit(db, u.id, "delete", "question", row.id);
    return c.json({ ok: true });
  });
  const changeArchive = (u: AuthUser, bankId: string, questionId: string, archive: boolean) => {
    const row = loadQuestion(u, bankId, questionId);
    if ((row.archivedAt !== null) === archive) return;
    db.update(questions)
      .set({ archivedAt: archive ? Date.now() : null })
      .where(eq(questions.id, row.id))
      .run();
    audit(db, u.id, archive ? "archive" : "restore", "question", row.id);
  };
  r.post("/banks/:id/questions/:qid/archive", (c) => {
    changeArchive(currentUser(c), c.req.param("id"), c.req.param("qid"), true);
    return c.json({ ok: true });
  });
  r.post("/banks/:id/questions/:qid/restore", (c) => {
    changeArchive(currentUser(c), c.req.param("id"), c.req.param("qid"), false);
    return c.json({ ok: true });
  });
  r.post("/banks/:id/questions/:qid/move", async (c) => {
    const u = currentUser(c);
    const { id, qid } = c.req.param();
    loadQuestion(u, id, qid);
    const { direction } = await body(c, moveInput);
    db.transaction(
      (tx) => {
        const active = tx
          .select({ id: questions.id, sortOrder: questions.sortOrder })
          .from(questions)
          .where(bankQuestions(id))
          .orderBy(...questionOrder)
          .all();
        const index = active.findIndex((q) => q.id === qid);
        const question = active[index];
        if (!question) throw new AppError(409, "SOAL_TIDAK_AKTIF", "Soal tidak aktif.");
        const neighbor = active[index + (direction === "up" ? -1 : 1)];
        if (!neighbor) return;
        tx.update(questions)
          .set({ sortOrder: neighbor.sortOrder })
          .where(eq(questions.id, qid))
          .run();
        tx.update(questions)
          .set({ sortOrder: question.sortOrder })
          .where(eq(questions.id, neighbor.id))
          .run();
        audit(tx, u.id, "move", "question", qid, { direction });
      },
      { behavior: "immediate" },
    );
    return c.json({ ok: true });
  });
  r.post("/banks/:id/questions/:qid/duplicate", (c) => {
    const u = currentUser(c);
    const row = loadQuestion(u, c.req.param("id"), c.req.param("qid"));
    const id = ulid();
    const { id: _i, createdAt: _c, updatedAt: _u, ...rest } = row;
    db.transaction(
      (tx) => {
        tx.insert(questions)
          .values({
            ...rest,
            id,
            archivedAt: null,
            sortOrder: nextQuestionOrder(tx, row.bankId),
            version: 1,
          })
          .run();
        audit(tx, u.id, "duplicate", "question", id, { sourceId: row.id });
      },
      { behavior: "immediate" },
    );
    return c.json({ id }, 201);
  });

  // ---- stimuli
  r.get("/banks/:id/stimuli", (c) => {
    const b = loadBank(db, currentUser(c), c.req.param("id"));
    return c.json({
      items: db
        .select()
        .from(stimuli)
        .where(and(eq(stimuli.bankId, b.id), isNull(stimuli.deletedAt)))
        .orderBy(asc(stimuli.title))
        .all(),
    });
  });
  r.post("/banks/:id/stimuli", async (c) => {
    const u = currentUser(c);
    const b = loadBank(db, u, c.req.param("id"));
    const input = await body(c, stimulusInput);
    const id = ulid();
    db.insert(stimuli)
      .values({ id, bankId: b.id, ...input })
      .run();
    audit(db, u.id, "create", "stimulus", id);
    return c.json({ id }, 201);
  });
  r.patch("/banks/:id/stimuli/:sid", async (c) => {
    const u = currentUser(c);
    const b = loadBank(db, u, c.req.param("id"));
    const sid = c.req.param("sid");
    const input = await body(c, stimulusInput.partial());
    db.update(stimuli)
      .set({ ...input, updatedAt: Date.now() })
      .where(and(eq(stimuli.id, sid), eq(stimuli.bankId, b.id)))
      .run();
    audit(db, u.id, "update", "stimulus", sid);
    return c.json({ ok: true });
  });
  r.delete("/banks/:id/stimuli/:sid", (c) => {
    const u = currentUser(c);
    const b = loadBank(db, u, c.req.param("id"));
    const sid = c.req.param("sid");
    db.transaction((tx) => {
      tx.update(questions)
        .set({ stimulusId: null })
        .where(and(eq(questions.bankId, b.id), eq(questions.stimulusId, sid)))
        .run();
      tx.update(stimuli)
        .set({ deletedAt: Date.now() })
        .where(and(eq(stimuli.id, sid), eq(stimuli.bankId, b.id)))
        .run();
      audit(tx, u.id, "delete", "stimulus", sid);
    });
    return c.json({ ok: true });
  });

  // ---- import / export
  const analyse = (up: Upload, store: boolean) => {
    const problems: string[] = [];
    const resolve = (name: string) => {
      const data = up.files.get(name);
      if (!data) return null;
      try {
        if (!store) {
          if (data.byteLength > mediaLimit(db))
            throw new AppError(413, "MEDIA_BESAR", `File "${name}" terlalu besar.`);
          if (!sniffMime(data))
            throw new AppError(
              400,
              "MEDIA_TIPE",
              `File "${name}" bukan gambar/audio yang didukung.`,
            );
          return `preview-${name}`;
        }
        return storeMedia(db, mediaDir, data, name).id;
      } catch (e) {
        problems.push(e instanceof AppError ? e.message : String(e));
        return null;
      }
    };
    let parsed: ReturnType<typeof parseBankWorkbook>;
    try {
      parsed = parseBankWorkbook(up.xlsx, resolve);
    } catch (error) {
      if (error instanceof AppError && error.status === 413) throw error;
      throw new AppError(400, "FILE_RUSAK", "File Excel tidak bisa dibaca. Gunakan template soal.");
    }
    const titles = new Set(parsed.stimuli.map((s) => s.title));
    for (const q of parsed.questions)
      if (q.stimulusTitle && !titles.has(q.stimulusTitle))
        q.errors.push(`Stimulus "${q.stimulusTitle}" tidak ada di sheet Stimulus`);
    return { parsed, problems };
  };

  const analyseUpload = async (up: Awaited<ReturnType<typeof readUpload>>, store: boolean) => {
    if (!("word" in up))
      return {
        ...analyse(up, store),
        previewImages: undefined,
        resolveWordImages: (text: string, _tx: Pick<Db, "select" | "insert">) => text,
      };
    const { parsed, files } = await extractWordBank(up.word);
    const content = new Map(parsed.stimuli.map((s) => [s.title, s.content]));
    const limit = mediaLimit(db);
    const problems = new Map<string, string>();
    const previewImages = store ? undefined : new Map<string, string>();
    const visibleImages =
      previewImages &&
      new Set([
        ...parsed.questions.flatMap((q) => markdownKeys(q.draft.stemMd)),
        ...parsed.stimuli.flatMap((s) => markdownKeys(s.content)),
      ]);
    for (const [id, bytes] of files) {
      const mime = bytes && sniffMime(bytes)?.mime;
      if (!bytes || !mime?.startsWith("image/"))
        problems.set(id, "Gambar Word tidak dapat dibaca atau formatnya tidak didukung.");
      else if (bytes.length > limit) problems.set(id, "Gambar Word melebihi batas ukuran media.");
      else if (previewImages && visibleImages?.has(id)) {
        const image = mime === "image/svg+xml" ? sanitizeSvg(Buffer.from(bytes).toString()) : bytes;
        previewImages.set(id, `data:${mime};base64,${Buffer.from(image).toString("base64")}`);
      }
    }
    for (const q of parsed.questions) {
      const options = q.draft.options as { text_md: string }[];
      const keys = [
        q.draft.stemMd,
        ...options.map((opt) => opt.text_md),
        content.get(q.stimulusTitle ?? ""),
      ].flatMap(markdownKeys);
      for (const error of new Set(keys.map((id) => problems.get(id))))
        if (error) q.errors.push(error);
    }
    const saved = new Map<string, string>();
    const resolveWordImages = (text: string, tx: Pick<Db, "select" | "insert">) =>
      text.replace(/\(media:([A-Za-z0-9_-]{1,64})\)/g, (ref, id: string) => {
        const bytes = files.get(id);
        if (!bytes) return ref;
        let local = saved.get(id);
        if (!local) {
          local = storeMedia(tx, mediaDir, bytes, `gambar-word.${sniffMime(bytes)?.ext}`, limit).id;
          saved.set(id, local);
        }
        return `(media:${local})`;
      });
    return { parsed, problems: [], previewImages, resolveWordImages };
  };

  r.post("/banks/:id/import/preview", async (c) => {
    const bank = loadBank(db, currentUser(c), c.req.param("id"));
    const { parsed, problems, previewImages } = await analyseUpload(await readUpload(c), false);
    const stimulusByTitle = new Map(parsed.stimuli.map((s) => [s.title, s.content]));
    if (previewImages)
      for (const s of db
        .select({ title: stimuli.title, contentMd: stimuli.contentMd })
        .from(stimuli)
        .where(and(eq(stimuli.bankId, bank.id), isNull(stimuli.deletedAt)))
        .all())
        if (stimulusByTitle.has(s.title)) stimulusByTitle.set(s.title, s.contentMd);
    const rows = parsed.questions.map((q, key) => ({
      key,
      sheet: q.sheet,
      row: q.row,
      type: q.draft.type,
      stem: previewImages ? q.draft.stemMd : q.draft.stemMd.slice(0, 120),
      stimulus: previewImages && q.stimulusTitle ? stimulusByTitle.get(q.stimulusTitle) : undefined,
      errors: q.errors,
      status: q.errors.length ? "error" : "valid",
    }));
    const valid = rows.filter((x) => x.status === "valid").length;
    return c.json({
      rows,
      images: previewImages && Object.fromEntries(previewImages),
      warnings: problems,
      summary: { total: rows.length, valid, error: rows.length - valid },
    });
  });

  r.post("/banks/:id/import/commit", async (c) => {
    const u = currentUser(c);
    const b = loadBank(db, u, c.req.param("id"));
    const { parsed, resolveWordImages } = await analyseUpload(await readUpload(c), true);
    const good = parsed.questions.filter((q) => q.errors.length === 0);
    db.transaction((tx) => {
      const existing = new Map(
        tx
          .select()
          .from(stimuli)
          .where(and(eq(stimuli.bankId, b.id), isNull(stimuli.deletedAt)))
          .all()
          .map((s) => [s.title, s.id]),
      );
      const need = new Set(good.map((q) => q.stimulusTitle).filter((t): t is string => !!t));
      for (const s of parsed.stimuli) {
        if (!need.has(s.title) || existing.has(s.title)) continue;
        const id = ulid();
        tx.insert(stimuli)
          .values({ id, bankId: b.id, title: s.title, contentMd: resolveWordImages(s.content, tx) })
          .run();
        existing.set(s.title, id);
      }
      let sortOrder = nextQuestionOrder(tx, b.id);
      for (const q of good)
        tx.insert(questions)
          .values({
            id: ulid(),
            bankId: b.id,
            sortOrder: sortOrder++,
            ...toColumns({
              ...q.draft,
              type: q.draft.type,
              stemMd: resolveWordImages(q.draft.stemMd, tx),
              options:
                Array.isArray(q.draft.options) && q.sheet === "Word"
                  ? q.draft.options.map((opt) => ({
                      ...opt,
                      text_md: resolveWordImages(opt.text_md, tx),
                    }))
                  : q.draft.options,
              answerKey: q.draft.answerKey,
              scoring: q.draft.scoring ?? null,
              tags: q.tags,
              stimulusId: q.stimulusTitle ? existing.get(q.stimulusTitle) : null,
              difficultyLabel: null,
            }),
          })
          .run();
    });
    audit(db, u.id, "import_questions", "bank", b.id, {
      imported: good.length,
      skipped: parsed.questions.length - good.length,
    });
    return c.json({ imported: good.length, skipped: parsed.questions.length - good.length });
  });

  r.get("/banks/:id/export-package", (c) => {
    const b = loadBank(db, currentUser(c), c.req.param("id"));
    const qs = db
      .select()
      .from(questions)
      .where(bankQuestions(b.id))
      .orderBy(...questionOrder)
      .all();
    const sts = db
      .select()
      .from(stimuli)
      .where(and(eq(stimuli.bankId, b.id), isNull(stimuli.deletedAt)))
      .all();
    const localSubject =
      b.subjectId &&
      db
        .select({ code: subjects.code, name: subjects.name })
        .from(subjects)
        .where(eq(subjects.id, b.subjectId))
        .get();
    const files = new Map<string, Uint8Array>();
    const hashes = new Map<string, string>();
    const map = (key: string) => {
      const cached = hashes.get(key);
      if (cached) return cached;
      const info = findMedia(db, key);
      if (!info || !/^[a-f0-9]{64}$/.test(info.sha256))
        throw new AppError(400, "EXPORT_GAGAL", "Media bank soal tidak ditemukan.");
      if (!files.has(info.sha256)) {
        const bytes = readFileSync(join(mediaDir, info.sha256));
        if (hashBytes(bytes) !== info.sha256)
          throw new AppError(400, "EXPORT_GAGAL", "Media bank soal rusak.");
        files.set(info.sha256, bytes);
      }
      hashes.set(key, info.sha256);
      return info.sha256;
    };
    try {
      const byId = new Map(sts.map((s) => [s.id, s]));
      const order = new Set([...qs.map((q) => q.stimulusId), ...byId.keys()]);
      const source = [...order].flatMap((id) => {
        const s = id && byId.get(id);
        return s ? [s] : [];
      });
      const portableStimuli = stableIds(
        source.map((s) => ({
          title: s.title,
          contentMd: mapMediaText(s.contentMd, map),
        })),
      );
      const stimulusIds = new Map(source.map((s, i) => [s.id, portableStimuli[i]?.id]));
      const portableQuestions = stableIds(
        qs.map((row) => {
          const q = toApi(row);
          return {
            ...mapQuestionMedia(q, map),
            type: q.type,
            defaultPoints: q.defaultPoints,
            difficultyLabel: q.difficultyLabel,
            tags: q.tags,
            scoring: q.scoring,
            stimulusId: (q.stimulusId && stimulusIds.get(q.stimulusId)) || null,
          };
        }),
      );
      const zip = writeBankPackage(
        {
          name: b.name,
          subject: b.packageSubject ?? (localSubject || null),
          gradeLevel: b.gradeLevel,
          description: b.description,
          questions: portableQuestions,
          stimuli: portableStimuli.sort((a, b) => a.id.localeCompare(b.id)),
        },
        files,
      );
      return new Response(zip as BodyInit, {
        headers: {
          "Content-Type": "application/zip",
          "Content-Disposition": 'attachment; filename="bank-soal.lokalcbt"',
        },
      });
    } catch (err) {
      if (err instanceof AppError) throw err;
      throw new AppError(400, "EXPORT_GAGAL", "Bank soal atau medianya tidak dapat diekspor.");
    }
  });

  r.get("/banks/:id/export", (c) => {
    const b = loadBank(db, currentUser(c), c.req.param("id"));
    const qs = db
      .select()
      .from(questions)
      .where(bankQuestions(b.id))
      .orderBy(...questionOrder)
      .all();
    const sts = db
      .select()
      .from(stimuli)
      .where(and(eq(stimuli.bankId, b.id), isNull(stimuli.deletedAt)))
      .all();
    const titleOf = new Map(sts.map((s) => [s.id, s.title]));
    const files: Record<string, Uint8Array> = {};
    const names = new Map<string, string>();
    const mediaName = (id: string) => {
      if (names.has(id)) return names.get(id) ?? null;
      const m = db.select().from(media).where(eq(media.id, id)).get();
      if (!m) return null;
      const ext = sniffMime(readFileSync(join(mediaDir, m.sha256)).subarray(0, 600))?.ext ?? "bin";
      const name = `${m.sha256}.${ext}`;
      files[`media/${name}`] = new Uint8Array(readFileSync(join(mediaDir, m.sha256)));
      names.set(id, name);
      return name;
    };
    let xlsx: Uint8Array;
    try {
      xlsx = exportBankWorkbook(
        qs.map((q) => {
          const a = toApi(q);
          return {
            type: a.type,
            stemMd: a.stemMd,
            explanationMd: a.explanationMd,
            options: a.options,
            answerKey: a.answerKey,
            scoring: a.scoring,
            defaultPoints: a.defaultPoints,
            tags: a.tags,
            stimulusTitle: q.stimulusId ? (titleOf.get(q.stimulusId) ?? null) : null,
          };
        }),
        sts.map((s) => ({ title: s.title, content: s.contentMd })),
        mediaName,
      );
    } catch (e) {
      throw new AppError(400, "EXPORT_GAGAL", e instanceof Error ? e.message : "Ekspor gagal.");
    }
    const zip = zipSync({ "soal.xlsx": xlsx, ...files }, { level: 0 });
    return new Response(zip as BodyInit, {
      headers: {
        "Content-Type": "application/zip",
        "Content-Disposition": `attachment; filename="bank-soal.zip"`,
      },
    });
  });
  return r;
}
