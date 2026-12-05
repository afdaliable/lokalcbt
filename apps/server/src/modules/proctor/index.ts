import type { Clock } from "@lokalcbt/shared";
import { and, desc, eq, isNull, sql } from "drizzle-orm";
import { Hono } from "hono";
import { z } from "zod";
import {
  type AuthUser,
  type Env,
  currentUser,
  requireRole,
  revokeUserSessions,
} from "../../auth/session";
import type { Db } from "../../db/client";
import { attemptEvents, attempts, sessionMessages, sessionParticipants } from "../../db/schema";
import { audit } from "../../lib/audit";
import type { AnswerBatchWriter } from "../../lib/batch-writer";
import { AppError, body } from "../../lib/http";
import { printSecurityPolicy } from "../../lib/security-headers";
import type { AttemptSubmittedHook } from "../attempt/sweeper";
import { gradeSubmittedAttempt } from "../grading/scoring";
import { minutesCss, minutesData, minutesInput, printMinutes, saveMinutes } from "./minutes";
import { SessionMonitor } from "./monitor";
import { monitoredSession } from "./snapshot";

const MINUTE = 60_000;
const pidInput = z.string().trim().min(1);
const addTimeInput = z.object({ minutes: z.number().int().positive().max(1440) });
const addTimeAllInput = addTimeInput.extend({ roomId: pidInput.optional() });
const messageInput = z.object({
  participantId: pidInput.optional(),
  text: z.string().trim().min(1).max(1000),
});

export function requireMonitoredSession(db: Pick<Db, "select">, user: AuthUser, id: string) {
  const row = monitoredSession(db, id);
  if (!row) throw new AppError(404, "SESI_TIDAK_ADA", "Sesi ujian tidak ditemukan.");
  if (user.role === "proctor" && row.session.status === "closed")
    throw new AppError(
      403,
      "DILARANG",
      "Pengawas hanya dapat mengakses sesi terjadwal atau terbuka.",
    );
  return row;
}

function participantRow(db: Pick<Db, "select">, sessionId: string, id: string) {
  const row = db
    .select({ participant: sessionParticipants, attempt: attempts })
    .from(sessionParticipants)
    .leftJoin(attempts, eq(attempts.participantId, sessionParticipants.id))
    .where(and(eq(sessionParticipants.id, id), eq(sessionParticipants.sessionId, sessionId)))
    .get();
  if (!row) throw new AppError(404, "PESERTA_TIDAK_ADA", "Peserta tidak ditemukan dalam sesi ini.");
  return row;
}

function addTime(db: Pick<Db, "update">, id: string, minutes: number, now: number) {
  db.update(sessionParticipants)
    .set({ extraMinutes: sql`${sessionParticipants.extraMinutes} + ${minutes}`, updatedAt: now })
    .where(eq(sessionParticipants.id, id))
    .run();
  db.update(attempts)
    .set({ deadlineAt: sql`${attempts.deadlineAt} + ${minutes * MINUTE}`, updatedAt: now })
    .where(and(eq(attempts.participantId, id), isNull(attempts.submittedAt)))
    .run();
}

