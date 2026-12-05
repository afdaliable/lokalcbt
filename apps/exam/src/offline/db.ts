import Dexie, { type Table } from "dexie";
import type { ExamPackage } from "../types";
import { type AnswerRecord, type OutboxItem, mergeAnswers } from "./outbox";
import type { ClockSample } from "./timer";

export type StoredPackage = {
  attemptId: string;
  pkg: ExamPackage;
  packageHash: string;
  deadlineAt: number;
  downloadedAt: number;
};

export type StoredAnswer = {
  attemptId: string;
  questionId: string;
  value: unknown;
  flagged: boolean;
  seq: number;
  clientTs: number;
};

export type PendingSubmit = {
  attemptId: string;
  reason: "student" | "timeout";
  finalSeqs: Record<string, number>;
  createdAt: number;
};

export type MetaEntry = {
  key: string;
  value: unknown;
};

class LokalCBTExamDB extends Dexie {
  packages!: Table<StoredPackage, string>;
  answers!: Table<StoredAnswer, [string, string]>;
  outbox!: Table<OutboxItem, number>;
  pendingSubmits!: Table<PendingSubmit, string>;
  meta!: Table<MetaEntry, string>;

  constructor() {
    super("lokalcbt_exam_v1");
    this.version(1).stores({
      packages: "attemptId, downloadedAt",
      answers: "[attemptId+questionId], attemptId",
      outbox: "++id, attemptId, [attemptId+questionId], seq",
      pendingSubmits: "attemptId",
      meta: "key",
    });
  }
}

export const examDb = new LokalCBTExamDB();

const DEVICE_STORAGE_KEY = "lcbt_device_id";
const ACTIVE_ATTEMPT_KEY = "activeAttemptId";

function randomDeviceId(): string {
  const bytes = new Uint8Array(12);
  crypto.getRandomValues(bytes);
  return `dev-${Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("")}`;
}

export async function getOrCreateDeviceId(): Promise<string> {
  try {
    const ls = localStorage.getItem(DEVICE_STORAGE_KEY);
    if (ls) return ls;
  } catch {
    /* ignore */
  }
  const stored = await examDb.meta.get("deviceId");
  if (stored && typeof stored.value === "string") {
    try {
      localStorage.setItem(DEVICE_STORAGE_KEY, stored.value);
    } catch {
      /* ignore */
    }
    return stored.value;
  }
  const fresh = randomDeviceId();
  try {
    localStorage.setItem(DEVICE_STORAGE_KEY, fresh);
  } catch {
    /* ignore */
  }
  await examDb.meta.put({ key: "deviceId", value: fresh });
  return fresh;
}

/**
 * Atomically increment localSeq, save to local `answers`, and enqueue into `outbox`
 * inside a single Dexie readwrite transaction.
 */
export async function saveAnswerLocal(
  attemptId: string,
  questionId: string,
  value: unknown,
  flagged: boolean,
): Promise<{ seq: number; clientTs: number }> {
  const seqKey = `localSeq:${attemptId}`;
  const clientTs = Date.now();
  return examDb.transaction("rw", [examDb.meta, examDb.answers, examDb.outbox], async () => {
    const seqRow = await examDb.meta.get(seqKey);
    const nextSeq = (typeof seqRow?.value === "number" ? seqRow.value : 0) + 1;
    await examDb.meta.put({ key: seqKey, value: nextSeq });
    await examDb.answers.put({
      attemptId,
      questionId,
      value,
      flagged,
      seq: nextSeq,
      clientTs,
    });
    await examDb.outbox.add({
      attemptId,
      questionId,
      value,
      flagged,
      seq: nextSeq,
      clientTs,
    });
    return { seq: nextSeq, clientTs };
  });
}

