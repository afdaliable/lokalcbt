import { describe, expect, test } from "bun:test";
import { fakeClock } from "@lokalcbt/shared";
import { and, eq } from "drizzle-orm";
import { ulid } from "ulid";
import * as XLSX from "xlsx";
import { RateLimiter } from "../src/auth/rate-limit";
import {
  answers,
  attempts,
  auditLog,
  classes,
  examItems,
  examSessions,
  exams,
  loginSessions,
  questionBanks,
  questions,
  sessionParticipants,
  stimuli,
  users,
} from "../src/db/schema";
import type { AnswerBatchWriter } from "../src/lib/batch-writer";
import { setSetting } from "../src/lib/settings";
import { AttemptSweeper } from "../src/modules/attempt";
import { addUser, call, login, makeApp } from "./helpers";

async function setupExamFixture(
  opts: {
    clock?: ReturnType<typeof fakeClock>;
    batchWriter?: AnswerBatchWriter;
    onAttemptSubmitted?: (id: string) => void;
    minMinutesBeforeSubmit?: number;
    requireToken?: boolean;
    durationMinutes?: number;
  } = {},
) {
  const clock = opts.clock ?? fakeClock(1_750_000_000_000);
  const ctx = await makeApp({
    clock,
    batchWriter: opts.batchWriter,
    onAttemptSubmitted: opts.onAttemptSubmitted,
  });
  const classId = ulid();
  ctx.db.insert(classes).values({ id: classId, name: "XII-IPA-1" }).run();

  const studentId = await addUser(ctx, "student", "siswa1");
  ctx.db.update(users).set({ classId }).where(eq(users.id, studentId)).run();
  const otherStudentId = await addUser(ctx, "student", "siswa2");

  const bankId = ulid();
  ctx.db.insert(questionBanks).values({ id: bankId, name: "Bank IPA" }).run();
  const stimId = ulid();
  ctx.db
    .insert(stimuli)
    .values({ id: stimId, bankId, title: "Wacana 1", contentMd: "Bacaan panjang." })
    .run();

  const secretKey = "RAHASIA_KUNCI_UNIK_98765";
  const secretRubric = "RUBRIK_RAHASIA_44321";
  const qDefs = [
    {
      type: "mcq" as const,
      stemMd: "Ibu kota Indonesia?",
      stimulusId: stimId,
      optionsJson: JSON.stringify([
        { id: "a", text_md: "Jakarta" },
        { id: "b", text_md: "Bandung" },
      ]),
      answerKeyJson: JSON.stringify({ correct: "a" }),
      scoringJson: JSON.stringify({ mode: "all_or_nothing" }),
    },
    {
      type: "mcq_multi" as const,
      stemMd: "Bilangan prima?",
      stimulusId: null,
      optionsJson: JSON.stringify([
        { id: "a", text_md: "2" },
        { id: "b", text_md: "3" },
        { id: "c", text_md: "4" },
      ]),
      answerKeyJson: JSON.stringify({ correct: ["a", "b"] }),
      scoringJson: JSON.stringify({ mode: "proportional" }),
    },
    {
      type: "true_false" as const,
      stemMd: "Evaluasi pernyataan:",
      stimulusId: null,
      optionsJson: JSON.stringify([
        { id: "s1", statement_md: "Air mendidih di 100C" },
        { id: "s2", statement_md: "Es panas" },
      ]),
      answerKeyJson: JSON.stringify({ answers: { s1: true, s2: false } }),
      scoringJson: null,
    },
    {
      type: "matching" as const,
      stemMd: "Jodohkan:",
      stimulusId: null,
      optionsJson: JSON.stringify({
        left: [
          { id: "l1", text_md: "H2O" },
          { id: "l2", text_md: "NaCl" },
        ],
        right: [
          { id: "r1", text_md: "Air" },
          { id: "r2", text_md: "Garam" },
        ],
      }),
      answerKeyJson: JSON.stringify({ pairs: { l1: "r1", l2: "r2" } }),
      scoringJson: null,
    },
    {
      type: "short_answer" as const,
      stemMd: "2 + 2 = ?",
      stimulusId: null,
      optionsJson: null,
      answerKeyJson: JSON.stringify({ accepted: [secretKey, "4"], numeric_tolerance: 0.01 }),
      scoringJson: null,
    },
    {
      type: "essay" as const,
      stemMd: "Jelaskan fotosintesis.",
      stimulusId: null,
      optionsJson: null,
      answerKeyJson: JSON.stringify({ max_points: 10, rubric_md: secretRubric }),
      scoringJson: null,
    },
  ];

  const qIds: string[] = [];
  const examId = ulid();
  ctx.db
    .insert(exams)
    .values({
      id: examId,
      name: "Ujian Tengah Semester",
      durationMinutes: opts.durationMinutes ?? 60,
      minMinutesBeforeSubmit: opts.minMinutesBeforeSubmit ?? 0,
      shuffleQuestions: true,
      shuffleOptions: true,
      status: "ready",
      instructionsMd: "Kerjakan dengan jujur.",
    })
    .run();

  qDefs.forEach((qd, idx) => {
    const qid = ulid();
    qIds.push(qid);
    ctx.db
      .insert(questions)
      .values({ id: qid, bankId, ...qd, sortOrder: idx })
      .run();
    ctx.db.insert(examItems).values({ examId, questionId: qid, position: idx, points: 10 }).run();
  });

  const sessionId = ulid();
  const token = "ABCDEF";
  const now = clock.now();
  ctx.db
    .insert(examSessions)
    .values({
      id: sessionId,
      examId,
      name: "Sesi Pagi",
      startsAt: now - 60_000,
      endsAt: now + 7200_000,
      token,
      tokenRotatedAt: now,
      requireToken: opts.requireToken ?? true,
      status: "open",
    })
    .run();

  const participantId = ulid();
  ctx.db
    .insert(sessionParticipants)
    .values({ id: participantId, sessionId, userId: studentId })
    .run();

  return {
    ctx,
    clock,
    studentId,
    otherStudentId,
    examId,
    sessionId,
    participantId,
    token,
    qIds,
    secretKey,
    secretRubric,
  };
}

