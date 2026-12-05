import type { Database } from "bun:sqlite";
import { ulid } from "ulid";
import type { Db } from "../db/client";
import { regradeChangedSubmissions } from "../modules/grading/scoring";

export type AnswerWriteItem = {
  attemptId: string;
  questionId: string;
  valueJson: string;
  flagged: boolean;
  clientSeq: number;
  clientTs: number | null;
  serverTs: number;
};

export type EventWriteItem = {
  attemptId: string;
  type: string;
  payloadJson: string | null;
  clientTs: number | null;
  serverTs: number;
};

export interface AnswerBatchWriter {
  enqueueAnswers(items: AnswerWriteItem[]): Promise<Record<string, number>>;
  enqueueParticipantSeen(participantId: string, seenAt: number): void;
  enqueueEvents(items: EventWriteItem[]): void;
  flushAnswersNow(): Promise<void>;
  flushNonCriticalNow(): Promise<void>;
  close(): Promise<void>;
}

type PendingAnswerEntry = {
  items: AnswerWriteItem[];
  resolve: (ackSeq: Record<string, number>) => void;
  reject: (err: unknown) => void;
};

export type BatchWriterOptions = {
  answerFlushMs?: number;
  answerMaxItems?: number;
  nonCriticalFlushMs?: number;
  setTimer?: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>;
  clearTimer?: (id: ReturnType<typeof setTimeout>) => void;
};

/**
 * Batches answer writes into single SQLite transactions (250ms or 500 items, whichever comes first).
 * Acks resolve ONLY after the transaction commits. Non-critical writes (last_seen_at, events)
 * flush every 2s.
 */
export class BatchWriter implements AnswerBatchWriter {
  private readonly sqlite: Database;
  private readonly answerFlushMs: number;
  private readonly answerMaxItems: number;
  private readonly nonCriticalFlushMs: number;
  private readonly setTimer: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>;
  private readonly clearTimer: (id: ReturnType<typeof setTimeout>) => void;

  private answerQueue: PendingAnswerEntry[] = [];
  private queuedItemCount = 0;
  private answerTimer: ReturnType<typeof setTimeout> | null = null;

  private seenQueue = new Map<string, number>();
  private eventQueue: EventWriteItem[] = [];
  private nonCriticalTimer: ReturnType<typeof setTimeout> | null = null;

  private readonly upsertAnswerStmt;
  private readonly selectSeqStmt;
  private readonly updateSeenStmt;
  private readonly insertEventStmt;

  constructor(
    private readonly db: Db,
    opts: BatchWriterOptions = {},
  ) {
    this.sqlite = db.sqlite;
    this.answerFlushMs = opts.answerFlushMs ?? 250;
    this.answerMaxItems = opts.answerMaxItems ?? 500;
    this.nonCriticalFlushMs = opts.nonCriticalFlushMs ?? 2000;
    this.setTimer = opts.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
    this.clearTimer = opts.clearTimer ?? ((id) => clearTimeout(id));

    this.upsertAnswerStmt = this.sqlite.query(`
      INSERT INTO answers (attempt_id, question_id, value_json, flagged, client_seq, client_ts, server_ts)
      VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
      ON CONFLICT(attempt_id, question_id) DO UPDATE SET
        value_json = excluded.value_json,
        flagged = excluded.flagged,
        client_seq = excluded.client_seq,
        client_ts = excluded.client_ts,
        server_ts = excluded.server_ts,
        manual_points = CASE WHEN value_json = excluded.value_json THEN manual_points END,
        grader_id = CASE WHEN value_json = excluded.value_json THEN grader_id END,
        grader_note = CASE WHEN value_json = excluded.value_json THEN grader_note END
      WHERE excluded.client_seq > answers.client_seq
    `);
    this.selectSeqStmt = this.sqlite.query<{ client_seq: number }, [string, string]>(
      "SELECT client_seq FROM answers WHERE attempt_id = ?1 AND question_id = ?2",
    );
    this.updateSeenStmt = this.sqlite.query(
      "UPDATE session_participants SET last_seen_at = MAX(COALESCE(last_seen_at, 0), ?1), updated_at = ?1 WHERE id = ?2",
    );
    this.insertEventStmt = this.sqlite.query(
      "INSERT INTO attempt_events (id, attempt_id, type, payload_json, client_ts, server_ts) VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
    );
  }

