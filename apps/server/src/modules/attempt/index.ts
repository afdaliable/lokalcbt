import type { Clock, QuestionType } from "@lokalcbt/shared";
import { and, asc, eq, gt, inArray, isNotNull, isNull, ne } from "drizzle-orm";
import { Hono } from "hono";
import { ulid } from "ulid";
import { z } from "zod";
import { type Env, currentUser, requireRole } from "../../auth/session";
import type { Db } from "../../db/client";
import {
  answers,
  attempts,
  classes,
  examSessions,
  exams,
  loginSessions,
  rooms,
  sessionParticipants,
  subjects,
} from "../../db/schema";
import type { AnswerBatchWriter } from "../../lib/batch-writer";
import { resolveClientIp } from "../../lib/client-ip";
import { AppError, body } from "../../lib/http";
import { buildStudentItems, loadPackageSource, readPackageMedia } from "../../lib/package";
import { getSetting } from "../../lib/settings";
import { gradeSubmittedAttempt } from "../grading/scoring";
import { SUBMITTED_ANSWER_GRACE_MS, studentResults } from "../grading/student-results";
import { latestSessionMessage } from "../proctor/message";
import { SESSION_GRACE_MS, validateSessionToken } from "../session/lifecycle";
import type { AttemptSubmittedHook } from "./sweeper";

export { AttemptSweeper, SWEEPER_GRACE_MS, type AttemptSubmittedHook } from "./sweeper";

export const ANSWER_GRACE_MS = 60_000;
const MINUTE = 60_000;

const startInput = z.object({
  token: z.string().optional(),
  deviceId: z.string().trim().min(1, "ID perangkat wajib diisi.").max(100),
});

const answerItemInput = z.object({
  questionId: z.string().min(1),
  value: z.unknown(),
  flagged: z.boolean().default(false),
  seq: z.number().int().positive(),
  clientTs: z.number().int().nonnegative(),
});

const answersBodyInput = z.object({
  deviceId: z.string().max(100).optional(),
  items: z.array(answerItemInput).max(500),
});

const submitBodyInput = z.object({
  reason: z.enum(["student", "timeout"]).default("student"),
  finalSeqs: z.record(z.string(), z.number().int().nonnegative()).default({}),
});

const EVENT_TYPES = [
  "blur",
  "android_exit",
  "focus",
  "visibilitychange",
  "fullscreen_exit",
  "copy",
  "paste",
  "contextmenu",
  "offline",
  "online",
  "reload",
  "resume",
] as const;

const eventsBodyInput = z.object({
  events: z
    .array(
      z.object({
        type: z.enum(EVENT_TYPES),
        payload: z.unknown().optional(),
        clientTs: z.number().int().nonnegative().optional(),
      }),
    )
    .max(200),
});

const valueSchemas: Record<QuestionType, z.ZodTypeAny> = {
  mcq: z.string().nullable(),
  mcq_multi: z.array(z.string()),
  true_false: z.record(z.string(), z.boolean()),
  matching: z.record(z.string(), z.string()),
  short_answer: z.string(),
  essay: z.string(),
};

const sha256 = (s: string) => new Bun.CryptoHasher("sha256").update(s).digest("hex");
const randomSeed = () => Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString("hex");

type CachedExamPackage = {
  examUpdatedAt: number;
  source: ReturnType<typeof loadPackageSource>;
  byQuestionId: Map<string, ReturnType<typeof loadPackageSource>["pool"][number]>;
  byStimulusId: Map<string, ReturnType<typeof loadPackageSource>["stimuli"][number]>;
  pointsByQuestionId: Map<string, number>;
};

function createExamPackageCache() {
  const cache = new Map<string, CachedExamPackage>();
  return {
    get(db: Db, exam: typeof exams.$inferSelect): CachedExamPackage {
      const hit = cache.get(exam.id);
      if (hit && hit.examUpdatedAt === exam.updatedAt) return hit;
      const source = loadPackageSource(db, exam);
      const entry: CachedExamPackage = {
        examUpdatedAt: exam.updatedAt,
        source,
        byQuestionId: new Map(source.pool.map((q) => [q.questionId, q])),
        byStimulusId: new Map(source.stimuli.map((s) => [s.id, s])),
        pointsByQuestionId: new Map(source.fixedItems.map((i) => [i.questionId, i.points])),
      };
      cache.set(exam.id, entry);
      return entry;
    },
  };
}

