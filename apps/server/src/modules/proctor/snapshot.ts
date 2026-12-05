import { asc, eq } from "drizzle-orm";
import type { Db } from "../../db/client";
import { classes, examSessions, exams, rooms, sessionParticipants, users } from "../../db/schema";
import type { ExamSelection } from "../../lib/exam-questions";
import { getSetting } from "../../lib/settings";

const MINUTE = 60_000;
const ONLINE_MS = 45_000;

export function monitoredSession(db: Pick<Db, "select">, id: string) {
  return db
    .select({
      session: examSessions,
      examName: exams.name,
      examSelection: exams.selectionJson,
      roomName: rooms.name,
    })
    .from(examSessions)
    .innerJoin(exams, eq(exams.id, examSessions.examId))
    .leftJoin(rooms, eq(rooms.id, examSessions.roomId))
    .where(eq(examSessions.id, id))
    .get();
}

type SessionRow = NonNullable<ReturnType<typeof monitoredSession>>;

export function participantSnapshots(db: Db, row: SessionRow, now: number) {
  const aggregates = db.sqlite
    .query<
      {
        id: string;
        total: number | null;
        deadlineAt: number | null;
        answered: number;
        suspicious: number;
      },
      [string, string, string, string]
    >(`
    WITH roster AS (
      SELECT p.id, a.id AS attempt_id, json_array_length(a.item_order_json) AS total,
        CASE WHEN p.status IN ('in_progress', 'blocked') AND a.submitted_at IS NULL
          THEN a.deadline_at END AS deadlineAt
      FROM session_participants p LEFT JOIN attempts a ON a.participant_id = p.id
      WHERE p.session_id = ?1
    ), progress AS (
      SELECT a.attempt_id, count(*) AS answered FROM roster r
      JOIN answers a ON a.attempt_id = r.attempt_id
      WHERE CASE json_type(a.value_json)
        WHEN 'text' THEN trim(json_extract(a.value_json, '$'), char(9,10,11,12,13,32)) <> ''
        WHEN 'array' THEN json_array_length(a.value_json) > 0
        WHEN 'object' THEN EXISTS (
          SELECT 1 FROM json_each(a.value_json) AS item WHERE item.type <> 'text' OR item.value <> ''
        )
        ELSE false END
      GROUP BY a.attempt_id
    ), events AS (
      SELECT e.attempt_id, count(*) AS suspicious FROM roster r
      JOIN attempt_events e ON e.attempt_id = r.attempt_id
      WHERE e.type IN (?2, ?3, ?4) GROUP BY e.attempt_id
    )
    SELECT r.id, r.total, r.deadlineAt, coalesce(p.answered, 0) AS answered,
      coalesce(e.suspicious, 0) AS suspicious
    FROM roster r LEFT JOIN progress p USING (attempt_id) LEFT JOIN events e USING (attempt_id)
  `)
    .all(row.session.id, "blur", "fullscreen_exit", "android_exit");
  const byId = new Map(aggregates.map((item) => [item.id, item]));
  const selection = JSON.parse(row.examSelection) as ExamSelection;
  const plannedTotal =
    selection.mode === "fixed"
      ? (db.sqlite
          .query<{ total: number }, [string]>(
            "SELECT count(*) AS total FROM exam_items WHERE exam_id = ?",
          )
          .get(row.session.examId)?.total ?? 0)
      : selection.rules.reduce((sum, rule) => sum + rule.count, 0);
  const threshold = getSetting(db, "suspiciousThreshold", 3);
  return db
    .select({
      id: sessionParticipants.id,
      userId: sessionParticipants.userId,
      status: sessionParticipants.status,
      fullName: users.fullName,
      username: users.username,
      classId: users.classId,
      className: classes.name,
      extraMinutes: sessionParticipants.extraMinutes,
      loginCount: sessionParticipants.loginCount,
      lastSeenAt: sessionParticipants.lastSeenAt,
    })
    .from(sessionParticipants)
    .innerJoin(users, eq(users.id, sessionParticipants.userId))
    .leftJoin(classes, eq(classes.id, users.classId))
    .where(eq(sessionParticipants.sessionId, row.session.id))
    .orderBy(asc(users.fullName), asc(users.username))
    .all()
    .map((participant) => {
      const aggregate = byId.get(participant.id);
      const deadlineAt = aggregate?.deadlineAt ?? null;
      const suspiciousCount = aggregate?.suspicious ?? 0;
      return {
        ...participant,
        answered: aggregate?.answered ?? 0,
        total: aggregate?.total ?? plannedTotal,
        deadlineAt,
        remainingMs: deadlineAt === null ? null : Math.max(0, deadlineAt - now),
        online: participant.lastSeenAt !== null && now - participant.lastSeenAt < ONLINE_MS,
        suspiciousCount,
        suspicious: suspiciousCount >= threshold,
      };
    });
}

export function monitorSnapshot(db: Db, row: SessionRow, now: number) {
  const { previousToken: _previous, ...session } = row.session;
  const rotationAt = session.requireToken
    ? session.tokenRotatedAt + session.tokenRotationMinutes * MINUTE
    : null;
  return {
    session: {
      ...session,
      examName: row.examName,
      roomName: row.roomName,
      rotationAt,
      rotationRemainingMs: rotationAt === null ? null : Math.max(0, rotationAt - now),
      serverNow: now,
    },
    participants: participantSnapshots(db, row, now),
  };
}

export type MonitorSnapshot = ReturnType<typeof monitorSnapshot>;

export function changedParticipants(
  before: MonitorSnapshot,
  after: MonitorSnapshot,
  dirty: Set<string>,
) {
  const stable = ({
    remainingMs: _remaining,
    ...participant
  }: MonitorSnapshot["participants"][number]) => JSON.stringify(participant);
  const previous = new Map(before.participants.map((item) => [item.id, stable(item)]));
  return after.participants.filter(
    (item) => dirty.has(item.id) || previous.get(item.id) !== stable(item),
  );
}