export async function savePackageAndMerge(pkg: ExamPackage): Promise<Record<string, AnswerRecord>> {
  const seqKey = `localSeq:${pkg.attemptId}`;
  return examDb.transaction("rw", [examDb.packages, examDb.answers, examDb.meta], async () => {
    await examDb.packages.put({
      attemptId: pkg.attemptId,
      pkg,
      packageHash: pkg.packageHash,
      deadlineAt: pkg.deadlineAt,
      downloadedAt: Date.now(),
    });
    await examDb.meta.put({ key: ACTIVE_ATTEMPT_KEY, value: pkg.attemptId });

    const localRows = await examDb.answers.where("attemptId").equals(pkg.attemptId).toArray();
    const merged = mergeAnswers(pkg.answers, localRows);

    let maxSeq = 0;
    const seqRow = await examDb.meta.get(seqKey);
    if (typeof seqRow?.value === "number") maxSeq = seqRow.value;

    const now = Date.now();
    for (const ans of Object.values(merged)) {
      if (ans.seq > maxSeq) maxSeq = ans.seq;
      await examDb.answers.put({
        attemptId: pkg.attemptId,
        questionId: ans.questionId,
        value: ans.value,
        flagged: ans.flagged,
        seq: ans.seq,
        clientTs: now,
      });
    }
    await examDb.meta.put({ key: seqKey, value: maxSeq });
    return merged;
  });
}

export async function loadLocalAttempt(attemptId: string): Promise<{
  stored: StoredPackage;
  answers: Record<string, AnswerRecord>;
  clockSamples: ClockSample[];
  pendingSubmit: PendingSubmit | null;
} | null> {
  const stored = await examDb.packages.get(attemptId);
  if (!stored) return null;
  const rows = await examDb.answers.where("attemptId").equals(attemptId).toArray();
  const ansMap: Record<string, AnswerRecord> = Object.create(null);
  for (const r of rows) {
    ansMap[r.questionId] = {
      questionId: r.questionId,
      value: r.value,
      flagged: r.flagged,
      seq: r.seq,
    };
  }
  const clockRow = await examDb.meta.get(`clockSamples:${attemptId}`);
  const clockSamples = Array.isArray(clockRow?.value) ? (clockRow.value as ClockSample[]) : [];
  const pendingSubmit = (await examDb.pendingSubmits.get(attemptId)) ?? null;
  return { stored, answers: ansMap, clockSamples, pendingSubmit };
}

export async function getActiveAttemptId(): Promise<string | null> {
  const row = await examDb.meta.get(ACTIVE_ATTEMPT_KEY);
  return typeof row?.value === "string" ? row.value : null;
}

export async function saveClockSamples(attemptId: string, samples: ClockSample[]): Promise<void> {
  await examDb.meta.put({ key: `clockSamples:${attemptId}`, value: samples });
}

export async function updateStoredDeadline(attemptId: string, deadlineAt: number): Promise<void> {
  await examDb.packages.update(attemptId, { deadlineAt });
}

export async function queuePendingSubmit(
  attemptId: string,
  reason: "student" | "timeout",
): Promise<PendingSubmit> {
  const rows = await examDb.answers.where("attemptId").equals(attemptId).toArray();
  const finalSeqs: Record<string, number> = Object.create(null);
  for (const r of rows) {
    if (r.seq > 0) finalSeqs[r.questionId] = r.seq;
  }
  const pending: PendingSubmit = {
    attemptId,
    reason,
    finalSeqs,
    createdAt: Date.now(),
  };
  await examDb.pendingSubmits.put(pending);
  return pending;
}

export async function requeueMissingAnswers(
  attemptId: string,
  questionIds: string[],
): Promise<void> {
  const now = Date.now();
  await examDb.transaction("rw", [examDb.answers, examDb.outbox], async () => {
    for (const qId of questionIds) {
      const row = await examDb.answers.get([attemptId, qId]);
      if (!row) continue;
      await examDb.outbox.add({
        attemptId,
        questionId: row.questionId,
        value: row.value,
        flagged: row.flagged,
        seq: row.seq,
        clientTs: row.clientTs || now,
      });
    }
  });
}

/** Delete package, answers, outbox, and meta for an attempt once server confirms submit. */
export async function clearAttemptData(attemptId: string): Promise<void> {
  await examDb.transaction(
    "rw",
    [examDb.packages, examDb.answers, examDb.outbox, examDb.pendingSubmits, examDb.meta],
    async () => {
      await examDb.packages.delete(attemptId);
      await examDb.answers.where("attemptId").equals(attemptId).delete();
      await examDb.outbox.where("attemptId").equals(attemptId).delete();
      await examDb.pendingSubmits.delete(attemptId);
      await examDb.meta.delete(`localSeq:${attemptId}`);
      await examDb.meta.delete(`clockSamples:${attemptId}`);
      const active = await examDb.meta.get(ACTIVE_ATTEMPT_KEY);
      if (active?.value === attemptId) await examDb.meta.delete(ACTIVE_ATTEMPT_KEY);
    },
  );
}
