import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { matchesSelectionRule } from "@lokalcbt/shared";
import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import { Hono } from "hono";
import { ulid } from "ulid";
import { type AuthUser, type Env, currentUser, requireRole } from "../../auth/session";
import type { Db } from "../../db/client";
import {
  attempts,
  examItems,
  examSessions,
  exams,
  questions,
  sessionParticipants,
  subjects,
} from "../../db/schema";
import { audit } from "../../lib/audit";
import {
  type ExamSelection,
  type FixedItem,
  accessibleBanks,
  examOwnerScope,
  readExamQuestions,
  readFixedItems,
} from "../../lib/exam-questions";
import { AppError, body } from "../../lib/http";
import {
  buildPackageSource,
  buildStudentItems,
  loadPackageSource,
  readPackageMedia,
} from "../../lib/package";
import {
  type ItemInput,
  candidateInput,
  createInput,
  patchInput,
  previewInput,
  questionLabelsInput,
} from "./input";

type Exam = typeof exams.$inferSelect;
type ExamReader = Pick<Db, "select">;
const toApi = ({ selectionJson, ...exam }: Exam) => ({
  ...exam,
  selection: JSON.parse(selectionJson) as ExamSelection,
});

function loadExam(db: ExamReader, user: AuthUser, id: string): Exam {
  const exam = db.select().from(exams).where(eq(exams.id, id)).get();
  if (!exam) throw new AppError(404, "UJIAN_TIDAK_ADA", "Ujian tidak ditemukan.");
  if (user.role !== "admin" && exam.authorId !== user.id)
    throw new AppError(403, "DILARANG", "Ujian ini milik guru lain.");
  return exam;
}

function validateSubject(db: ExamReader, subjectId: string | null | undefined) {
  if (
    subjectId &&
    !db
      .select({ id: subjects.id })
      .from(subjects)
      .where(and(eq(subjects.id, subjectId), isNull(subjects.deletedAt)))
      .get()
  )
    throw new AppError(400, "MAPEL_TIDAK_VALID", "Mata pelajaran tidak ditemukan.");
}

function resolveItems(db: ExamReader, items: ItemInput[]): FixedItem[] {
  if (
    new Set(items.map((item) => item.questionId)).size !== items.length ||
    new Set(items.map((item) => item.position)).size !== items.length
  )
    throw new AppError(400, "SOAL_DUPLIKAT", "Soal atau posisi yang sama tidak boleh diulang.");
  const missingPoints = items
    .filter((item) => item.points === undefined)
    .map((item) => item.questionId);
  const defaults = new Map(
    db
      .select({ id: questions.id, points: questions.defaultPoints })
      .from(questions)
      .where(inArray(questions.id, missingPoints))
      .all()
      .map(({ id, points }) => [id, points]),
  );
  return items
    .map(({ questionId, position, points }) => ({
      questionId,
      position,
      points: points ?? defaults.get(questionId) ?? 0,
    }))
    .sort((a, b) => a.position - b.position);
}

function validateConfiguration(
  db: ExamReader,
  ownerId: string | undefined,
  selection: ExamSelection,
  items: FixedItem[],
  ready: boolean,
) {
  if (selection.mode === "fixed") {
    const active = readExamQuestions(db, ownerId, {
      questionIds: items.map((item) => item.questionId),
    });
    if (active.length !== items.length)
      throw new AppError(
        400,
        "SOAL_TIDAK_VALID",
        "Pilih soal aktif dari bank soal yang bisa diakses.",
      );
    if (ready && !items.length)
      throw new AppError(
        400,
        "UJIAN_KOSONG",
        "Tambahkan minimal satu soal sebelum menandai ujian siap.",
      );
    return;
  }
  if (items.length)
    throw new AppError(400, "PILIHAN_TIDAK_VALID", "Jangan kirim soal tetap untuk ujian acak.");
  const bankIds = [...new Set(selection.rules.map((rule) => rule.bank_id))];
  if (accessibleBanks(db, bankIds, ownerId).length !== bankIds.length)
    throw new AppError(400, "BANK_TIDAK_VALID", "Pilih bank soal yang aktif dan bisa diakses.");
  const pool = readExamQuestions(db, ownerId, { bankIds });
  if (
    !selection.rules.some((rule) => pool.some((question) => matchesSelectionRule(rule, question)))
  )
    throw new AppError(400, "UJIAN_KOSONG", "Aturan acak harus dapat memilih minimal satu soal.");
}

