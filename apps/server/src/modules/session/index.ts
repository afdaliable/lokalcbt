import { type Clock, generateToken } from "@lokalcbt/shared";
import { and, asc, eq, inArray, isNull, notInArray, or } from "drizzle-orm";
import { Hono } from "hono";
import { ulid } from "ulid";
import { z } from "zod";
import { type AuthUser, type Env, currentUser, requireRole } from "../../auth/session";
import type { Db } from "../../db/client";
import {
  attempts,
  classes,
  examSessions,
  exams,
  rooms,
  sessionParticipants,
  users,
} from "../../db/schema";
import { audit } from "../../lib/audit";
import { AppError, body, parse } from "../../lib/http";
import { getSetting } from "../../lib/settings";
import { type ExamSession, type SessionAction, applySessionAction } from "./lifecycle";

export { SessionScheduler, validateSessionToken } from "./lifecycle";

const idInput = z.string().trim().min(1);
const participantInput = z.object({
  classIds: z.array(idInput).default([]),
  excludeUserIds: z.array(idInput).default([]),
  includeUserIds: z.array(idInput).default([]),
});
const fields = z.object({
  examId: idInput,
  roomId: idInput.nullish(),
  name: z.string().trim().min(1, "Nama sesi wajib diisi."),
  startsAt: z.number().int().nonnegative(),
  endsAt: z.number().int().nonnegative(),
  tokenRotationMinutes: z.number().int().positive(),
  requireToken: z.boolean(),
  participants: participantInput,
});
const createInput = fields.extend({
  tokenRotationMinutes: fields.shape.tokenRotationMinutes.default(15),
  requireToken: fields.shape.requireToken.default(true),
  participants: participantInput.default({ classIds: [], includeUserIds: [], excludeUserIds: [] }),
});
const patchInput = fields.partial();
const filters = z.object({
  status: z.enum(["scheduled", "open", "closed"]).optional(),
  roomId: idInput.optional(),
});

type SessionDb = Pick<Db, "select" | "insert" | "delete">;

function loadSession(db: SessionDb, user: AuthUser, id: string) {
  const row = db
    .select({
      session: examSessions,
      authorId: exams.authorId,
      examName: exams.name,
      roomName: rooms.name,
    })
    .from(examSessions)
    .innerJoin(exams, eq(exams.id, examSessions.examId))
    .leftJoin(rooms, eq(rooms.id, examSessions.roomId))
    .where(eq(examSessions.id, id))
    .get();
  if (!row) throw new AppError(404, "SESI_TIDAK_ADA", "Sesi ujian tidak ditemukan.");
  if (user.role === "teacher" && user.id !== row.authorId)
    throw new AppError(403, "DILARANG", "Sesi ini menggunakan ujian milik guru lain.");
  return row;
}

function publicSession(
  { previousToken: _previous, ...session }: ExamSession,
  examName: string,
  roomName: string | null,
) {
  return { ...session, examName, roomName };
}

function validateExam(db: SessionDb, user: AuthUser, examId: string) {
  const exam = db
    .select({ status: exams.status, authorId: exams.authorId })
    .from(exams)
    .where(eq(exams.id, examId))
    .get();
  if (!exam || (user.role === "teacher" && user.id !== exam.authorId))
    throw new AppError(400, "UJIAN_TIDAK_VALID", "Pilih ujian yang bisa diakses.");
  if (exam.status !== "ready")
    throw new AppError(400, "UJIAN_BELUM_SIAP", "Ujian harus berstatus siap.");
}

function validateSchedule(
  db: SessionDb,
  {
    roomId,
    startsAt,
    endsAt,
  }: {
    roomId?: string | null;
    startsAt: number;
    endsAt: number;
  },
) {
  if (endsAt <= startsAt)
    throw new AppError(400, "WAKTU_SESI", "Waktu selesai harus setelah waktu mulai.");
  if (
    roomId &&
    !db
      .select({ id: rooms.id })
      .from(rooms)
      .where(and(eq(rooms.id, roomId), isNull(rooms.deletedAt)))
      .get()
  )
    throw new AppError(400, "RUANG_TIDAK_VALID", "Ruang ujian tidak ditemukan.");
}