type TextOption = { id: string; text_md: string; media_id?: string };
type Statement = { id: string; statement_md: string };
type StudentOptions =
  | TextOption[]
  | Statement[]
  | { left: TextOption[]; right: TextOption[] }
  | null;

function ordered<T extends { id: string }>(options: T[], ids: string[]): T[] {
  const byId = new Map(options.map((o) => [o.id, o]));
  const result = ids.flatMap((id) => byId.get(id) ?? []);
  // Include any options not listed in ids (defensive)
  if (result.length < options.length) {
    const seen = new Set(result.map((o) => o.id));
    for (const o of options) if (!seen.has(o.id)) result.push(o);
  }
  return result;
}

function projectOptions(
  question: { type: QuestionType; optionsJson: string | null },
  optionIds: string[],
): StudentOptions {
  if (question.type === "essay" || question.type === "short_answer") return null;
  const raw: unknown = question.optionsJson ? JSON.parse(question.optionsJson) : null;
  const records = (v: unknown): Record<string, unknown>[] =>
    Array.isArray(v)
      ? v.filter((x): x is Record<string, unknown> => !!x && typeof x === "object")
      : [];
  const toTextOpts = (v: unknown): TextOption[] =>
    records(v).flatMap(({ id, text_md, media_id }) =>
      typeof id === "string"
        ? [
            {
              id,
              text_md: typeof text_md === "string" ? text_md : "",
              ...(typeof media_id === "string" ? { media_id } : {}),
            },
          ]
        : [],
    );
  if (question.type === "matching") {
    const m = raw as { left?: unknown; right?: unknown } | null;
    const left = toTextOpts(m?.left);
    const right = toTextOpts(m?.right);
    return { left, right: ordered(right, optionIds) };
  }
  if (question.type === "true_false") {
    const stmts: Statement[] = records(raw).flatMap(({ id, statement_md }) =>
      typeof id === "string" && typeof statement_md === "string" ? [{ id, statement_md }] : [],
    );
    return ordered(stmts, optionIds);
  }
  return ordered(toTextOpts(raw), optionIds);
}

function attemptStatus(
  participantStatus: typeof sessionParticipants.$inferSelect.status,
  attempt: Pick<typeof attempts.$inferSelect, "submittedAt" | "submitReason">,
): "in_progress" | "blocked" | "force_submitted" | "submitted" {
  if (participantStatus === "blocked") return "blocked";
  if (attempt.submittedAt !== null) {
    return attempt.submitReason === "proctor" ? "force_submitted" : "submitted";
  }
  return "in_progress";
}

function loadOwnedAttempt(db: Db, attemptId: string, userId: string) {
  const row = db
    .select({
      attempt: attempts,
      participant: sessionParticipants,
      session: examSessions,
      exam: exams,
    })
    .from(attempts)
    .innerJoin(sessionParticipants, eq(sessionParticipants.id, attempts.participantId))
    .innerJoin(examSessions, eq(examSessions.id, sessionParticipants.sessionId))
    .innerJoin(exams, eq(exams.id, examSessions.examId))
    .where(eq(attempts.id, attemptId))
    .get();
  if (!row) throw new AppError(404, "ATTEMPT_TIDAK_ADA", "Ujian tidak ditemukan.");
  if (row.participant.userId !== userId)
    throw new AppError(403, "DILARANG", "Kamu tidak punya akses ke ujian ini.");
  return row;
}

