import { type Clock, generateToken, isTokenValid } from "@lokalcbt/shared";
import { and, asc, eq, gt, inArray, isNull, lte, ne, notInArray, or, sql } from "drizzle-orm";
import type { Db } from "../../db/client";
import { attempts, examSessions, loginSessions, sessionParticipants, users } from "../../db/schema";
import { audit } from "../../lib/audit";
import { AppError } from "../../lib/http";
import { getSetting } from "../../lib/settings";

export const SESSION_GRACE_MS = 120_000;
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

type WriteDb = Pick<Db, "select" | "update" | "insert">;
export type ExamSession = typeof examSessions.$inferSelect;
export type SessionAction = "open" | "close" | "rotate_token";

function expireLoginsAndClearPasswords(db: WriteDb, sessionId: string, closedAt: number) {
  const students = db
    .select({ id: sessionParticipants.userId })
    .from(sessionParticipants)
    .innerJoin(users, eq(users.id, sessionParticipants.userId))
    .where(and(eq(sessionParticipants.sessionId, sessionId), eq(users.role, "student")));
  const pending = db
    .select({ id: sessionParticipants.userId })
    .from(sessionParticipants)
    .innerJoin(examSessions, eq(examSessions.id, sessionParticipants.sessionId))
    .where(inArray(examSessions.status, ["scheduled", "open"]));
  db.update(loginSessions)
    .set({ expiresAt: closedAt + HOUR })
    .where(
      and(
        inArray(loginSessions.userId, students),
        notInArray(loginSessions.userId, pending),
        isNull(loginSessions.revokedAt),
        gt(loginSessions.expiresAt, closedAt),
      ),
    )
    .run();

  if (!getSetting(db, "clearInitialPasswordsAfterFirstSession", false)) return;
  const previouslyClosed = db
    .select({ id: sessionParticipants.userId })
    .from(sessionParticipants)
    .innerJoin(examSessions, eq(examSessions.id, sessionParticipants.sessionId))
    .where(and(eq(examSessions.status, "closed"), ne(examSessions.id, sessionId)));
  db.update(users)
    .set({ plainInitialPassword: null, updatedAt: closedAt })
    .where(and(inArray(users.id, students), notInArray(users.id, previouslyClosed)))
    .run();
}

function nextToken({ token, previousToken }: ExamSession) {
  let candidate = generateToken();
  while (candidate === token || candidate === previousToken) candidate = generateToken();
  return candidate;
}

export function applySessionAction(
  db: WriteDb,
  session: ExamSession,
  action: SessionAction,
  now: number,
  actorId: string | null,
): ExamSession {
  if (
    (action === "open" && session.status === "open") ||
    (action === "close" && session.status === "closed")
  )
    return session;
  if (
    session.status === "closed" ||
    (action === "close" && session.status === "scheduled" && actorId !== null)
  )
    throw new AppError(409, "STATUS_SESI", "Aksi tidak diizinkan untuk status sesi ini.");

  const changes =
    action === "rotate_token"
      ? { token: nextToken(session), previousToken: session.token, tokenRotatedAt: now }
      : { status: action === "open" ? ("open" as const) : ("closed" as const) };
  db.update(examSessions)
    .set({ ...changes, updatedAt: now })
    .where(eq(examSessions.id, session.id))
    .run();
  if (action === "close") expireLoginsAndClearPasswords(db, session.id, now);
  audit(db, actorId, action, "session", session.id);
  return { ...session, ...changes, updatedAt: now };
}

export class SessionScheduler {
  constructor(
    private readonly db: Db,
    private readonly clock: Clock,
  ) {}

  tick(): void {
    const now = this.clock.now();
    this.db.transaction(
      (tx) => {
        const due = tx
          .select()
          .from(examSessions)
          .where(
            or(
              and(eq(examSessions.status, "scheduled"), lte(examSessions.startsAt, now)),
              and(
                eq(examSessions.status, "open"),
                or(
                  lte(examSessions.endsAt, now - SESSION_GRACE_MS),
                  and(
                    eq(examSessions.requireToken, true),
                    sql`${examSessions.tokenRotatedAt} + ${examSessions.tokenRotationMinutes} * ${MINUTE} <= ${now}`,
                  ),
                ),
              ),
            ),
          )
          .orderBy(asc(examSessions.endsAt), asc(examSessions.id))
          .all();
        for (const row of due) {
          const shouldClose = now >= row.endsAt + SESSION_GRACE_MS;
          const extended =
            shouldClose &&
            row.status === "open" &&
            tx
              .select({ id: attempts.id })
              .from(attempts)
              .innerJoin(sessionParticipants, eq(sessionParticipants.id, attempts.participantId))
              .where(
                and(
                  eq(sessionParticipants.sessionId, row.id),
                  isNull(attempts.submittedAt),
                  gt(attempts.deadlineAt, now - SESSION_GRACE_MS),
                ),
              )
              .get();
          if (shouldClose && !extended) {
            applySessionAction(tx, row, "close", now, null);
            continue;
          }
          const open =
            row.status === "scheduled" ? applySessionAction(tx, row, "open", now, null) : row;
          if (open.requireToken && now - open.tokenRotatedAt >= open.tokenRotationMinutes * MINUTE)
            applySessionAction(tx, open, "rotate_token", now, null);
        }
      },
      { behavior: "immediate" },
    );
  }
}

export function validateSessionToken(
  db: Pick<Db, "select">,
  clock: Clock,
  sessionId: string,
  input: string,
): boolean {
  const session = db.select().from(examSessions).where(eq(examSessions.id, sessionId)).get();
  if (!session) return false;
  if (!session.requireToken) return true;
  return isTokenValid(
    {
      token: session.token,
      previousToken: session.previousToken,
      rotatedAt: session.tokenRotatedAt,
      now: clock.now(),
    },
    input,
  );
}