function assertScheduled(session: ExamSession) {
  if (session.status !== "scheduled")
    throw new AppError(409, "STATUS_SESI", "Hanya sesi terjadwal yang dapat diubah atau dihapus.");
}

function hasAttempts(db: SessionDb, condition: ReturnType<typeof eq>) {
  return !!db
    .select({ id: attempts.id })
    .from(attempts)
    .innerJoin(sessionParticipants, eq(sessionParticipants.id, attempts.participantId))
    .where(condition)
    .get();
}

function updateParticipants(
  db: SessionDb,
  sessionId: string,
  { classIds, excludeUserIds, includeUserIds }: z.infer<typeof participantInput>,
  now: number,
) {
  const selectedClasses = db
    .select({ id: classes.id })
    .from(classes)
    .where(and(inArray(classes.id, classIds), isNull(classes.deletedAt)));
  const selected = db
    .select({ id: users.id })
    .from(users)
    .where(
      and(
        eq(users.role, "student"),
        eq(users.active, true),
        isNull(users.deletedAt),
        or(
          and(inArray(users.classId, selectedClasses), notInArray(users.id, excludeUserIds)),
          inArray(users.id, includeUserIds),
        ),
      ),
    )
    .all();
  const existing = db
    .select({ id: sessionParticipants.id, userId: sessionParticipants.userId })
    .from(sessionParticipants)
    .where(eq(sessionParticipants.sessionId, sessionId))
    .all();
  const nextIds = new Set(selected.map(({ id }) => id));
  const removed = existing.filter(({ userId }) => !nextIds.has(userId)).map(({ id }) => id);
  if (removed.length) {
    if (hasAttempts(db, inArray(sessionParticipants.id, removed)))
      throw new AppError(
        409,
        "SESI_SUDAH_DIKERJAKAN",
        "Peserta yang sudah mengerjakan tidak bisa dihapus.",
      );
    db.delete(sessionParticipants).where(inArray(sessionParticipants.id, removed)).run();
  }
  const existingIds = new Set(existing.map(({ userId }) => userId));
  for (const { id } of selected) {
    if (existingIds.has(id)) continue;
    db.insert(sessionParticipants)
      .values({ id: ulid(), sessionId, userId: id, createdAt: now, updatedAt: now })
      .run();
  }
}