export function studentRoutes(db: Db, clock: Clock, opts: { trustProxy?: boolean } = {}) {
  const r = new Hono<Env>();
  r.use("*", requireRole("student"));
  const trustProxy = opts.trustProxy ?? false;

  r.get("/sessions", (c) => {
    const me = currentUser(c);
    const rows = db
      .select({
        session: examSessions,
        participant: sessionParticipants,
        exam: exams,
        subjectName: subjects.name,
        roomName: rooms.name,
        attemptId: attempts.id,
        submittedAt: attempts.submittedAt,
      })
      .from(sessionParticipants)
      .innerJoin(examSessions, eq(examSessions.id, sessionParticipants.sessionId))
      .innerJoin(exams, eq(exams.id, examSessions.examId))
      .leftJoin(subjects, eq(subjects.id, exams.subjectId))
      .leftJoin(rooms, eq(rooms.id, examSessions.roomId))
      .leftJoin(attempts, eq(attempts.participantId, sessionParticipants.id))
      .where(and(eq(sessionParticipants.userId, me.id), eq(examSessions.status, "open")))
      .orderBy(asc(examSessions.startsAt), asc(examSessions.id))
      .all();

    const className = me.classId
      ? (db.select({ name: classes.name }).from(classes).where(eq(classes.id, me.classId)).get()
          ?.name ?? null)
      : null;

    const sessions = rows.map((row) => {
      const sel = JSON.parse(row.exam.selectionJson) as
        | { mode: "fixed" }
        | { mode: "random_from_banks"; rules: { count: number }[] };
      const itemCount =
        sel.mode === "fixed"
          ? loadPackageSource(db, row.exam).fixedItems.length
          : sel.rules.reduce((sum, rule) => sum + rule.count, 0);
      return {
        id: row.session.id,
        name: row.session.name,
        examId: row.exam.id,
        examName: row.exam.name,
        subjectName: row.subjectName ?? null,
        roomName: row.roomName ?? null,
        durationMinutes: row.exam.durationMinutes + row.participant.extraMinutes,
        itemCount,
        requireToken: row.session.requireToken,
        instructionsMd: row.exam.instructionsMd ?? null,
        participantStatus: row.participant.status,
        attemptId: row.attemptId ?? null,
        submittedAt: row.submittedAt ?? null,
        startsAt: row.session.startsAt,
        endsAt: row.session.endsAt,
      };
    });

    return c.json({
      student: { id: me.id, fullName: me.fullName, username: me.username, className },
      sessions,
    });
  });

  r.post("/sessions/:id/start", async (c) => {
    const me = currentUser(c);
    const sessionId = c.req.param("id");
    const input = await body(c, startInput);
    const now = clock.now();
    const clientIp = resolveClientIp(c, trustProxy);
    const deviceLabel = (c.req.header("user-agent") ?? "").slice(0, 200) || null;

    const row = db
      .select({
        participant: sessionParticipants,
        session: examSessions,
        exam: exams,
      })
      .from(sessionParticipants)
      .innerJoin(examSessions, eq(examSessions.id, sessionParticipants.sessionId))
      .innerJoin(exams, eq(exams.id, examSessions.examId))
      .where(
        and(eq(sessionParticipants.sessionId, sessionId), eq(sessionParticipants.userId, me.id)),
      )
      .get();

    if (!row) throw new AppError(404, "SESI_TIDAK_ADA", "Kamu tidak terdaftar pada sesi ini.");
    if (row.participant.status === "blocked")
      throw new AppError(403, "DIBLOKIR", "Akun diblokir. Hubungi pengawas.");
    if (row.session.status !== "open")
      throw new AppError(409, "SESI_TUTUP", "Sesi ujian tidak sedang dibuka.");

    // Multi-device check: reject if another active login session exists for a different deviceId.
    if (getSetting(db, "blockMultiDevice", true)) {
      const otherDevice = db
        .select({ id: loginSessions.id })
        .from(loginSessions)
        .where(
          and(
            eq(loginSessions.userId, me.id),
            isNull(loginSessions.revokedAt),
            gt(loginSessions.expiresAt, now),
            isNotNull(loginSessions.deviceId),
            ne(loginSessions.deviceId, input.deviceId),
          ),
        )
        .get();
      if (otherDevice) {
        throw new AppError(
          409,
          "PERANGKAT_LAIN",
          "Akun sedang dipakai di perangkat lain, minta pengawas untuk reset login",
        );
      }
    }

    // Check existing attempt before token validation? Spec says validate token if requireToken.
    const existing = db
      .select()
      .from(attempts)
      .where(eq(attempts.participantId, row.participant.id))
      .get();

    if (
      !existing &&
      now >= row.session.endsAt + row.participant.extraMinutes * MINUTE + SESSION_GRACE_MS
    )
      throw new AppError(409, "SESI_TUTUP", "Waktu untuk memulai ujian sudah berakhir.");

    if (existing?.submittedAt !== null && existing !== undefined) {
      throw new AppError(409, "SUDAH_SELESAI", "Ujian ini sudah kamu selesaikan.");
    }

    // Token check is required when starting (or resuming via start screen with token).
    if (
      row.session.requireToken &&
      !validateSessionToken(db, clock, sessionId, input.token ?? "")
    ) {
      throw new AppError(400, "TOKEN_SALAH", "Token ujian tidak valid atau sudah kedaluwarsa.");
    }

    // Record device metadata on participant & current login session.
    const loginSessionId = c.get("loginSessionId");
    if (loginSessionId) {
      db.update(loginSessions)
        .set({ deviceId: input.deviceId, ip: clientIp })
        .where(eq(loginSessions.id, loginSessionId))
        .run();
    }

    if (existing) {
      db.update(sessionParticipants)
        .set({
          lastIp: clientIp,
          deviceLabel,
          loginCount: row.participant.loginCount + 1,
          lastSeenAt: now,
          updatedAt: now,
        })
        .where(eq(sessionParticipants.id, row.participant.id))
        .run();
      return c.json({ attemptId: existing.id });
    }

    const attemptId = db.transaction(
      (tx) => {
        const again = tx
          .select()
          .from(attempts)
          .where(eq(attempts.participantId, row.participant.id))
          .get();
        if (again) {
          if (again.submittedAt !== null)
            throw new AppError(409, "SUDAH_SELESAI", "Ujian ini sudah kamu selesaikan.");
          return again.id;
        }
        const seed = randomSeed();
        const source = loadPackageSource(tx, row.exam);
        const built = buildStudentItems(source, seed);
        const rawDeadline =
          now + (row.exam.durationMinutes + row.participant.extraMinutes) * MINUTE;
        const deadlineAt = Math.max(
          now,
          Math.min(rawDeadline, row.session.endsAt + row.participant.extraMinutes * MINUTE),
        );
        const id = ulid();
        tx.insert(attempts)
          .values({
            id,
            participantId: row.participant.id,
            seed,
            itemOrderJson: JSON.stringify(built.itemOrder),
            optionOrderJson: JSON.stringify(built.optionOrder),
            startedAt: now,
            deadlineAt,
            gradingStatus: "pending",
            createdAt: now,
            updatedAt: now,
          })
          .run();
        tx.update(sessionParticipants)
          .set({
            status: "in_progress",
            lastIp: clientIp,
            deviceLabel,
            loginCount: row.participant.loginCount + 1,
            lastSeenAt: now,
            updatedAt: now,
          })
          .where(eq(sessionParticipants.id, row.participant.id))
          .run();
        return id;
      },
      { behavior: "immediate" },
    );

    return c.json({ attemptId });
  });

  r.get("/results", (c) => {
    c.header("Cache-Control", "no-store");
    return c.json({ results: studentResults(db, currentUser(c).id, clock.now()) });
  });

  return r;
}

