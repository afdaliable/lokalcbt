import type { Clock } from "@lokalcbt/shared";
import { and, eq, isNotNull, isNull, lt, or } from "drizzle-orm";
import type { Db } from "../../db/client";
import { attempts, examSessions, sessionParticipants } from "../../db/schema";
import { gradeSubmittedAttempt } from "../grading/scoring";

export const SWEEPER_GRACE_MS = 120_000;

export type AttemptSubmittedHook = (attemptId: string) => void;

/**
 * Periodically auto-submits in-progress attempts whose deadline + 120s grace has passed
 * or whose exam session has closed.
 */
export class AttemptSweeper {
  constructor(
    private readonly db: Db,
    private readonly clock: Clock,
    private readonly onAttemptSubmitted: AttemptSubmittedHook = () => {},
  ) {}

  tick(): string[] {
    const now = this.clock.now();
    const submittedIds: string[] = [];
    this.db.transaction(
      (tx) => {
        const ungraded = tx
          .select({ id: attempts.id })
          .from(attempts)
          .where(and(isNotNull(attempts.submittedAt), eq(attempts.gradingStatus, "pending")))
          .limit(100)
          .all();
        for (const { id } of ungraded) gradeSubmittedAttempt(tx, id, now);
        const due = tx
          .select({
            attemptId: attempts.id,
            participantId: attempts.participantId,
          })
          .from(attempts)
          .innerJoin(sessionParticipants, eq(sessionParticipants.id, attempts.participantId))
          .innerJoin(examSessions, eq(examSessions.id, sessionParticipants.sessionId))
          .where(
            and(
              isNull(attempts.submittedAt),
              or(
                lt(attempts.deadlineAt, now - SWEEPER_GRACE_MS),
                eq(examSessions.status, "closed"),
              ),
            ),
          )
          .all();
        for (const row of due) {
          tx.update(attempts)
            .set({
              submittedAt: now,
              submitReason: "server_close",
              gradingStatus: "pending",
              updatedAt: now,
            })
            .where(and(eq(attempts.id, row.attemptId), isNull(attempts.submittedAt)))
            .run();
          tx.update(sessionParticipants)
            .set({ status: "submitted", updatedAt: now })
            .where(eq(sessionParticipants.id, row.participantId))
            .run();
          gradeSubmittedAttempt(tx, row.attemptId, now);
          submittedIds.push(row.attemptId);
        }
      },
      { behavior: "immediate" },
    );
    for (const id of submittedIds) this.onAttemptSubmitted(id);
    return submittedIds;
  }
}