export function sessionRoutes(db: Db, clock: Clock) {
  const r = new Hono<Env>();
  r.use("*", requireRole("admin", "teacher", "proctor"));
  const writer = requireRole("admin", "teacher");

  r.get("/schedule-options", writer, (c) => {
    const classRows = db
      .select({ id: classes.id, name: classes.name })
      .from(classes)
      .where(isNull(classes.deletedAt))
      .orderBy(asc(classes.name))
      .all();
    const students = db
      .select({
        id: users.id,
        fullName: users.fullName,
        username: users.username,
        classId: users.classId,
      })
      .from(users)
      .innerJoin(classes, eq(classes.id, users.classId))
      .where(
        and(
          eq(users.role, "student"),
          eq(users.active, true),
          isNull(users.deletedAt),
          isNull(classes.deletedAt),
        ),
      )
      .orderBy(asc(users.fullName), asc(users.username))
      .all();
    return c.json({
      timezone: getSetting(db, "timezone", "Asia/Jakarta"),
      classes: classRows,
      students,
    });
  });

  r.get("/", (c) => {
    const user = currentUser(c);
    const { status, roomId } = parse(filters, c.req.query());
    const items = db
      .select({ session: examSessions, examName: exams.name, roomName: rooms.name })
      .from(examSessions)
      .innerJoin(exams, eq(exams.id, examSessions.examId))
      .leftJoin(rooms, eq(rooms.id, examSessions.roomId))
      .where(
        and(
          user.role === "teacher" ? eq(exams.authorId, user.id) : undefined,
          status ? eq(examSessions.status, status) : undefined,
          roomId ? eq(examSessions.roomId, roomId) : undefined,
        ),
      )
      .orderBy(asc(examSessions.startsAt), asc(examSessions.id))
      .all()
      .map(({ session, examName, roomName }) => publicSession(session, examName, roomName));
    return c.json({ items });
  });
  r.post("/", writer, async (c) => {
    const user = currentUser(c);
    const { participants, ...data } = await body(c, createInput);
    const id = ulid();
    const now = clock.now();
    db.transaction(
      (tx) => {
        validateExam(tx, user, data.examId);
        validateSchedule(tx, data);
        tx.insert(examSessions)
          .values({
            ...data,
            id,
            token: generateToken(),
            tokenRotatedAt: now,
            createdAt: now,
            updatedAt: now,
          })
          .run();
        updateParticipants(tx, id, participants, now);
        audit(tx, user.id, "create", "session", id);
      },
      { behavior: "immediate" },
    );
    return c.json({ id }, 201);
  });
  r.get("/:id", (c) => {
    const { session, examName, roomName } = loadSession(db, currentUser(c), c.req.param("id"));
    return c.json({
      ...publicSession(session, examName, roomName),
      timezone: getSetting(db, "timezone", "Asia/Jakarta"),
    });
  });
  r.patch("/:id", writer, async (c) => {
    const user = currentUser(c);
    const id = c.req.param("id");
    assertScheduled(loadSession(db, user, id).session);
    const { participants, ...data } = await body(c, patchInput);
    const now = clock.now();
    db.transaction(
      (tx) => {
        const { session } = loadSession(tx, user, id);
        assertScheduled(session);
        if (data.examId && data.examId !== session.examId) validateExam(tx, user, data.examId);
        validateSchedule(tx, { ...session, ...data });
        tx.update(examSessions)
          .set({ ...data, updatedAt: now })
          .where(eq(examSessions.id, id))
          .run();
        if (participants) updateParticipants(tx, id, participants, now);
        audit(tx, user.id, "update", "session", id);
      },
      { behavior: "immediate" },
    );
    return c.json({ ok: true });
  });
  r.delete("/:id", writer, (c) => {
    const user = currentUser(c);
    const id = c.req.param("id");
    db.transaction(
      (tx) => {
        assertScheduled(loadSession(tx, user, id).session);
        if (hasAttempts(tx, eq(sessionParticipants.sessionId, id)))
          throw new AppError(
            409,
            "SESI_SUDAH_DIKERJAKAN",
            "Sesi yang sudah dikerjakan tidak bisa dihapus.",
          );
        tx.delete(sessionParticipants).where(eq(sessionParticipants.sessionId, id)).run();
        tx.delete(examSessions).where(eq(examSessions.id, id)).run();
        audit(tx, user.id, "delete", "session", id);
      },
      { behavior: "immediate" },
    );
    return c.json({ ok: true });
  });
  r.get("/:id/participants", (c) => {
    const { session } = loadSession(db, currentUser(c), c.req.param("id"));
    const items = db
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
      .where(eq(sessionParticipants.sessionId, session.id))
      .orderBy(asc(users.fullName), asc(users.username))
      .all();
    return c.json({ items });
  });
  for (const [suffix, action] of [
    ["open", "open"],
    ["close", "close"],
    ["rotate-token", "rotate_token"],
  ] as const satisfies readonly (readonly [string, SessionAction])[]) {
    r.post(`/:id/${suffix}`, (c) => {
      const user = currentUser(c);
      const id = c.req.param("id");
      const now = clock.now();
      const result = db.transaction(
        (tx) => {
          const { session, examName, roomName } = loadSession(tx, user, id);
          return {
            ...publicSession(
              applySessionAction(tx, session, action, now, user.id),
              examName,
              roomName,
            ),
            timezone: getSetting(tx, "timezone", "Asia/Jakarta"),
          };
        },
        { behavior: "immediate" },
      );
      return c.json(result);
    });
  }
  return r;
}