export function proctorRoutes(
  db: Db,
  clock: Clock,
  writer: AnswerBatchWriter,
  onSubmitted?: AttemptSubmittedHook,
  monitor = new SessionMonitor(db, clock),
) {
  const r = new Hono<Env>();
  r.use("*", requireRole("admin", "teacher", "proctor"));

  r.get("/:id/stream", (c) => {
    const user = currentUser(c);
    const row = requireMonitoredSession(db, user, c.req.param("id"));
    const stream = monitor.subscribe(row, c.req.raw.signal, user.role === "proctor");
    return new Response(stream, {
      headers: {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache, no-transform",
        "X-Accel-Buffering": "no",
      },
    });
  });

  for (const action of ["reset-login", "add-time", "force-submit", "block", "unblock"] as const) {
    r.post(`/:id/participants/:pid/${action}`, async (c) => {
      const user = currentUser(c);
      const { id, pid } = c.req.param();
      requireMonitoredSession(db, user, id);
      const input = action === "add-time" ? await body(c, addTimeInput) : null;
      if (action === "force-submit") await writer.flushAnswersNow();
      const now = clock.now();
      const submittedId = db.transaction(
        (tx) => {
          requireMonitoredSession(tx, user, id);
          const { participant, attempt } = participantRow(tx, id, pid);
          if (
            action !== "reset-login" &&
            (participant.status === "submitted" || attempt?.submittedAt != null)
          )
            throw new AppError(409, "SUDAH_SELESAI", "Peserta sudah mengumpulkan ujian.");

          if (action === "reset-login") {
            revokeUserSessions(tx, participant.userId, true);
            tx.update(sessionParticipants)
              .set({ deviceLabel: null, lastSeenAt: null, updatedAt: now })
              .where(eq(sessionParticipants.id, pid))
              .run();
          } else if (action === "add-time" && input) {
            addTime(tx, pid, input.minutes, now);
          } else if (action === "force-submit") {
            if (!attempt)
              throw new AppError(409, "UJIAN_BELUM_MULAI", "Peserta belum memulai ujian.");
            tx.update(attempts)
              .set({ submittedAt: now, submitReason: "proctor", updatedAt: now })
              .where(eq(attempts.id, attempt.id))
              .run();
            tx.update(sessionParticipants)
              .set({ status: "submitted", updatedAt: now })
              .where(eq(sessionParticipants.id, pid))
              .run();
            gradeSubmittedAttempt(tx, attempt.id, now);
          } else if (action === "block" || action === "unblock") {
            tx.update(sessionParticipants)
              .set({
                status: action === "block" ? "blocked" : attempt ? "in_progress" : "not_started",
                updatedAt: now,
              })
              .where(eq(sessionParticipants.id, pid))
              .run();
          }
          audit(
            tx,
            user.id,
            action.replaceAll("-", "_"),
            "participant",
            pid,
            input ?? { sessionId: id },
          );
          return action === "force-submit" ? attempt?.id : undefined;
        },
        { behavior: "immediate" },
      );
      monitor.invalidate(id, pid);
      if (submittedId) onSubmitted?.(submittedId);
      return c.json({ ok: true });
    });
  }

  r.post("/:id/participants/add-time-all", async (c) => {
    const user = currentUser(c);
    const id = c.req.param("id");
    requireMonitoredSession(db, user, id);
    const { minutes, roomId } = await body(c, addTimeAllInput);
    const now = clock.now();
    const affected = db.transaction(
      (tx) => {
        const { session } = requireMonitoredSession(tx, user, id);
        if (roomId && roomId !== session.roomId)
          throw new AppError(400, "RUANG_TIDAK_VALID", "Ruang bukan bagian dari sesi ini.");
        const roster = tx
          .select({
            id: sessionParticipants.id,
            status: sessionParticipants.status,
            submittedAt: attempts.submittedAt,
          })
          .from(sessionParticipants)
          .leftJoin(attempts, eq(attempts.participantId, sessionParticipants.id))
          .where(eq(sessionParticipants.sessionId, id))
          .all();
        let count = 0;
        for (const item of roster) {
          if (item.status === "submitted" || item.submittedAt !== null) continue;
          addTime(tx, item.id, minutes, now);
          audit(tx, user.id, "add_time_all", "participant", item.id, {
            sessionId: id,
            minutes,
            roomId,
          });
          count += 1;
        }
        audit(tx, user.id, "add_time_all", "session", id, { minutes, roomId, affected: count });
        return count;
      },
      { behavior: "immediate" },
    );
    monitor.invalidate(id);
    return c.json({ affected });
  });

  r.post("/:id/message", async (c) => {
    const user = currentUser(c);
    const id = c.req.param("id");
    requireMonitoredSession(db, user, id);
    const input = await body(c, messageInput);
    db.transaction(
      (tx) => {
        requireMonitoredSession(tx, user, id);
        if (input.participantId) participantRow(tx, id, input.participantId);
        tx.insert(sessionMessages)
          .values({ ...input, sessionId: id })
          .run();
        audit(
          tx,
          user.id,
          "message",
          input.participantId ? "participant" : "session",
          input.participantId ?? id,
          input,
        );
      },
      { behavior: "immediate" },
    );
    monitor.invalidate(id, input.participantId);
    return c.json({ ok: true });
  });

  r.get("/:id/participants/:pid/events", async (c) => {
    const { id, pid } = c.req.param();
    const user = currentUser(c);
    requireMonitoredSession(db, user, id);
    await writer.flushNonCriticalNow();
    requireMonitoredSession(db, user, id);
    const { attempt } = participantRow(db, id, pid);
    const items = attempt
      ? db
          .select()
          .from(attemptEvents)
          .where(eq(attemptEvents.attemptId, attempt.id))
          .orderBy(desc(attemptEvents.serverTs))
          .all()
      : [];
    return c.json({ items });
  });

  r.get("/:id/minutes", (c) => {
    const user = currentUser(c);
    const id = c.req.param("id");
    requireMonitoredSession(db, user, id);
    return c.json(minutesData(db, id, user.fullName));
  });

  r.post("/:id/minutes", async (c) => {
    const user = currentUser(c);
    const id = c.req.param("id");
    requireMonitoredSession(db, user, id);
    const input = await body(c, minutesInput);
    db.transaction(
      (tx) => {
        requireMonitoredSession(tx, user, id);
        saveMinutes(tx, id, user.id, clock, input);
        audit(tx, user.id, "save_minutes", "session", id);
      },
      { behavior: "immediate" },
    );
    monitor.invalidate(id);
    return c.json(minutesData(db, id, user.fullName));
  });

  r.get("/:id/minutes/print", (c) => {
    const user = currentUser(c);
    const id = c.req.param("id");
    const { session, roomName } = requireMonitoredSession(db, user, id);
    c.header("Cache-Control", "no-store");
    c.header("Content-Security-Policy", printSecurityPolicy(minutesCss));
    return c.html(printMinutes(db, session.name, roomName, minutesData(db, id, user.fullName)));
  });

  return r;
}
