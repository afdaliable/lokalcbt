import { type ScorableQuestion, computeFinalScore, scoreAnswer } from "@lokalcbt/shared";
import { and, eq, inArray, isNotNull } from "drizzle-orm";
import type { Db } from "../../db/client";
import {
  answers,
  attempts,
  examItems,
  examSessions,
  exams,
  questions,
  sessionParticipants,
} from "../../db/schema";

export type GradingDb = Pick<Db, "select" | "insert" | "update">;
type Attempt = typeof attempts.$inferSelect;
type Exam = typeof exams.$inferSelect;

export function loadGradingAttempt(db: GradingDb, id: string) {
  return db
    .select({
      attempt: attempts,
      participant: sessionParticipants,
      exam: exams,
      session: examSessions,
    })
    .from(attempts)
    .innerJoin(sessionParticipants, eq(sessionParticipants.id, attempts.participantId))
    .innerJoin(examSessions, eq(examSessions.id, sessionParticipants.sessionId))
    .innerJoin(exams, eq(exams.id, examSessions.examId))
    .where(eq(attempts.id, id))
    .get();
}

export function readScoringQuestions(db: GradingDb, exam: Exam, ids: string[]) {
  if (!ids.length) return new Map<string, never>();
  const fixed = JSON.parse(exam.selectionJson).mode === "fixed";
  const rows = db
    .select({ question: questions, fixedPoints: examItems.points })
    .from(questions)
    .leftJoin(examItems, and(eq(examItems.questionId, questions.id), eq(examItems.examId, exam.id)))
    .where(inArray(questions.id, ids))
    .all();
  return new Map(
    rows.map(({ question, fixedPoints }) => [
      question.id,
      { question, maxPoints: (fixed ? fixedPoints : null) ?? question.defaultPoints },
    ]),
  );
}

export function readGradingItems(db: GradingDb, attempt: Attempt, exam: Exam) {
  const ids = JSON.parse(attempt.itemOrderJson) as string[];
  const items = readScoringQuestions(db, exam, ids);
  const stored = new Map(
    db
      .select()
      .from(answers)
      .where(eq(answers.attemptId, attempt.id))
      .all()
      .map((answer) => [answer.questionId, answer]),
  );
  return ids.map((id) => {
    const row = items.get(id);
    if (!row) throw new Error(`Missing question ${id} for attempt ${attempt.id}`);
    return { ...row, answer: stored.get(id) };
  });
}

export function refreshAttemptScore(
  db: GradingDb,
  attempt: Attempt,
  items: ReturnType<typeof readGradingItems>,
  now: number,
) {
  const hasEssay = items.some(({ question }) => question.type === "essay");
  const needsManual = items.some(
    ({ question, answer }) => question.type === "essay" && answer?.manualPoints == null,
  );
  const scores = computeFinalScore(
    items.map(({ answer, maxPoints }) => ({
      maxPoints,
      points: (answer?.autoPoints ?? 0) + (answer?.manualPoints ?? 0),
    })),
  );
  db.update(attempts)
    .set({
      ...scores,
      updatedAt: now,
      gradingStatus: needsManual
        ? "needs_manual"
        : hasEssay || attempt.gradingStatus === "final"
          ? "final"
          : "auto_done",
    })
    .where(eq(attempts.id, attempt.id))
    .run();
  return scores;
}

export function gradeSubmittedAttempt(db: GradingDb, id: string, now: number) {
  const row = loadGradingAttempt(db, id);
  if (!row || row.attempt.submittedAt === null) return;
  const items = readGradingItems(db, row.attempt, row.exam);
  for (const item of items) {
    const { question, answer, maxPoints } = item;
    const scoring = question.scoringJson
      ? (JSON.parse(question.scoringJson) as ScorableQuestion["scoring"])
      : null;
    const autoPoints = scoreAnswer(
      {
        type: question.type,
        scoring,
        answerKey: JSON.parse(question.answerKeyJson),
      },
      answer ? JSON.parse(answer.valueJson) : null,
      maxPoints,
    );
    if (answer) {
      if (answer.autoPoints !== autoPoints)
        db.update(answers)
          .set({ autoPoints })
          .where(and(eq(answers.attemptId, id), eq(answers.questionId, question.id)))
          .run();
      answer.autoPoints = autoPoints;
    } else if (question.type === "essay") {
      item.answer = db
        .insert(answers)
        .values({
          attemptId: id,
          questionId: question.id,
          valueJson: "null",
          clientSeq: 0,
          serverTs: now,
          autoPoints,
        })
        .returning()
        .get();
    }
  }
  refreshAttemptScore(db, row.attempt, items, now);
}

export function regradeChangedSubmissions(db: GradingDb, changed: Map<string, number>) {
  const ids = [...changed.keys()];
  if (!ids.length) return;
  const submitted = db
    .select({ id: attempts.id })
    .from(attempts)
    .where(and(inArray(attempts.id, ids), isNotNull(attempts.submittedAt)))
    .all();
  for (const { id } of submitted) gradeSubmittedAttempt(db, id, changed.get(id) ?? 0);
}