function hasAttempt(db: ExamReader, examId: string) {
  return !!db
    .select({ id: attempts.id })
    .from(examSessions)
    .innerJoin(sessionParticipants, eq(sessionParticipants.sessionId, examSessions.id))
    .innerJoin(attempts, eq(attempts.participantId, sessionParticipants.id))
    .where(eq(examSessions.examId, examId))
    .get();
}

function writeItems(db: Pick<Db, "insert">, examId: string, items: FixedItem[]) {
  for (const item of items)
    db.insert(examItems)
      .values({ examId, ...item })
      .run();
}

function previewPackage(
  db: Db,
  summary: {
    name: string;
    instructionsMd?: string | null;
    durationMinutes: number;
    allowReview: boolean;
    minMinutesBeforeSubmit: number;
  },
  source: Parameters<typeof buildStudentItems>[0],
) {
  const { items, stimuli } = buildStudentItems(source, randomUUID());
  const {
    name,
    instructionsMd = null,
    durationMinutes,
    allowReview,
    minMinutesBeforeSubmit,
  } = summary;
  return {
    exam: { name, instructionsMd, durationMinutes, allowReview, minMinutesBeforeSubmit },
    items,
    stimuli,
    media: readPackageMedia(db, items, stimuli, instructionsMd),
  };
}

