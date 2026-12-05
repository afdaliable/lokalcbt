import { expect, test } from "bun:test";
import { fakeClock } from "@lokalcbt/shared";
import { eq } from "drizzle-orm";
import { createDb } from "../src/db/client";
import {
  auditLog,
  examSessions,
  exams,
  loginSessions,
  sessionParticipants,
  users,
} from "../src/db/schema";
import { setSetting } from "../src/lib/settings";
import { SessionScheduler, validateSessionToken } from "../src/modules/session/lifecycle";

const minute = 60_000;
const hour = 60 * minute;

function setup() {
  const db = createDb(":memory:");
  const clock = fakeClock(0);
  db.insert(exams)
    .values({ id: "exam", name: "Ujian", durationMinutes: 60, status: "ready" })
    .run();
  const addSession = (id: string, startsAt: number, endsAt: number, requireToken = true) =>
    db
      .insert(examSessions)
      .values({
        id,
        startsAt,
        endsAt,
        requireToken,
        examId: "exam",
        name: "Sesi",
        token: "ABCDEF",
        tokenRotatedAt: 0,
        tokenRotationMinutes: 5,
        createdAt: 0,
        updatedAt: 0,
      })
      .run();
  const session = (id = "s") => db.select().from(examSessions).where(eq(examSessions.id, id)).get();
  return { db, clock, addSession, session, scheduler: new SessionScheduler(db, clock) };
}

test("scheduler opens, rotates and closes at the boundaries; repeated ticks are no-ops", () => {
  const { db, clock, addSession, session, scheduler } = setup();
  addSession("s", minute, 20 * minute);
  addSession("tokenless", minute, 20 * minute, false);
  scheduler.tick();
  expect(session()?.status).toBe("scheduled");
  clock.advance(minute);
  scheduler.tick();
  expect(session()?.status).toBe("open");
  expect(session()?.token).toBe("ABCDEF");
  clock.advance(4 * minute);
  scheduler.tick();
  const rotated = session();
  expect(rotated).toMatchObject({
    status: "open",
    previousToken: "ABCDEF",
    tokenRotatedAt: 5 * minute,
  });
  expect(rotated?.token).not.toBe("ABCDEF");
  expect(session("tokenless")?.token).toBe("ABCDEF");
  expect(validateSessionToken(db, clock, "s", rotated?.token ?? "")).toBe(true);
  expect(validateSessionToken(db, clock, "s", "AbcDEf ")).toBe(true);
  expect(validateSessionToken(db, clock, "s", "999999")).toBe(false);
  expect(validateSessionToken(db, clock, "tokenless", "")).toBe(true);
  expect(validateSessionToken(db, clock, "missing", "")).toBe(false);
  clock.advance(2 * minute);
  expect(validateSessionToken(db, clock, "s", "ABCDEF")).toBe(true);
  clock.advance(1);
  expect(validateSessionToken(db, clock, "s", "ABCDEF")).toBe(false);
  scheduler.tick();
  expect(session()).toEqual(rotated);
  clock.advance(15 * minute - 2);
  scheduler.tick();
  expect(session()?.status).toBe("open");
  clock.advance(1);
  scheduler.tick();
  const closed = session();
  const audit = db.select().from(auditLog).all();
  expect(closed?.status).toBe("closed");
  expect(audit.filter(({ entityId }) => entityId === "s").map(({ action }) => action)).toEqual([
    "open",
    "rotate_token",
    "rotate_token",
    "close",
  ]);
  scheduler.tick();
  expect(session()).toEqual(closed);
  expect(db.select().from(auditLog).all()).toEqual(audit);
});

test("restart catches up overdue and still-live sessions without repeated transitions", () => {
  const { db, clock, addSession, session } = setup();
  addSession("s", minute, 2 * minute);
  addSession("ongoing", minute, 3 * hour);
  clock.advance(2 * hour);
  const restarted = new SessionScheduler(db, clock);
  restarted.tick();
  expect(session()).toMatchObject({ status: "closed", token: "ABCDEF", updatedAt: 2 * hour });
  const ongoing = session("ongoing");
  expect(ongoing).toMatchObject({
    status: "open",
    tokenRotatedAt: 2 * hour,
    previousToken: "ABCDEF",
  });
  const audit = db.select().from(auditLog).all();
  restarted.tick();
  expect(session("ongoing")).toEqual(ongoing);
  expect(db.select().from(auditLog).all()).toEqual(audit);
});

test("closing the last scheduled exam sets active student login expiry and does not revive old logins", () => {
  const { db, clock, addSession, scheduler } = setup();
  addSession("first", 0, minute);
  addSession("last", minute, 5 * minute);
  for (const id of ["multi", "alone", "other", "staff"]) {
    db.insert(users)
      .values({
        id,
        username: id,
        role: id === "staff" ? "teacher" : "student",
        fullName: id,
        passwordHash: "test",
        plainInitialPassword: "initial",
      })
      .run();
    db.insert(loginSessions)
      .values({ id, userId: id, tokenHash: id, createdAt: 0, expiresAt: 12 * hour })
      .run();
  }
  db.insert(loginSessions)
    .values([
      { id: "expired", userId: "alone", tokenHash: "expired", createdAt: 0, expiresAt: 1 },
      {
        id: "revoked",
        userId: "alone",
        tokenHash: "revoked",
        createdAt: 0,
        expiresAt: 12 * hour,
        revokedAt: 1,
      },
    ])
    .run();
  db.insert(sessionParticipants)
    .values([
      { id: "m1", userId: "multi", sessionId: "first" },
      { id: "m2", userId: "multi", sessionId: "last" },
      { id: "a1", userId: "alone", sessionId: "first" },
      { id: "st", userId: "staff", sessionId: "first" },
    ])
    .run();
  const expiry = (id: string) =>
    db.select().from(loginSessions).where(eq(loginSessions.id, id)).get()?.expiresAt;
  const password = (id: string) =>
    db.select().from(users).where(eq(users.id, id)).get()?.plainInitialPassword;
  scheduler.tick();
  clock.advance(3 * minute);
  scheduler.tick();
  expect(expiry("alone")).toBe(3 * minute + hour);
  expect(expiry("multi")).toBe(12 * hour);
  expect(expiry("other")).toBe(12 * hour);
  expect(expiry("staff")).toBe(12 * hour);
  expect(expiry("expired")).toBe(1);
  expect(expiry("revoked")).toBe(12 * hour);
  expect(password("alone")).toBe("initial");
  setSetting(db, "clearInitialPasswordsAfterFirstSession", true);
  clock.advance(4 * minute);
  scheduler.tick();
  expect(expiry("multi")).toBe(7 * minute + hour);
  expect(password("multi")).toBe("initial");
  addSession("new", clock.now(), clock.now() + minute);
  db.insert(sessionParticipants).values({ id: "newp", userId: "other", sessionId: "new" }).run();
  scheduler.tick();
  clock.advance(3 * minute);
  scheduler.tick();
  expect(password("other")).toBeNull();
});
