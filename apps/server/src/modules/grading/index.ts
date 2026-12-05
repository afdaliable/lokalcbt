import { createHash } from "node:crypto";
import type { Clock } from "@lokalcbt/shared";
import { and, eq } from "drizzle-orm";
import { Hono } from "hono";
import { z } from "zod";
import { type Env, currentUser, requireRole } from "../../auth/session";
import type { Db } from "../../db/client";
import { answers, attempts } from "../../db/schema";
import { audit } from "../../lib/audit";
import { AppError, body, parse } from "../../lib/http";
import {
  gradeSubmittedAttempt,
  loadGradingAttempt,
  readGradingItems,
  refreshAttemptScore,
} from "./scoring";
import { loadGradingSession, sessionGradingItems, sessionRoster } from "./session";

const manualInput = z.object({
  attemptId: z.string().min(1),
  questionId: z.string().min(1),
  points: z.number().finite().nonnegative(),
  note: z.string().trim().max(5000).nullish(),
});
const essayQuery = z.object({
  by: z.enum(["question", "student"]).default("question"),
  showNames: z.enum(["true", "false"]).default("false"),
});
const finalizeInput = z.object({ force: z.boolean().default(false) });
const participantCode = (id: string) =>
  createHash("sha256").update(id).digest("hex").slice(0, 10).toUpperCase();

export function gradingRoutes(db: Db, clock: Clock) {
  const r = new Hono<Env>();
  r.use("*", requireRole("admin", "teacher"));

  r.get("/sessions/:id/essays", (c) => {
    const id = c.req.param("id");
    const { exam, session } = loadGradingSession(db, currentUser(c), id);
    const { by, showNames } = parse(essayQuery, c.req.query());
    const { participants } = sessionGradingItems(db, id, exam);
    const rows = participants.flatMap(({ student, attempt, items }) =>
      items
        .filter(({ question }) => question.type === "essay")
        .map(({ question, maxPoints, answer }) => ({
          attemptId: attempt.id,
          participantCode: participantCode(attempt.id),
          ...(showNames === "true" ? { studentName: student.name } : {}),
          questionId: question.id,
          stemMd: question.stemMd,
          rubric: (JSON.parse(question.answerKeyJson) as { rubric_md?: string }).rubric_md ?? null,
          value: answer ? (JSON.parse(answer.valueJson) as unknown) : null,
          maxPoints,
          points: answer?.manualPoints ?? null,
          note: answer?.graderNote ?? null,
        })),
    );
    if (showNames !== "true")
      rows.sort((a, b) => a.participantCode.localeCompare(b.participantCode));
    const groups = new Map<string, typeof rows>();
    for (const row of rows) {
      const key = by === "question" ? row.questionId : row.attemptId;
      const group = groups.get(key) ?? [];
      group.push(row);
      groups.set(key, group);
    }
    return c.json({
      sessionName: session.name,
      by,
      groups: [...groups].map(([id, rows]) => ({ id, rows })),
      graded: rows.filter(({ points }) => points !== null).length,
      total: rows.length,
    });
  });

  r.post("/answers", async (c) => {
    const me = currentUser(c);
    const input = await body(c, manualInput);
    const scores = db.transaction((tx) => {
      const row = loadGradingAttempt(tx, input.attemptId);
      if (!row || (me.role !== "admin" && row.exam.authorId !== me.id))
        throw new AppError(404, "ATTEMPT_TIDAK_DITEMUKAN", "Pengerjaan tidak ditemukan.");
      if (row.attempt.submittedAt === null)
        throw new AppError(409, "BELUM_DIKUMPULKAN", "Ujian belum dikumpulkan.");
      const now = clock.now();
      if (row.attempt.gradingStatus === "pending") gradeSubmittedAttempt(tx, row.attempt.id, now);
      const items = readGradingItems(tx, row.attempt, row.exam);
      const item = items.find(
        ({ question }) => question.id === input.questionId && question.type === "essay",
      );
      if (!item?.answer)
        throw new AppError(404, "URAIAN_TIDAK_DITEMUKAN", "Jawaban uraian tidak ditemukan.");
      if (input.points > item.maxPoints)
        throw new AppError(400, "POIN_TIDAK_VALID", `Poin maksimal adalah ${item.maxPoints}.`);
      const fields = {
        manualPoints: input.points,
        graderId: me.id,
        graderNote: input.note ?? null,
      };
      tx.update(answers)
        .set(fields)
        .where(
          and(eq(answers.attemptId, input.attemptId), eq(answers.questionId, input.questionId)),
        )
        .run();
      Object.assign(item.answer, fields);
      audit(tx, me.id, "grading.answer", "attempt", input.attemptId, {
        questionId: input.questionId,
        points: input.points,
      });
      return refreshAttemptScore(tx, row.attempt, items, now);
    });
    return c.json(scores);
  });

  r.post("/sessions/:id/finalize", async (c) => {
    const me = currentUser(c);
    const id = c.req.param("id");
    const { force } = await body(c, finalizeInput);
    const finalized = db.transaction((tx) => {
      const { exam } = loadGradingSession(tx, me, id);
      const now = clock.now();
      const roster = sessionRoster(tx, id);
      if (roster.some(({ attempt }) => attempt && attempt.submittedAt === null))
        throw new AppError(409, "BELUM_DIKUMPULKAN", "Masih ada ujian yang belum dikumpulkan.");
      for (const { attempt } of roster) {
        if (attempt?.gradingStatus === "pending") gradeSubmittedAttempt(tx, attempt.id, now);
      }
      const { participants } = sessionGradingItems(tx, id, exam);
      for (const { attempt, items } of participants) {
        for (const { question, answer } of items) {
          if (question.type !== "essay" || answer?.manualPoints != null) continue;
          if (!force)
            throw new AppError(409, "URAIAN_BELUM_DINILAI", "Masih ada uraian yang belum dinilai.");
          tx.update(answers)
            .set({ manualPoints: 0, graderId: me.id })
            .where(and(eq(answers.attemptId, attempt.id), eq(answers.questionId, question.id)))
            .run();
          if (answer) answer.manualPoints = 0;
        }
        refreshAttemptScore(tx, { ...attempt, gradingStatus: "final" }, items, now);
      }
      audit(tx, me.id, "grading.finalize", "session", id, {
        force,
        finalized: participants.length,
      });
      return participants.length;
    });
    return c.json({ finalized });
  });
  return r;
}
