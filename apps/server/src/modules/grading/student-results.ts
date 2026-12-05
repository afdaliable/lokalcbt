import { and, desc, eq, gte, isNotNull, isNull, or } from "drizzle-orm";
import type { Db } from "../../db/client";
import {
  attempts,
  examSessions,
  exams,
  type questions,
  sessionParticipants,
} from "../../db/schema";
import { buildOptions } from "../../lib/package";
import { readGradingItems } from "./scoring";

export const SUBMITTED_ANSWER_GRACE_MS = 60_000;

function publishedKey(question: typeof questions.$inferSelect) {
  if (question.type === "essay") return null;
  const key = JSON.parse(question.answerKeyJson) as Record<string, unknown>;
  switch (question.type) {
    case "mcq":
    case "mcq_multi":
      return { correct: key.correct };
    case "true_false":
      return { answers: key.answers };
    case "matching":
      return { pairs: key.pairs };
    case "short_answer":
      return { accepted: key.accepted };
  }
}

export function studentResults(db: Db, userId: string, now: number) {
  const rows = db
    .select({ attempt: attempts, session: examSessions, exam: exams })
    .from(sessionParticipants)
    .innerJoin(attempts, eq(attempts.participantId, sessionParticipants.id))
    .innerJoin(examSessions, eq(examSessions.id, sessionParticipants.sessionId))
    .innerJoin(exams, eq(exams.id, examSessions.examId))
    .where(and(eq(sessionParticipants.userId, userId), isNotNull(attempts.submittedAt)))
    .orderBy(desc(attempts.submittedAt))
    .all();
  return rows.flatMap(({ attempt, session, exam }) => {
    const graded = attempt.gradingStatus === "final" || attempt.gradingStatus === "auto_done";
    const score = exam.showScoreAfter && graded ? attempt.scoreFinal : null;
    const reviewReady =
      exam.allowReview &&
      session.status === "closed" &&
      !db
        .select({ id: examSessions.id })
        .from(examSessions)
        .where(and(eq(examSessions.examId, exam.id), eq(examSessions.status, "open")))
        .get() &&
      !db
        .select({ id: attempts.id })
        .from(attempts)
        .innerJoin(sessionParticipants, eq(sessionParticipants.id, attempts.participantId))
        .where(
          and(
            eq(sessionParticipants.sessionId, session.id),
            or(
              isNull(attempts.submittedAt),
              gte(attempts.submittedAt, now - SUBMITTED_ANSWER_GRACE_MS),
            ),
          ),
        )
        .get();
    if (score === null && !reviewReady) return [];
    const review = reviewReady
      ? readGradingItems(db, attempt, exam).map(({ question, answer }) => ({
          questionId: question.id,
          type: question.type,
          stemMd: question.stemMd,
          options: buildOptions(
            { questionId: question.id, type: question.type, optionsJson: question.optionsJson },
            exam.shuffleOptions,
            attempt.seed,
          ).options,
          value: answer ? (JSON.parse(answer.valueJson) as unknown) : null,
          answerKey: publishedKey(question),
          explanationMd: question.explanationMd,
        }))
      : null;
    return [
      {
        attemptId: attempt.id,
        examName: exam.name,
        sessionName: session.name,
        submittedAt: attempt.submittedAt,
        score,
        passed: score === null ? null : score >= exam.passingScore,
        review,
      },
    ];
  });
}