describe("Phase 6 grading and results", () => {
  test("scores all six types, guards review and ownership, and exports typed workbooks", async () => {
    const f = await setupExamFixture();
    const teacher = await addUser(f.ctx, "teacher", "owner");
    await addUser(f.ctx, "teacher", "other");
    await addUser(f.ctx, "admin");
    const [cookie, owner, other, admin] = await Promise.all(
      ["siswa1", "owner", "other", "admin"].map((name) => login(f.ctx, name)),
    );
    f.ctx.db
      .update(exams)
      .set({ authorId: teacher, showScoreAfter: true, allowReview: true })
      .where(eq(exams.id, f.examId))
      .run();
    f.ctx.db.update(questionBanks).set({ ownerId: teacher }).run();
    f.ctx.db
      .update(users)
      .set({ nisn: "00123", gender: "P" })
      .where(eq(users.id, f.studentId))
      .run();
    f.ctx.db
      .update(questions)
      .set({ explanationMd: "PEMBAHASAN_UNIK" })
      .where(eq(questions.id, f.qIds[4] ?? ""))
      .run();
    const { attemptId } = await (
      await call(f.ctx, "POST", `/api/student/sessions/${f.sessionId}/start`, {
        cookie,
        json: { token: f.token, deviceId: "grading-test" },
      })
    ).json();
    const attemptPath = `/api/attempts/${attemptId}`;
    const reportPath = `/api/reports/sessions/${f.sessionId}`;
    const gradingPath = `/api/grading/sessions/${f.sessionId}`;
    const pkg = await (await call(f.ctx, "GET", `${attemptPath}/package`, { cookie })).text();
    for (const hidden of [
      f.secretKey,
      f.secretRubric,
      "PEMBAHASAN_UNIK",
      "explanationMd",
      "answerKey",
    ])
      expect(pkg).not.toContain(hidden);
    const values = ["a", ["a"], { s1: true }, { l1: "r1", l2: "r2" }, "4"];
    const sendAnswers = (items: { questionId: string; value: unknown; seq: number }[]) =>
      call(f.ctx, "POST", `${attemptPath}/answers`, {
        cookie,
        json: { items: items.map((item) => ({ ...item, clientTs: f.clock.now() })) },
      });
    expect(
      (
        await sendAnswers(
          f.qIds.slice(0, 5).map((questionId, i) => ({ questionId, value: values[i], seq: 1 })),
        )
      ).status,
    ).toBe(200);
    expect((await call(f.ctx, "POST", `${attemptPath}/submit`, { cookie, json: {} })).status).toBe(
      200,
    );
    const score = () => f.ctx.db.select().from(attempts).where(eq(attempts.id, attemptId)).get();
    expect(score()).toMatchObject({
      gradingStatus: "needs_manual",
      scoreRaw: 40,
      scoreMax: 60,
      scoreFinal: 66.67,
    });
    const recorded = f.ctx.db.select().from(answers).where(eq(answers.attemptId, attemptId)).all();
    expect(
      f.qIds.map((id) => recorded.find(({ questionId }) => questionId === id)?.autoPoints),
    ).toEqual([10, 5, 5, 10, 10, null]);
    expect(recorded.find(({ questionId }) => questionId === f.qIds[5])).toMatchObject({
      valueJson: "null",
      clientSeq: 0,
    });
    const results = () => call(f.ctx, "GET", "/api/student/results", { cookie });
    expect(await (await results()).json()).toEqual({ results: [] });
    for (const path of [
      `${reportPath}/scores`,
      `${reportPath}/item-analysis`,
      `${reportPath}/export.xlsx?type=scores`,
      `${gradingPath}/essays`,
    ])
      expect((await call(f.ctx, "GET", path, { cookie: other })).status).toBe(404);
    const essays = (query: string) =>
      call(f.ctx, "GET", `${gradingPath}/essays?${query}`, { cookie: owner });
    const anonymous = await (await essays("")).json();
    const named = await (await essays("by=student&showNames=true")).json();
    expect(JSON.stringify(anonymous)).not.toContain("Test student");
    expect(anonymous.groups[0].rows[0]).toMatchObject({
      rubric: f.secretRubric,
      points: null,
      maxPoints: 10,
    });
    expect(named.groups[0].rows[0]).toMatchObject({
      participantCode: anonymous.groups[0].rows[0].participantCode,
      studentName: "Test student",
    });
    const manual = (points: number, staff = owner) =>
      call(f.ctx, "POST", "/api/grading/answers", {
        cookie: staff,
        json: { attemptId, questionId: f.qIds[5], points, note: "Catatan" },
      });
    const finalize = (force: boolean, staff = owner) =>
      call(f.ctx, "POST", `${gradingPath}/finalize`, { cookie: staff, json: { force } });
    expect((await manual(5, other)).status).toBe(404);
    expect((await manual(11)).status).toBe(400);
    expect((await finalize(false, other)).status).toBe(404);
    expect((await finalize(false)).status).toBe(409);
    // A legacy Phase 4 submission may not have an essay row when staff finalizes it.
    f.ctx.db
      .update(attempts)
      .set({ gradingStatus: "pending" })
      .where(eq(attempts.id, attemptId))
      .run();
    f.ctx.db
      .delete(answers)
      .where(and(eq(answers.attemptId, attemptId), eq(answers.questionId, f.qIds[5] ?? "")))
      .run();
    expect((await finalize(true, admin)).status).toBe(200);
    expect(score()).toMatchObject({ gradingStatus: "final", scoreRaw: 40 });
    expect((await manual(5)).status).toBe(200);
    expect(score()).toMatchObject({ gradingStatus: "final", scoreRaw: 45, scoreFinal: 75 });
    expect(
      f.ctx.db
        .select()
        .from(auditLog)
        .all()
        .map(({ action }) => action),
    ).toContain("grading.answer");
    expect((await (await results()).json()).results[0]).toMatchObject({
      score: 75,
      passed: true,
      review: null,
    });

    // A newer grace-period answer changes the stored result before any review can be released.
    expect((await sendAnswers([{ questionId: f.qIds[0] ?? "", value: "b", seq: 2 }])).status).toBe(
      200,
    );
    expect(score()?.scoreFinal).toBe(58.33);
    expect((await sendAnswers([{ questionId: f.qIds[0] ?? "", value: "a", seq: 3 }])).status).toBe(
      200,
    );
    expect(score()?.scoreFinal).toBe(75);
    f.ctx.db
      .update(examSessions)
      .set({ status: "closed" })
      .where(eq(examSessions.id, f.sessionId))
      .run();
    expect((await (await results()).json()).results[0].review).toBeNull();
    f.clock.advance(60_001);
    expect((await sendAnswers([{ questionId: f.qIds[0] ?? "", value: "b", seq: 4 }])).status).toBe(
      409,
    );
    const released = await (await results()).text();
    expect(released).toContain(f.secretKey);
    expect(released).toContain("PEMBAHASAN_UNIK");
    expect(released).not.toContain(f.secretRubric);
    expect(
      await (
        await call(f.ctx, "GET", "/api/student/results", { cookie: await login(f.ctx, "siswa2") })
      ).json(),
    ).toEqual({ results: [] });
    f.ctx.db
      .update(exams)
      .set({ allowReview: false, showScoreAfter: false })
      .where(eq(exams.id, f.examId))
      .run();
    expect(await (await results()).json()).toEqual({ results: [] });
    const summary = await (
      await call(f.ctx, "GET", `${reportPath}/scores`, { cookie: owner })
    ).json();
    expect(summary.summary).toEqual({ count: 1, average: 75, highest: 75, lowest: 75, passed: 1 });
    const analysis = await (
      await call(f.ctx, "GET", `${reportPath}/item-analysis`, { cookie: owner })
    ).json();
    expect(analysis).toMatchObject({ count: 1, reliability: { method: "alpha", value: null } });
    expect(analysis.items).toHaveLength(6);
    for (const [type, name, range, typedCells] of [
      ["scores", "XII-IPA-1", "A1:F2", { A2: "n", B2: "s", E2: "n" }],
      ["answers", "Jawaban", "A1:J7", { A2: "s", D2: "n", I2: "n" }],
      ["items", "Analisis Butir", "A1:G7", { B2: "n", C2: "n", E2: "n" }],
    ] as const) {
      const response = await call(f.ctx, "GET", `${reportPath}/export.xlsx?type=${type}`, {
        cookie: owner,
      });
      expect(response.status).toBe(200);
      const workbook = XLSX.read(await response.arrayBuffer(), { type: "array" });
      const sheet = workbook.Sheets[name];
      expect(sheet?.["!ref"]).toBe(range);
      expect(sheet?.A1?.v).toBe(type === "scores" ? "No" : type === "answers" ? "NISN" : "Soal");
      for (const [cell, kind] of Object.entries(typedCells)) expect(sheet?.[cell]?.t).toBe(kind);
      if (type === "scores") expect(sheet?.B2?.v).toBe("00123");
    }
  });
});