export function examRoutes(db: Db) {
  const r = new Hono<Env>();
  r.use("*", requireRole("admin", "teacher"));

  r.get("/", (c) => {
    const user = currentUser(c);
    const items = db
      .select()
      .from(exams)
      .where(user.role === "admin" ? undefined : eq(exams.authorId, user.id))
      .orderBy(asc(exams.name), asc(exams.id))
      .all()
      .map(toApi);
    return c.json({ items });
  });
  r.post("/", async (c) => {
    const user = currentUser(c);
    const { items: inputItems, selection, ...data } = await body(c, createInput);
    const id = ulid();
    db.transaction(
      (tx) => {
        validateSubject(tx, data.subjectId);
        const items = resolveItems(tx, inputItems);
        validateConfiguration(
          tx,
          user.role === "admin" ? undefined : user.id,
          selection,
          items,
          false,
        );
        tx.insert(exams)
          .values({ ...data, id, authorId: user.id, selectionJson: JSON.stringify(selection) })
          .run();
        writeItems(tx, id, items);
      },
      { behavior: "immediate" },
    );
    audit(db, user.id, "create", "exam", id);
    return c.json({ id }, 201);
  });

  r.post("/candidates", async (c) => {
    const user = currentUser(c);
    const rule = await body(c, candidateInput);
    const owner = user.role === "admin" ? undefined : user.id;
    if (!accessibleBanks(db, [rule.bank_id], owner).length)
      throw new AppError(400, "BANK_TIDAK_VALID", "Pilih bank soal yang aktif dan bisa diakses.");
    const pool = readExamQuestions(db, owner, { bankIds: [rule.bank_id] });
    return c.json({
      count: pool.filter((question) => matchesSelectionRule(rule, question)).length,
    });
  });

  r.post("/question-labels", async (c) => {
    const user = currentUser(c);
    const { ids } = await body(c, questionLabelsInput);
    const rows = readExamQuestions(db, user.role === "admin" ? undefined : user.id, {
      questionIds: ids,
    });
    return c.json({ items: rows.map(({ questionId, stemMd }) => ({ id: questionId, stemMd })) });
  });

  r.post("/preview", async (c) => {
    const user = currentUser(c);
    const { examId, selection, items: inputItems, ...data } = await body(c, previewInput);
    const owner = examId
      ? examOwnerScope(db, loadExam(db, user, examId).authorId)
      : user.role === "admin"
        ? undefined
        : user.id;
    const fixedItems = resolveItems(db, inputItems);
    validateConfiguration(db, owner, selection, fixedItems, false);
    c.header("Cache-Control", "no-store");
    return c.json(
      previewPackage(db, data, buildPackageSource(db, data, owner, selection, fixedItems)),
    );
  });

  r.get("/:id", (c) => {
    const exam = loadExam(db, currentUser(c), c.req.param("id"));
    return c.json({ ...toApi(exam), items: readFixedItems(db, exam.id) });
  });
  r.patch("/:id", async (c) => {
    const user = currentUser(c);
    const id = c.req.param("id");
    loadExam(db, user, id);
    const input = await body(c, patchInput);
    db.transaction(
      (tx) => {
        const exam = loadExam(tx, user, id);
        const { selection: savedSelection } = toApi(exam);
        const {
          selection = savedSelection,
          status = exam.status,
          items: proposedItems,
          ...metadata
        } = input;
        if (
          exam.status === "archived" ||
          (exam.status === "ready" && status === "draft") ||
          (exam.status === "draft" && status === "archived")
        )
          throw new AppError(409, "STATUS_UJIAN", "Perubahan status ujian tidak diizinkan.");

        const savedItems = readFixedItems(tx, id);
        const items = proposedItems
          ? resolveItems(tx, proposedItems)
          : selection.mode === "fixed"
            ? savedItems
            : [];
        const itemsChanged = !isDeepStrictEqual(items, savedItems);
        const selectionChanged = !isDeepStrictEqual(selection, savedSelection);
        const durationChanged =
          metadata.durationMinutes !== undefined &&
          metadata.durationMinutes !== exam.durationMinutes;
        if (
          exam.status === "ready" &&
          (itemsChanged || selectionChanged || durationChanged) &&
          hasAttempt(tx, id)
        )
          throw new AppError(
            409,
            "UJIAN_TERKUNCI",
            "Ujian sudah dikerjakan. Duplikat ujian untuk mengubah soal atau durasi.",
          );

        validateSubject(tx, metadata.subjectId);
        if (itemsChanged || selectionChanged || (exam.status !== "ready" && status === "ready"))
          validateConfiguration(
            tx,
            examOwnerScope(tx, exam.authorId),
            selection,
            items,
            status === "ready",
          );

        tx.update(exams)
          .set({ ...metadata, status, selectionJson: JSON.stringify(selection) })
          .where(eq(exams.id, id))
          .run();
        if (itemsChanged) {
          tx.delete(examItems).where(eq(examItems.examId, id)).run();
          writeItems(tx, id, items);
        }
      },
      { behavior: "immediate" },
    );
    audit(db, user.id, "update", "exam", id);
    return c.json({ ok: true });
  });
  r.delete("/:id", (c) => {
    const user = currentUser(c);
    const exam = loadExam(db, user, c.req.param("id"));
    if (exam.status !== "archived") {
      db.update(exams).set({ status: "archived" }).where(eq(exams.id, exam.id)).run();
      audit(db, user.id, "archive", "exam", exam.id);
    }
    return c.json({ ok: true });
  });
  r.post("/:id/duplicate", (c) => {
    const user = currentUser(c);
    const source = loadExam(db, user, c.req.param("id"));
    const { id: sourceId, createdAt: _created, updatedAt: _updated, ...data } = source;
    const id = ulid();
    db.transaction(
      (tx) => {
        tx.insert(exams)
          .values({
            ...data,
            id,
            authorId: user.id,
            name: `${source.name} (salinan)`,
            status: "draft",
          })
          .run();
        writeItems(tx, id, readFixedItems(tx, sourceId));
      },
      { behavior: "immediate" },
    );
    audit(db, user.id, "duplicate", "exam", id, { sourceId });
    return c.json({ id }, 201);
  });
  r.get("/:id/preview", (c) => {
    const exam = loadExam(db, currentUser(c), c.req.param("id"));
    c.header("Cache-Control", "no-store");
    return c.json(previewPackage(db, exam, loadPackageSource(db, exam)));
  });
  return r;
}
