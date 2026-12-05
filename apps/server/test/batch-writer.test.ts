import { describe, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { ulid } from "ulid";
import { createDb } from "../src/db/client";
import {
  answers,
  attemptEvents,
  attempts,
  examSessions,
  exams,
  questionBanks,
  questions,
  sessionParticipants,
  users,
} from "../src/db/schema";
import { BatchWriter } from "../src/lib/batch-writer";

function seedAttempt(db: ReturnType<typeof createDb>, qCount = 5) {
  const userId = ulid();
  const bankId = ulid();
  const examId = ulid();
  const sessionId = ulid();
  const participantId = ulid();
  const attemptId = ulid();
  const now = Date.now();
  db.insert(users)
    .values({
      id: userId,
      role: "student",
      username: `s_${userId.slice(-6)}`,
      fullName: "Siswa",
      passwordHash: "h",
    })
    .run();
  db.insert(questionBanks).values({ id: bankId, name: "Bank" }).run();
  const qIds: string[] = [];
  for (let i = 0; i < qCount; i++) {
    const qid = ulid();
    qIds.push(qid);
    db.insert(questions)
      .values({
        id: qid,
        bankId,
        type: "mcq",
        stemMd: `Soal ${i}`,
        optionsJson: JSON.stringify([
          { id: "a", text_md: "A" },
          { id: "b", text_md: "B" },
        ]),
        answerKeyJson: JSON.stringify({ correct: "a" }),
      })
      .run();
  }
  db.insert(exams)
    .values({ id: examId, name: "Ujian", durationMinutes: 60, status: "ready" })
    .run();
  db.insert(examSessions)
    .values({
      id: sessionId,
      examId,
      name: "Sesi 1",
      startsAt: now - 1000,
      endsAt: now + 3600_000,
      token: "ABCDEF",
      tokenRotatedAt: now,
      status: "open",
    })
    .run();
  db.insert(sessionParticipants).values({ id: participantId, sessionId, userId }).run();
  db.insert(attempts)
    .values({
      id: attemptId,
      participantId,
      seed: "seed1",
      itemOrderJson: JSON.stringify(qIds),
      optionOrderJson: JSON.stringify({}),
      startedAt: now,
      deadlineAt: now + 3600_000,
    })
    .run();
  return { attemptId, participantId, qIds };
}

describe("BatchWriter", () => {
  test("flushes on timer (250ms fake timer) and resolves ack only after commit", async () => {
    const db = createDb(":memory:");
    const { attemptId, qIds } = seedAttempt(db, 2);
    const timers: { fn: () => void; ms: number; cleared: boolean }[] = [];
    const writer = new BatchWriter(db, {
      answerFlushMs: 250,
      answerMaxItems: 500,
      setTimer: (fn, ms) => {
        const entry = { fn, ms, cleared: false };
        timers.push(entry);
        return entry as unknown as ReturnType<typeof setTimeout>;
      },
      clearTimer: (id) => {
        (id as unknown as { cleared: boolean }).cleared = true;
      },
    });

    let resolved = false;
    const q0 = qIds[0] ?? "";
    const p = writer
      .enqueueAnswers([
        {
          attemptId,
          questionId: q0,
          valueJson: '"a"',
          flagged: false,
          clientSeq: 1,
          clientTs: 1000,
          serverTs: 1000,
        },
      ])
      .then((ack) => {
        resolved = true;
        return ack;
      });

    // Not flushed yet: timer hasn't fired and DB is empty
    await Promise.resolve();
    expect(resolved).toBe(false);
    expect(db.select().from(answers).all().length).toBe(0);
    expect(timers.length).toBe(1);
    expect(timers[0]?.ms).toBe(250);

    // Fire fake timer
    timers[0]?.fn();
    const ack = await p;
    expect(resolved).toBe(true);
    expect(ack[q0]).toBe(1);
    expect(db.select().from(answers).all().length).toBe(1);
  });

  test("flushes immediately when hitting 500-item threshold", async () => {
    const db = createDb(":memory:");
    const { attemptId, qIds } = seedAttempt(db, 10);
    let timerFired = false;
    const writer = new BatchWriter(db, {
      answerFlushMs: 60_000,
      answerMaxItems: 500,
      setTimer: (fn) => {
        timerFired = true;
        return setTimeout(fn, 60_000);
      },
    });

    const items = Array.from({ length: 500 }, (_, i) => ({
      attemptId,
      questionId: qIds[i % qIds.length] ?? "",
      valueJson: '"a"',
      flagged: false,
      clientSeq: i + 1,
      clientTs: 1000 + i,
      serverTs: 1000 + i,
    }));
    const ack = await writer.enqueueAnswers(items);
    expect(timerFired).toBe(false);
    expect(Object.keys(ack).length).toBe(10);
    expect(ack[qIds[9] ?? ""]).toBe(500);
  });

  test("enforces monotonic client_seq: higher wins, lower/duplicate ignored but ack returns stored seq", async () => {
    const db = createDb(":memory:");
    const { attemptId, qIds } = seedAttempt(db, 1);
    const writer = new BatchWriter(db, { answerFlushMs: 5 });

    const q = qIds[0] ?? "";
    // Out-of-order: seq 5 arrives first, then seq 3 (stale), then seq 5 (dup), then seq 7
    const ack1 = await writer.enqueueAnswers([
      {
        attemptId,
        questionId: q,
        valueJson: '"b"',
        flagged: false,
        clientSeq: 5,
        clientTs: 1,
        serverTs: 1,
      },
    ]);
    expect(ack1[q]).toBe(5);

    const ack2 = await writer.enqueueAnswers([
      {
        attemptId,
        questionId: q,
        valueJson: '"a"',
        flagged: true,
        clientSeq: 3,
        clientTs: 2,
        serverTs: 2,
      },
    ]);
    expect(ack2[q]).toBe(5); // Ack reports stored higher seq so client can clear outbox

    const rowAfterStale = db.select().from(answers).where(eq(answers.attemptId, attemptId)).get();
    expect(rowAfterStale?.valueJson).toBe('"b"');
    expect(rowAfterStale?.clientSeq).toBe(5);

    const ack3 = await writer.enqueueAnswers([
      {
        attemptId,
        questionId: q,
        valueJson: '"a"',
        flagged: true,
        clientSeq: 7,
        clientTs: 3,
        serverTs: 3,
      },
    ]);
    expect(ack3[q]).toBe(7);
    const rowAfterNewer = db.select().from(answers).where(eq(answers.attemptId, attemptId)).get();
    expect(rowAfterNewer?.valueJson).toBe('"a"');
    expect(rowAfterNewer?.flagged).toBe(true);
    expect(rowAfterNewer?.clientSeq).toBe(7);
  });

  test("rejects batch promises on DB error and never sends ack", async () => {
    const db = createDb(":memory:");
    const writer = new BatchWriter(db, { answerFlushMs: 5 });
    // FK violation: nonexistent attemptId
    await expect(
      writer.enqueueAnswers([
        {
          attemptId: "nonexistent-attempt",
          questionId: "nonexistent-q",
          valueJson: '"a"',
          flagged: false,
          clientSeq: 1,
          clientTs: 1,
          serverTs: 1,
        },
      ]),
    ).rejects.toThrow();
  });

  test("flushes non-critical participant seen and attempt events", async () => {
    const db = createDb(":memory:");
    const { attemptId, participantId } = seedAttempt(db, 1);
    const writer = new BatchWriter(db, { nonCriticalFlushMs: 60_000 });
    writer.enqueueParticipantSeen(participantId, 5000);
    writer.enqueueParticipantSeen(participantId, 3000); // older ignored
    writer.enqueueEvents([
      { attemptId, type: "blur", payloadJson: null, clientTs: 4000, serverTs: 5000 },
    ]);
    await writer.flushNonCriticalNow();

    const p = db
      .select()
      .from(sessionParticipants)
      .where(eq(sessionParticipants.id, participantId))
      .get();
    expect(p?.lastSeenAt).toBe(5000);
    const evs = db.select().from(attemptEvents).where(eq(attemptEvents.attemptId, attemptId)).all();
    expect(evs.length).toBe(1);
    expect(evs[0]?.type).toBe("blur");
  });
});