export function attemptRoutes(
  db: Db,
  clock: Clock,
  writer: AnswerBatchWriter,
  opts: { onAttemptSubmitted?: AttemptSubmittedHook } = {},
) {
  const r = new Hono<Env>();
  r.use("*", requireRole("student"));
  const examCache = createExamPackageCache();
  const onAttemptSubmitted = opts.onAttemptSubmitted ?? (() => {});

  r.get("/:id/package", (c) => {
    const me = currentUser(c);
    const { attempt, exam } = loadOwnedAttempt(db, c.req.param("id"), me.id);
    const cached = examCache.get(db, exam);
    const itemOrder = JSON.parse(attempt.itemOrderJson) as string[];
    const optionOrder = JSON.parse(attempt.optionOrderJson) as Record<string, string[]>;

    const usedStimuli = new Set<string>();
    const items = itemOrder.flatMap((qId, idx) => {
      const q = cached.byQuestionId.get(qId);
      if (!q) return [];
      const stim = q.stimulusId ? cached.byStimulusId.get(q.stimulusId) : undefined;
      const stimulusId = stim?.bankId === q.bankId ? stim.id : null;
      if (stimulusId) usedStimuli.add(stimulusId);
      return [
        {
          questionId: qId,
          number: idx + 1,
          type: q.type,
          stemMd: q.stemMd,
          stimulusId,
          options: projectOptions(q, optionOrder[qId] ?? []),
          points: cached.pointsByQuestionId.get(qId) ?? q.defaultPoints,
        },
      ];
    });
    const usedStimuliList = cached.source.stimuli
      .filter((s) => usedStimuli.has(s.id))
      .map(({ id, title, contentMd }) => ({ id, title, contentMd }));
    const mediaList = readPackageMedia(db, items, usedStimuliList, exam.instructionsMd);

    const savedAnswers = db
      .select({
        questionId: answers.questionId,
        valueJson: answers.valueJson,
        flagged: answers.flagged,
        seq: answers.clientSeq,
      })
      .from(answers)
      .where(eq(answers.attemptId, attempt.id))
      .all()
      .map((a) => ({
        questionId: a.questionId,
        value: JSON.parse(a.valueJson) as unknown,
        flagged: a.flagged,
        seq: a.seq,
      }));

    const examMeta = {
      name: exam.name,
      instructionsMd: exam.instructionsMd ?? "",
      allowReview: exam.allowReview,
      minMinutesBeforeSubmit: exam.minMinutesBeforeSubmit,
      showScoreAfter: exam.showScoreAfter,
    };
    const packageHash = sha256(JSON.stringify({ exam: examMeta, items, stimuli: usedStimuliList }));

    const className = me.classId
      ? (db.select({ name: classes.name }).from(classes).where(eq(classes.id, me.classId)).get()
          ?.name ?? null)
      : null;

    return c.json({
      attemptId: attempt.id,
      serverNow: clock.now(),
      startedAt: attempt.startedAt,
      deadlineAt: attempt.deadlineAt,
      student: { fullName: me.fullName, username: me.username, className },
      exam: examMeta,
      items,
      stimuli: usedStimuliList,
      media: mediaList,
      answers: savedAnswers,
      packageHash,
    });
  });

  r.post("/:id/answers", async (c) => {
    const me = currentUser(c);
    const id = c.req.param("id");
    loadOwnedAttempt(db, id, me.id);
    const input = await body(c, answersBodyInput);
    const { attempt, participant, exam } = loadOwnedAttempt(db, id, me.id);
    const now = clock.now();
    const status = attemptStatus(participant.status, attempt);

    if (participant.status === "blocked") {
      throw new AppError(403, "DIBLOKIR", "Akun diblokir. Hubungi pengawas.");
    }

    // Grace period check: if already submitted AND any item's clientTs > deadlineAt + 60s -> 409.
    if (attempt.submittedAt !== null) {
      const pastGrace = input.items.some(
        (item) => item.clientTs > attempt.deadlineAt + ANSWER_GRACE_MS,
      );
      if (pastGrace || now > attempt.submittedAt + SUBMITTED_ANSWER_GRACE_MS) {
        throw new AppError(409, "SUDAH_SELESAI", "Ujian sudah selesai dan melewati masa tenggang.");
      }
    }

    const itemOrder = new Set(JSON.parse(attempt.itemOrderJson) as string[]);
    const cached = examCache.get(db, exam);
    const validWrites = [];
    const rejected: { questionId: string; reason: string }[] = [];

    for (const item of input.items) {
      if (!itemOrder.has(item.questionId)) {
        rejected.push({ questionId: item.questionId, reason: "Soal tidak ada dalam paket ujian." });
        continue;
      }
      const q = cached.byQuestionId.get(item.questionId);
      if (!q) {
        rejected.push({ questionId: item.questionId, reason: "Soal tidak ditemukan." });
        continue;
      }
      // Allow null value to represent cleared answer; otherwise validate against question type schema.
      if (item.value !== null && item.value !== undefined) {
        const parsed = valueSchemas[q.type].safeParse(item.value);
        if (!parsed.success) {
          rejected.push({
            questionId: item.questionId,
            reason: `Format jawaban tidak valid untuk tipe ${q.type}.`,
          });
          continue;
        }
      }
      validWrites.push({
        attemptId: attempt.id,
        questionId: item.questionId,
        valueJson: JSON.stringify(item.value ?? null),
        flagged: item.flagged,
        clientSeq: item.seq,
        clientTs: item.clientTs,
        serverTs: now,
      });
    }

    writer.enqueueParticipantSeen(participant.id, now);
    const ackSeq = validWrites.length > 0 ? await writer.enqueueAnswers(validWrites) : {};

    return c.json({
      ackSeq,
      ...(rejected.length > 0 ? { rejected } : {}),
      serverNow: clock.now(),
      deadlineAt: attempt.deadlineAt,
      status,
    });
  });

  r.post("/:id/heartbeat", (c) => {
    const me = currentUser(c);
    const { attempt, participant } = loadOwnedAttempt(db, c.req.param("id"), me.id);
    const now = clock.now();
    writer.enqueueParticipantSeen(participant.id, now);
    const message = latestSessionMessage(db, participant.sessionId, participant.id);
    return c.json({
      serverNow: now,
      deadlineAt: attempt.deadlineAt,
      status: attemptStatus(participant.status, attempt),
      ...(message ? { message: message.text, messageId: message.id } : {}),
    });
  });

  r.post("/:id/events", async (c) => {
    const me = currentUser(c);
    const { attempt } = loadOwnedAttempt(db, c.req.param("id"), me.id);
    const input = await body(c, eventsBodyInput);
    const now = clock.now();
    writer.enqueueEvents(
      input.events.map((ev) => ({
        attemptId: attempt.id,
        type: ev.type,
        payloadJson: ev.payload === undefined ? null : JSON.stringify(ev.payload),
        clientTs: ev.clientTs ?? null,
        serverTs: now,
      })),
    );
    return c.json({ ok: true });
  });

  r.post("/:id/submit", async (c) => {
    const me = currentUser(c);
    const input = await body(c, submitBodyInput);
    const now = clock.now();

    // Ensure any queued BatchWriter answers are committed before checking finalSeqs.
    await writer.flushAnswersNow();
    const { attempt, participant, exam } = loadOwnedAttempt(db, c.req.param("id"), me.id);
    if (participant.status === "blocked")
      throw new AppError(403, "DIBLOKIR", "Akun diblokir. Hubungi pengawas.");

    // Idempotent: if already submitted, return success.
    if (attempt.submittedAt !== null) {
      return c.json({
        attemptId: attempt.id,
        submittedAt: attempt.submittedAt,
        submitReason: attempt.submitReason,
        status: "submitted",
      });
    }

    // Enforce minMinutesBeforeSubmit for student-initiated submits only.
    if (input.reason === "student" && exam.minMinutesBeforeSubmit > 0) {
      const earliest = attempt.startedAt + exam.minMinutesBeforeSubmit * MINUTE;
      if (now < earliest) {
        throw new AppError(
          409,
          "BELUM_WAKTUNYA",
          `Ujian baru bisa dikumpulkan setelah ${exam.minMinutesBeforeSubmit} menit.`,
        );
      }
    }

    // Verify all finalSeqs are stored on the server.
    const seqEntries = Object.entries(input.finalSeqs).filter(([, seq]) => seq > 0);
    if (seqEntries.length > 0) {
      const qIds = seqEntries.map(([qId]) => qId);
      const stored = db
        .select({ questionId: answers.questionId, clientSeq: answers.clientSeq })
        .from(answers)
        .where(and(eq(answers.attemptId, attempt.id), inArray(answers.questionId, qIds)))
        .all();
      const storedMap = new Map(stored.map((s) => [s.questionId, s.clientSeq]));
      const missing = seqEntries
        .filter(([qId, expectedSeq]) => (storedMap.get(qId) ?? 0) < expectedSeq)
        .map(([qId]) => qId);
      if (missing.length > 0) {
        return c.json({ missing, serverNow: now }, 202);
      }
    }

    db.transaction(
      (tx) => {
        tx.update(attempts)
          .set({
            submittedAt: now,
            submitReason: input.reason,
            gradingStatus: "pending",
            updatedAt: now,
          })
          .where(and(eq(attempts.id, attempt.id), isNull(attempts.submittedAt)))
          .run();
        tx.update(sessionParticipants)
          .set({ status: "submitted", lastSeenAt: now, updatedAt: now })
          .where(eq(sessionParticipants.id, participant.id))
          .run();
        gradeSubmittedAttempt(tx, attempt.id, now);
      },
      { behavior: "immediate" },
    );

    onAttemptSubmitted(attempt.id);

    return c.json({
      attemptId: attempt.id,
      submittedAt: now,
      submitReason: input.reason,
      status: "submitted",
    });
  });

  return r;
}
