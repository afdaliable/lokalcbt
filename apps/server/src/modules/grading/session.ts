import { and, asc, eq, isNotNull } from "drizzle-orm";
import type { Db } from "../../db/client";
import {
  answers,
  attempts,
  classes,
  examSessions,
  exams,
  sessionParticipants,
  users,
} from "../../db/schema";
import { AppError } from "../../lib/http";
import { type GradingDb, readScoringQuestions } from "./scoring";

export function loadGradingSession(db: GradingDb, me: { role: string; id: string }, id: string) {
  const row = db
    .select({ session: examSessions, exam: exams })
    .from(examSessions)
    .innerJoin(exams, eq(exams.id, examSessions.examId))
    .where(eq(examSessions.id, id))
    .get();
  if (!row || (me.role !== "admin" && row.exam.authorId !== me.id))
    throw new AppError(404, "SESI_TIDAK_DITEMUKAN", "Sesi tidak ditemukan.");
  return row;
}

export function sessionRoster(db: GradingDb, id: string) {
  return db
    .select({
      participantId: sessionParticipants.id,
      student: {
        name: users.fullName,
        nisn: users.nisn,
        gender: users.gender,
        classId: users.classId,
        className: classes.name,
      },
      attempt: attempts,
    })
    .from(sessionParticipants)
    .innerJoin(users, eq(users.id, sessionParticipants.userId))
    .leftJoin(classes, eq(classes.id, users.classId))
    .leftJoin(attempts, eq(attempts.participantId, sessionParticipants.id))
    .where(eq(sessionParticipants.sessionId, id))
    .orderBy(asc(classes.name), asc(users.fullName), asc(sessionParticipants.id))
    .all();
}

export function sessionGradingItems(db: GradingDb, id: string, exam: typeof exams.$inferSelect) {
  const roster = sessionRoster(db, id).flatMap(({ student, attempt }) =>
    attempt && attempt.submittedAt !== null
      ? [{ student, attempt, order: JSON.parse(attempt.itemOrderJson) as string[] }]
      : [],
  );
  const questions = readScoringQuestions(db, exam, [
    ...new Set(roster.flatMap(({ order }) => order)),
  ]);
  const answerRows = db
    .select({ answer: answers })
    .from(answers)
    .innerJoin(attempts, eq(attempts.id, answers.attemptId))
    .innerJoin(sessionParticipants, eq(sessionParticipants.id, attempts.participantId))
    .where(and(eq(sessionParticipants.sessionId, id), isNotNull(attempts.submittedAt)))
    .all();
  const byAttempt = new Map<string, Map<string, typeof answers.$inferSelect>>();
  for (const { answer } of answerRows) {
    const byQuestion = byAttempt.get(answer.attemptId) ?? new Map();
    byQuestion.set(answer.questionId, answer);
    byAttempt.set(answer.attemptId, byQuestion);
  }
  const participants = roster.map(({ student, attempt, order }) => ({
    student,
    attempt,
    items: order.flatMap((questionId) => {
      const item = questions.get(questionId);
      return item ? [{ ...item, answer: byAttempt.get(attempt.id)?.get(questionId) }] : [];
    }),
  }));
  return { participants, questions };
}
