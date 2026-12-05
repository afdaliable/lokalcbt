import { describe, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import {
  attemptEvents,
  attempts,
  auditLog,
  examSessions,
  exams,
  loginSessions,
  sessionParticipants,
} from "../src/db/schema";
import { SseHub } from "../src/lib/sse-hub";
import { SessionScheduler } from "../src/modules/session";
import { addUser, call, login, makeApp } from "./helpers";

const decode = (value: Uint8Array | undefined) => new TextDecoder().decode(value);

async function fixture() {
  let now = Date.now();
  const clock = { now: () => now };
  const submitted: string[] = [];
  const ctx = await makeApp({ clock, onAttemptSubmitted: (id) => submitted.push(id) });
  const [teacherId, studentId, student2Id] = await Promise.all([
    addUser(ctx, "teacher"),
    addUser(ctx, "student"),
    addUser(ctx, "student", "absent"),
    addUser(ctx, "admin"),
    addUser(ctx, "proctor"),
  ]);
  const { db } = ctx;
  db.insert(exams)
    .values({ id: "exam", authorId: teacherId, name: "Ujian", durationMinutes: 20 })
    .run();
  db.insert(examSessions)
    .values([
      {
        id: "session",
        name: "Sesi",
        examId: "exam",
        startsAt: now,
        endsAt: now + 1_000,
        status: "open",
        token: "AAAAAA",
        tokenRotatedAt: now,
        requireToken: false,
      },
      {
        id: "other",
        name: "Lainnya",
        examId: "exam",
        startsAt: now,
        endsAt: now + 1_000,
        status: "closed",
        token: "BBBBBB",
        tokenRotatedAt: now,
      },
    ])
    .run();
  db.insert(sessionParticipants)
    .values([
      {
        id: "pid",
        sessionId: "session",
        userId: studentId,
        status: "in_progress",
        lastSeenAt: now - 44_999,
      },
      { id: "absent", sessionId: "session", userId: student2Id },
      { id: "other-pid", sessionId: "other", userId: studentId },
    ])
    .run();
  db.insert(attempts)
    .values({
      id: "attempt",
      participantId: "pid",
      seed: "seed",
      itemOrderJson: "[]",
      optionOrderJson: "{}",
      startedAt: now,
      deadlineAt: now + 1_000,
    })
    .run();
  const [proctor, admin, student, teacher] = await Promise.all([
    login(ctx, "proctor"),
    login(ctx, "admin"),
    login(ctx, "student"),
    login(ctx, "teacher"),
  ]);
  const req = (method: string, suffix: string, json?: unknown, cookie = proctor) =>
    call(ctx, method, `/api/sessions/session/${suffix}`, { cookie, json });
  return {
    ...ctx,
    req,
    admin,
    student,
    teacher,
    proctor,
    clock,
    advance: (ms: number) => {
      now += ms;
    },
    submitted,
  };
}

describe("SSE", () => {
  test("snapshots are immediate; publish is room-scoped; abort and cancel clean up", async () => {
    const hub = new SseHub();
    const signalA = new AbortController();
    const signalB = new AbortController();
    const closed: string[] = [];
    const a = hub
      .subscribe("a", signalA.signal, { initial: true }, () => closed.push("a"))
      .getReader();
    const b = hub.subscribe("b", signalB.signal, {}, () => closed.push("b")).getReader();
    expect(decode((await a.read()).value)).toBe("retry: 1000\n\n");
    expect(decode((await a.read()).value)).toContain('event: snapshot\ndata: {"initial":true}');
    await b.read();
    await b.read();
    hub.publish("b", { type: "participant", data: { id: "b" } });
    hub.publish("a", { type: "participant", data: { id: "a" } });
    expect(decode((await a.read()).value)).toContain('{"id":"a"}');
    expect(decode((await b.read()).value)).toContain('{"id":"b"}');
    signalA.abort();
    expect((await a.read()).done).toBe(true);
    await b.cancel();
    signalB.abort();
    expect(closed).toEqual(["a", "b"]);
  });

  test("a burst of participant changes is coalesced into one refresh", async () => {
    const { app, db, proctor } = await fixture();
    const signal = new AbortController();
    const result = await app.request("http://localhost/api/sessions/session/stream", {
      headers: { cookie: proctor },
      signal: signal.signal,
    });
    expect(result.headers.get("x-accel-buffering")).toBe("no");
    const stream = result.body?.getReader();
    if (!stream) throw new Error("No SSE body");
    try {
      expect(decode((await stream.read()).value)).toContain("retry:");
      expect(decode((await stream.read()).value)).toContain("event: snapshot");
      for (const extraMinutes of [5, 10, 15]) {
        db.update(sessionParticipants)
          .set({ extraMinutes })
          .where(eq(sessionParticipants.id, "pid"))
          .run();
      }
      const change = decode((await stream.read()).value);
      expect(change).toContain("event: participant");
      expect(change).toContain('"extraMinutes":15');
      db.update(sessionParticipants)
        .set({ extraMinutes: 20 })
        .where(eq(sessionParticipants.id, "pid"))
        .run();
      const start = performance.now();
      expect(decode((await stream.read()).value)).toContain('"extraMinutes":20');
      expect(performance.now() - start).toBeGreaterThan(800);
    } finally {
      await stream.cancel();
    }
  });
});

test("participant threshold uses only blur/fullscreen; connection expires at 45 seconds", async () => {
  const { db, req, admin, advance, app } = await fixture();
  for (const [i, type] of ["blur", "fullscreen_exit", "visibilitychange", "blur"].entries()) {
    db.insert(attemptEvents)
      .values({ id: String(i), attemptId: "attempt", type, serverTs: Date.now() })
      .run();
  }
  async function participant() {
    return (await (await req("GET", "participants")).json()).items.find(
      (row: { id: string }) => row.id === "pid",
    );
  }
  expect(await participant()).toMatchObject({ online: true, suspiciousCount: 3, suspicious: true });
  expect(
    (
      await call({ app, db }, "PATCH", "/api/settings", {
        cookie: admin,
        json: { suspiciousThreshold: 4 },
      })
    ).status,
  ).toBe(200);
  advance(1);
  expect(await participant()).toMatchObject({
    online: false,
    suspiciousCount: 3,
    suspicious: false,
  });
});

test("audited actions, timers and message targeting stay scoped to the session", async () => {
  const ctx = await fixture();
  const { db, req, student, submitted, clock, advance } = ctx;
  const heartbeat = () =>
    call(ctx, "POST", "/api/attempts/attempt/heartbeat", { cookie: student, json: {} });
  const baseline = (await (await heartbeat()).json()).deadlineAt;
  expect((await req("POST", "participants/other-pid/block")).status).toBe(404);
  expect(
    (await req("POST", "participants/add-time-all", { minutes: 5, roomId: "wrong" })).status,
  ).toBe(400);
  expect((await req("POST", "participants/pid/block")).ok).toBe(true);
  expect(await (await heartbeat()).json()).toMatchObject({ status: "blocked" });
  expect((await req("POST", "participants/pid/unblock")).ok).toBe(true);
  expect((await req("POST", "participants/pid/add-time", { minutes: 5 })).ok).toBe(true);
  expect((await req("POST", "participants/add-time-all", { minutes: 10 })).ok).toBe(true);
  advance(130_000);
  new SessionScheduler(db, clock).tick();
  expect(db.select().from(examSessions).where(eq(examSessions.id, "session")).get()?.status).toBe(
    "open",
  );
  expect((await req("POST", "message", { text: "Bersama" })).ok).toBe(true);
  expect((await req("POST", "message", { text: "Pribadi", participantId: "absent" })).ok).toBe(
    true,
  );
  expect(await (await heartbeat()).json()).toMatchObject({
    status: "in_progress",
    deadlineAt: baseline + 900_000,
    message: "Bersama",
  });
  expect((await req("POST", "participants/pid/force-submit")).ok).toBe(true);
  expect(await (await heartbeat()).json()).toMatchObject({ status: "force_submitted" });
  expect(submitted).toEqual(["attempt"]);
  expect(db.select().from(attempts).get()?.submitReason).toBe("proctor");
  expect(db.select().from(attempts).get()?.gradingStatus).toBe("auto_done");
  expect((await req("POST", "participants/pid/reset-login")).ok).toBe(true);
  expect((await heartbeat()).status).toBe(401);
  expect(
    db
      .select()
      .from(loginSessions)
      .all()
      .filter((row) => row.revokedAt),
  ).toMatchObject([{ deviceId: null }]);
  expect(
    db
      .select()
      .from(auditLog)
      .all()
      .map((row) => row.action),
  ).toEqual(
    expect.arrayContaining([
      "block",
      "unblock",
      "add_time",
      "add_time_all",
      "message",
      "force_submit",
      "reset_login",
    ]),
  );
});

test("minutes upsert stable attendance and escape print HTML; closed sessions deny proctors", async () => {
  const ctx = await fixture();
  const { req, teacher, proctor } = ctx;
  expect((await req("POST", "minutes", { supervisorName: "Awal", notes: "" })).ok).toBe(true);
  expect(
    await (
      await req("POST", "minutes", { supervisorName: "A & B", notes: "<script>alert(1)</script>" })
    ).json(),
  ).toMatchObject({ present: 1, absent: 1, supervisorName: "A & B" });
  const html = await (await req("GET", "minutes/print")).text();
  expect(html).toContain("A &amp; B");
  expect(html).toContain("&lt;script&gt;");
  expect(html).not.toContain("<script>");
  for (const [cookie, expected] of [
    [proctor, 403],
    [teacher, 200],
  ] as const) {
    expect((await call(ctx, "GET", "/api/sessions/other/minutes", { cookie })).status).toBe(
      expected,
    );
  }
});