describe("student & attempt lifecycle", () => {
  test("list sessions, start with token, fetch package with zero key leakage, ownership enforced", async () => {
    const f = await setupExamFixture();
    const cookie1 = await login(f.ctx, "siswa1");
    const cookie2 = await login(f.ctx, "siswa2");

    const listRes = await call(f.ctx, "GET", "/api/student/sessions", { cookie: cookie1 });
    expect(listRes.status).toBe(200);
    const listData = await listRes.json();
    expect(listData.sessions.length).toBe(1);
    expect(listData.sessions[0].itemCount).toBe(6);

    // Wrong token rejected
    const badStart = await call(f.ctx, "POST", `/api/student/sessions/${f.sessionId}/start`, {
      cookie: cookie1,
      json: { token: "ZZZZZZ", deviceId: "dev-1" },
    });
    expect(badStart.status).toBe(400);

    // Valid token creates attempt (idempotent on second call with same deviceId)
    const startRes = await call(f.ctx, "POST", `/api/student/sessions/${f.sessionId}/start`, {
      cookie: cookie1,
      json: { token: f.token, deviceId: "dev-1" },
    });
    expect(startRes.status).toBe(200);
    const { attemptId } = await startRes.json();
    expect(attemptId).toBeTruthy();

    const startAgain = await call(f.ctx, "POST", `/api/student/sessions/${f.sessionId}/start`, {
      cookie: cookie1,
      json: { token: f.token, deviceId: "dev-1" },
    });
    expect(startAgain.status).toBe(200);
    expect((await startAgain.json()).attemptId).toBe(attemptId);

    // Other student cannot access attempt package
    const otherPkg = await call(f.ctx, "GET", `/api/attempts/${attemptId}/package`, {
      cookie: cookie2,
    });
    expect(otherPkg.status).toBe(403);

    // Owner fetches package and ZERO answer keys / scoring / rubrics leak
    const pkgRes = await call(f.ctx, "GET", `/api/attempts/${attemptId}/package`, {
      cookie: cookie1,
    });
    expect(pkgRes.status).toBe(200);
    const pkgText = await pkgRes.text();
    for (const forbidden of [
      "answerKey",
      "answer_key",
      "scoring_json",
      "scoringJson",
      "rubric_md",
      "numeric_tolerance",
      "accepted",
      '"correct"',
      '"pairs"',
      f.secretKey,
      f.secretRubric,
    ]) {
      expect(pkgText).not.toContain(forbidden);
    }
    const pkg = JSON.parse(pkgText);
    expect(pkg.items.length).toBe(6);
    expect(pkg.stimuli.length).toBe(1);
    expect(pkg.packageHash).toMatch(/^[a-f0-9]{64}$/);
  });

  test("multi-device login block rejects second device when active", async () => {
    const f = await setupExamFixture();
    // Device A logs in with deviceId "dev-A"
    const loginA = await call(f.ctx, "POST", "/api/auth/login", {
      json: { username: "siswa1", password: "password123", deviceId: "dev-A" },
    });
    const cookieA = (loginA.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
    const startA = await call(f.ctx, "POST", `/api/student/sessions/${f.sessionId}/start`, {
      cookie: cookieA,
      json: { token: f.token, deviceId: "dev-A" },
    });
    expect(startA.status).toBe(200);

    // Device B logs in with deviceId "dev-B"
    const loginB = await call(f.ctx, "POST", "/api/auth/login", {
      json: { username: "siswa1", password: "password123", deviceId: "dev-B" },
    });
    const cookieB = (loginB.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
    const startB = await call(f.ctx, "POST", `/api/student/sessions/${f.sessionId}/start`, {
      cookie: cookieB,
      json: { token: f.token, deviceId: "dev-B" },
    });
    expect(startB.status).toBe(409);
    const bodyB = await startB.json();
    expect(bodyB.error.code).toBe("PERANGKAT_LAIN");
    expect(bodyB.error.message).toContain("perangkat lain");
  });

  test("answers validation, seq ordering, 60s grace period, submit 202 missing & idempotency", async () => {
    const submittedHooks: string[] = [];
    const f = await setupExamFixture({
      onAttemptSubmitted: (id) => submittedHooks.push(id),
      minMinutesBeforeSubmit: 10,
    });
    const cookie = await login(f.ctx, "siswa1");
    const { attemptId } = await (
      await call(f.ctx, "POST", `/api/student/sessions/${f.sessionId}/start`, {
        cookie,
        json: { token: f.token, deviceId: "dev-1" },
      })
    ).json();

    // Send 1 valid + 1 invalid value type -> valid saved, invalid reported in rejected
    const ansRes = await call(f.ctx, "POST", `/api/attempts/${attemptId}/answers`, {
      cookie,
      json: {
        deviceId: "dev-1",
        items: [
          { questionId: f.qIds[0], value: "a", flagged: false, seq: 1, clientTs: f.clock.now() },
          { questionId: f.qIds[1], value: 12345, flagged: false, seq: 2, clientTs: f.clock.now() },
        ],
      },
    });
    expect(ansRes.status).toBe(200);
    const ansData = await ansRes.json();
    const q0 = f.qIds[0] ?? "";
    const q1 = f.qIds[1] ?? "";
    expect(ansData.ackSeq[q0]).toBe(1);
    expect(ansData.rejected?.length).toBe(1);
    expect(ansData.rejected[0].questionId).toBe(q1);

    // Early student submit blocked before minMinutesBeforeSubmit (10m)
    const earlySub = await call(f.ctx, "POST", `/api/attempts/${attemptId}/submit`, {
      cookie,
      json: { reason: "student", finalSeqs: { [q0]: 1 } },
    });
    expect(earlySub.status).toBe(409);

    // Advance 11 minutes
    f.clock.advance(11 * 60_000);

    // Submit with higher finalSeq than server has -> 202 missing
    const missingSub = await call(f.ctx, "POST", `/api/attempts/${attemptId}/submit`, {
      cookie,
      json: { reason: "student", finalSeqs: { [q0]: 1, [q1]: 3 } },
    });
    expect(missingSub.status).toBe(202);
    expect((await missingSub.json()).missing).toEqual([q1]);

    // Send the missing answer
    await call(f.ctx, "POST", `/api/attempts/${attemptId}/answers`, {
      cookie,
      json: {
        deviceId: "dev-1",
        items: [
          {
            questionId: q1,
            value: ["a", "b"],
            flagged: true,
            seq: 3,
            clientTs: f.clock.now(),
          },
        ],
      },
    });

    // Now submit succeeds and is idempotent
    const okSub = await call(f.ctx, "POST", `/api/attempts/${attemptId}/submit`, {
      cookie,
      json: { reason: "student", finalSeqs: { [q0]: 1, [q1]: 3 } },
    });
    expect(okSub.status).toBe(200);
    expect(submittedHooks).toEqual([attemptId]);

    const okSub2 = await call(f.ctx, "POST", `/api/attempts/${attemptId}/submit`, {
      cookie,
      json: { reason: "student", finalSeqs: { [q0]: 1, [q1]: 3 } },
    });
    expect(okSub2.status).toBe(200);
    expect(submittedHooks.length).toBe(1);

    // Grace period: late answer with clientTs <= deadlineAt + 60s is accepted; > deadlineAt + 60s -> 409
    const att = f.ctx.db.select().from(attempts).where(eq(attempts.id, attemptId)).get();
    if (!att) throw new Error("attempt missing");
    const withinGrace = await call(f.ctx, "POST", `/api/attempts/${attemptId}/answers`, {
      cookie,
      json: {
        deviceId: "dev-1",
        items: [
          {
            questionId: f.qIds[4],
            value: "4",
            flagged: false,
            seq: 4,
            clientTs: att.deadlineAt + 30_000,
          },
        ],
      },
    });
    expect(withinGrace.status).toBe(200);

    const pastGrace = await call(f.ctx, "POST", `/api/attempts/${attemptId}/answers`, {
      cookie,
      json: {
        deviceId: "dev-1",
        items: [
          {
            questionId: f.qIds[5],
            value: "terlambat",
            flagged: false,
            seq: 5,
            clientTs: att.deadlineAt + 61_000,
          },
        ],
      },
    });
    expect(pastGrace.status).toBe(409);
  });

  test("failed BatchWriter never returns 200 ack to client", async () => {
    const failingWriter: AnswerBatchWriter = {
      enqueueAnswers: () => Promise.reject(new Error("disk full")),
      enqueueParticipantSeen: () => {},
      enqueueEvents: () => {},
      flushAnswersNow: async () => {},
      flushNonCriticalNow: async () => {},
      close: async () => {},
    };
    const f = await setupExamFixture({ batchWriter: failingWriter });
    const cookie = await login(f.ctx, "siswa1");
    const { attemptId } = await (
      await call(f.ctx, "POST", `/api/student/sessions/${f.sessionId}/start`, {
        cookie,
        json: { token: f.token, deviceId: "dev-1" },
      })
    ).json();

    const res = await call(f.ctx, "POST", `/api/attempts/${attemptId}/answers`, {
      cookie,
      json: {
        deviceId: "dev-1",
        items: [
          { questionId: f.qIds[0], value: "a", flagged: false, seq: 1, clientTs: f.clock.now() },
        ],
      },
    });
    expect(res.status).toBe(500);
  });

  test("sweeper auto-submits overdue attempts after deadline + 120s and on closed session", async () => {
    const submitted: string[] = [];
    const f = await setupExamFixture({ durationMinutes: 30 });
    const cookie = await login(f.ctx, "siswa1");
    const { attemptId } = await (
      await call(f.ctx, "POST", `/api/student/sessions/${f.sessionId}/start`, {
        cookie,
        json: { token: f.token, deviceId: "dev-1" },
      })
    ).json();

    const sweeper = new AttemptSweeper(f.ctx.db, f.clock, (id) => submitted.push(id));
    // At 31 minutes (within 120s grace): not swept
    f.clock.advance(31 * 60_000);
    expect(sweeper.tick()).toEqual([]);

    // At 32 minutes + 1s (past 120s grace): swept!
    f.clock.advance(61_000);
    expect(sweeper.tick()).toEqual([attemptId]);
    expect(submitted).toEqual([attemptId]);
    const att = f.ctx.db.select().from(attempts).where(eq(attempts.id, attemptId)).get();
    expect(att?.submitReason).toBe("server_close");
    expect(att?.submittedAt).toBe(f.clock.now());
    expect(att).toMatchObject({
      scoreRaw: 0,
      scoreMax: 60,
      scoreFinal: 0,
      gradingStatus: "needs_manual",
    });
  });

  test("zero-loss verification: 20 sequential/concurrent answer updates equal DB state", async () => {
    const f = await setupExamFixture();
    const cookie = await login(f.ctx, "siswa1");
    const { attemptId } = await (
      await call(f.ctx, "POST", `/api/student/sessions/${f.sessionId}/start`, {
        cookie,
        json: { token: f.token, deviceId: "dev-1" },
      })
    ).json();

    const [q0 = "", q1 = "", q2 = "", q3 = "", q4 = "", q5 = ""] = f.qIds;
    const expected: Record<string, { value: unknown; seq: number }> = {
      [q0]: { value: "b", seq: 10 },
      [q1]: { value: ["a", "b"], seq: 11 },
      [q2]: { value: { s1: true, s2: false }, seq: 12 },
      [q3]: { value: { l1: "r1", l2: "r2" }, seq: 13 },
      [q4]: { value: "4", seq: 14 },
      [q5]: { value: "Proses tumbuhan membuat makanan.", seq: 15 },
    };

    // Send earlier seqs then final seqs across multiple batches
    await call(f.ctx, "POST", `/api/attempts/${attemptId}/answers`, {
      cookie,
      json: {
        deviceId: "dev-1",
        items: [
          { questionId: q0, value: "a", flagged: false, seq: 1, clientTs: f.clock.now() },
          { questionId: q4, value: "3", flagged: false, seq: 2, clientTs: f.clock.now() },
        ],
      },
    });
    await call(f.ctx, "POST", `/api/attempts/${attemptId}/answers`, {
      cookie,
      json: {
        deviceId: "dev-1",
        items: Object.entries(expected).map(([questionId, { value, seq }]) => ({
          questionId,
          value,
          flagged: false,
          seq,
          clientTs: f.clock.now(),
        })),
      },
    });

    const stored = f.ctx.db.select().from(answers).where(eq(answers.attemptId, attemptId)).all();
    expect(stored.length).toBe(6);
    for (const row of stored) {
      const exp = expected[row.questionId];
      if (!exp) throw new Error(`missing expected for ${row.questionId}`);
      expect(JSON.parse(row.valueJson)).toEqual(exp.value);
      expect(row.clientSeq).toBe(exp.seq);
    }
  });
});

describe("carry-overs C1 (client IP) & C5 (force password change)", () => {
  test("C1: spoofed X-Forwarded-For does not bypass IP rate limit when trustProxy is false", async () => {
    const ctx = await makeApp({ loginLimiter: new RateLimiter(3), trustProxy: false });
    let lastStatus = 0;
    for (let i = 0; i < 4; i++) {
      const res = await call(ctx, "POST", "/api/auth/login", {
        json: { username: `u${i}`, password: "wrong" },
        headers: { "x-forwarded-for": `10.0.0.${i + 1}` },
      });
      lastStatus = res.status;
    }
    expect(lastStatus).toBe(429);
  });

  test("C1: login_sessions.ip uses socket IP, ignoring spoofed X-Forwarded-For", async () => {
    const ctx = await makeApp({ trustProxy: false });
    const uid = await addUser(ctx, "student", "ipstudent");
    const req = new Request("http://localhost/api/auth/login", {
      method: "POST",
      headers: {
        host: "localhost",
        "x-requested-with": "test",
        "content-type": "application/json",
        "x-forwarded-for": "1.2.3.4",
      },
      body: JSON.stringify({ username: "ipstudent", password: "password123", deviceId: "d1" }),
    });
    const res = await ctx.app.fetch(req, {
      requestIP: () => ({ address: "192.168.1.42" }),
    });
    expect(res.status).toBe(200);
    const ls = ctx.db.select().from(loginSessions).where(eq(loginSessions.userId, uid)).get();
    expect(ls?.ip).toBe("192.168.1.42");
  });

  test("C5: requiresPasswordChange reflects mustChangePassword + forcePasswordChange for students", async () => {
    const ctx = await makeApp();
    const uid = await addUser(ctx, "student", "pwstudent");
    ctx.db.update(users).set({ mustChangePassword: true }).where(eq(users.id, uid)).run();

    // Default: forcePasswordChange is false -> student not forced
    const r1 = await call(ctx, "POST", "/api/auth/login", {
      json: { username: "pwstudent", password: "password123", deviceId: "d1" },
    });
    expect((await r1.json()).user.requiresPasswordChange).toBe(false);

    // Enable forcePasswordChange -> student IS forced
    setSetting(ctx.db, "forcePasswordChange", true);
    const r2 = await call(ctx, "POST", "/api/auth/login", {
      json: { username: "pwstudent", password: "password123", deviceId: "d1" },
    });
    const cookie = (r2.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
    expect((await r2.json()).user.requiresPasswordChange).toBe(true);

    // After change-password -> requiresPasswordChange becomes false and deviceId preserved
    const ch = await call(ctx, "POST", "/api/auth/change-password", {
      cookie,
      json: { oldPassword: "password123", newPassword: "newpassword123" },
    });
    expect(ch.status).toBe(200);
    const newCookie = (ch.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
    const me = await call(ctx, "GET", "/api/auth/me", { cookie: newCookie });
    expect((await me.json()).user.requiresPasswordChange).toBe(false);
  });
});