  enqueueAnswers(items: AnswerWriteItem[]): Promise<Record<string, number>> {
    if (items.length === 0) return Promise.resolve({});
    return new Promise<Record<string, number>>((resolve, reject) => {
      this.answerQueue.push({ items, resolve, reject });
      this.queuedItemCount += items.length;
      if (this.queuedItemCount >= this.answerMaxItems) {
        void this.flushAnswersNow();
      } else if (!this.answerTimer) {
        this.answerTimer = this.setTimer(() => {
          this.answerTimer = null;
          void this.flushAnswersNow();
        }, this.answerFlushMs);
      }
    });
  }

  enqueueParticipantSeen(participantId: string, seenAt: number): void {
    const prev = this.seenQueue.get(participantId) ?? 0;
    if (seenAt >= prev) this.seenQueue.set(participantId, seenAt);
    this.scheduleNonCritical();
  }

  enqueueEvents(items: EventWriteItem[]): void {
    if (items.length === 0) return;
    for (const item of items) this.eventQueue.push(item);
    this.scheduleNonCritical();
  }

  private scheduleNonCritical(): void {
    if (this.nonCriticalTimer) return;
    this.nonCriticalTimer = this.setTimer(() => {
      this.nonCriticalTimer = null;
      void this.flushNonCriticalNow();
    }, this.nonCriticalFlushMs);
  }

  async flushAnswersNow(): Promise<void> {
    if (this.answerTimer) {
      this.clearTimer(this.answerTimer);
      this.answerTimer = null;
    }
    if (this.answerQueue.length === 0) return;
    const batch = this.answerQueue;
    this.answerQueue = [];
    this.queuedItemCount = 0;

    const results: Record<string, number>[] = [];
    try {
      this.sqlite.transaction(() => {
        const changed = new Map<string, number>();
        for (const entry of batch) {
          for (const item of entry.items) {
            const write = this.upsertAnswerStmt.run(
              item.attemptId,
              item.questionId,
              item.valueJson,
              item.flagged ? 1 : 0,
              item.clientSeq,
              item.clientTs,
              item.serverTs,
            );
            if (write.changes)
              changed.set(
                item.attemptId,
                Math.max(item.serverTs, changed.get(item.attemptId) ?? 0),
              );
          }
        }
        regradeChangedSubmissions(this.db, changed);
        // Read committed seqs inside the same transaction so ack reflects disk state.
        for (const entry of batch) {
          const ack: Record<string, number> = Object.create(null);
          for (const item of entry.items) {
            const row = this.selectSeqStmt.get(item.attemptId, item.questionId);
            if (row) ack[item.questionId] = row.client_seq;
          }
          results.push(ack);
        }
      })();
    } catch (err) {
      for (const entry of batch) entry.reject(err);
      return;
    }
    for (let i = 0; i < batch.length; i++) {
      batch[i]?.resolve(results[i] ?? {});
    }
  }

  async flushNonCriticalNow(): Promise<void> {
    if (this.nonCriticalTimer) {
      this.clearTimer(this.nonCriticalTimer);
      this.nonCriticalTimer = null;
    }
    if (this.seenQueue.size === 0 && this.eventQueue.length === 0) return;
    const seen = this.seenQueue;
    const events = this.eventQueue;
    this.seenQueue = new Map();
    this.eventQueue = [];
    try {
      this.sqlite.transaction(() => {
        for (const [participantId, seenAt] of seen) {
          this.updateSeenStmt.run(seenAt, participantId);
        }
        for (const ev of events) {
          this.insertEventStmt.run(
            ulid(),
            ev.attemptId,
            ev.type,
            ev.payloadJson,
            ev.clientTs,
            ev.serverTs,
          );
        }
      })();
    } catch (err) {
      console.error("Gagal menulis batch non-kritis:", err);
    }
  }

  async close(): Promise<void> {
    await this.flushAnswersNow();
    await this.flushNonCriticalNow();
  }
}
