import { ApiError, apiFetch, apiFetchWithStatus } from "../api";
import type { AttemptRuntimeStatus, ConnectionStatus } from "../types";
import {
  clearAttemptData,
  examDb,
  queuePendingSubmit,
  requeueMissingAnswers,
  saveClockSamples,
  updateStoredDeadline,
} from "./db";
import { type OutboxItem, coalesceOutbox, computeBackoffMs, filterAckedOutbox } from "./outbox";
import { type TimerState, recordClockSample } from "./timer";

export type SyncCallbacks = {
  onStatusChange: (status: ConnectionStatus, pendingCount: number) => void;
  onDeadlineChange: (deadlineAt: number) => void;
  onTimerStateChange: (state: TimerState) => void;
  onRuntimeStatus: (status: AttemptRuntimeStatus) => void;
  onMessage?: (message: string) => void;
  onSubmitConfirmed: () => void;
};

type AnswersResponse = {
  ackSeq: Record<string, number>;
  serverNow: number;
  deadlineAt: number;
  status: AttemptRuntimeStatus;
};

type HeartbeatResponse = {
  serverNow: number;
  deadlineAt: number;
  status: AttemptRuntimeStatus;
  message?: string;
  messageId?: number;
};

type SubmitResponse = {
  attemptId?: string;
  submittedAt?: number;
  status?: string;
  missing?: string[];
  serverNow?: number;
};

const OUTBOX_BATCH_MS = 1500;
const HEARTBEAT_MS = 15_000;
const KEEPALIVE_MAX_BYTES = 56_000;

export class SyncEngine {
  private timerState: TimerState;
  private outboxTimer: ReturnType<typeof setTimeout> | null = null;
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private retryAttempt = 0;
  private flushing = false;
  private stopped = false;
  private lastOnline = typeof navigator !== "undefined" ? navigator.onLine : true;
  private lastMessageId = 0;
  private pendingEvents: { type: string; payload?: unknown; clientTs: number }[] = [];
  private eventTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private readonly attemptId: string,
    private readonly deviceId: string,
    initialTimerState: TimerState,
    private readonly cb: SyncCallbacks,
  ) {
    this.timerState = initialTimerState;
  }

  start(): void {
    this.stopped = false;
    window.addEventListener("online", this.handleOnline);
    window.addEventListener("offline", this.handleOffline);
    document.addEventListener("visibilitychange", this.handleVisibility);

    this.heartbeatTimer = setInterval(() => {
      void this.sendHeartbeat();
    }, HEARTBEAT_MS);

    void this.refreshStatus();
    if (navigator.onLine) {
      void this.flushNow();
      void this.sendHeartbeat();
    }
  }

  stop(): void {
    this.stopped = true;
    if (this.outboxTimer) clearTimeout(this.outboxTimer);
    if (this.heartbeatTimer) clearInterval(this.heartbeatTimer);
    if (this.eventTimer) clearTimeout(this.eventTimer);
    window.removeEventListener("online", this.handleOnline);
    window.removeEventListener("offline", this.handleOffline);
    document.removeEventListener("visibilitychange", this.handleVisibility);
  }

  notifyAnswerQueued(): void {
    void this.refreshStatus();
    if (!this.outboxTimer && !this.stopped) {
      this.outboxTimer = setTimeout(() => {
        this.outboxTimer = null;
        void this.flushNow();
      }, OUTBOX_BATCH_MS);
    }
  }

  enqueueEvent(type: string, payload?: unknown): void {
    this.pendingEvents.push({ type, payload, clientTs: Date.now() });
    if (!this.eventTimer && !this.stopped) {
      this.eventTimer = setTimeout(() => {
        this.eventTimer = null;
        void this.flushEvents();
      }, 2500);
    }
  }

  reportAndroidExit(): void {
    this.enqueueEvent("android_exit");
    void this.flushEvents(true);
  }

  async submitAttempt(reason: "student" | "timeout"): Promise<"confirmed" | "queued"> {
    await queuePendingSubmit(this.attemptId, reason);
    await this.refreshStatus();
    if (!navigator.onLine) {
      return "queued";
    }
    const ok = await this.flushNow();
    return ok ? "confirmed" : "queued";
  }

  private handleOnline = () => {
    this.lastOnline = true;
    this.retryAttempt = 0;
    this.enqueueEvent("online");
    void this.flushNow();
    void this.sendHeartbeat();
  };

  private handleOffline = () => {
    this.lastOnline = false;
    this.enqueueEvent("offline");
    void this.refreshStatus();
  };

  private handleVisibility = () => {
    this.enqueueEvent("visibilitychange", { state: document.visibilityState });
    if (document.visibilityState === "hidden") {
      void this.flushKeepalive();
    }
  };

  private async refreshStatus(): Promise<number> {
    const outboxCount = await examDb.outbox.where("attemptId").equals(this.attemptId).count();
    const pendingSub = await examDb.pendingSubmits.get(this.attemptId);
    const total = outboxCount + (pendingSub ? 1 : 0);
    const status: ConnectionStatus =
      !navigator.onLine || !this.lastOnline ? "offline" : total > 0 ? "pending" : "synced";
    this.cb.onStatusChange(status, total);
    return total;
  }

  private recordServerClock(serverNow: number): void {
    this.timerState = recordClockSample(this.timerState, serverNow, Date.now(), performance.now());
    this.cb.onTimerStateChange(this.timerState);
    void saveClockSamples(this.attemptId, this.timerState.samples);
  }

  private async flushKeepalive(): Promise<void> {
    if (!navigator.onLine) return;
    const rows = await examDb.outbox.where("attemptId").equals(this.attemptId).toArray();
    if (rows.length === 0) return;
    const coalesced = coalesceOutbox(rows);
    // Keep body strictly under 64KB keepalive limit.
    const chunk: typeof coalesced = [];
    let size = 128;
    for (const item of coalesced) {
      const est = JSON.stringify(item).length + 16;
      if (chunk.length > 0 && size + est > KEEPALIVE_MAX_BYTES) break;
      chunk.push(item);
      size += est;
    }
    try {
      const res = await apiFetch<AnswersResponse>(`/api/attempts/${this.attemptId}/answers`, {
        method: "POST",
        keepalive: true,
        json: {
          deviceId: this.deviceId,
          items: chunk.map(({ questionId, value, flagged, seq, clientTs }) => ({
            questionId,
            value,
            flagged,
            seq,
            clientTs,
          })),
        },
      });
      await this.applyAck(rows, res);
    } catch {
      /* keepalive best-effort; items stay in outbox */
    }
  }

  private async applyAck(rows: OutboxItem[], res: AnswersResponse): Promise<void> {
    const acked = filterAckedOutbox(rows, res.ackSeq);
    const ids = acked.map((r) => r.id).filter((id): id is number => typeof id === "number");
    if (ids.length > 0) {
      await examDb.outbox.bulkDelete(ids);
    }
    this.recordServerClock(res.serverNow);
    await updateStoredDeadline(this.attemptId, res.deadlineAt);
    this.cb.onDeadlineChange(res.deadlineAt);
    this.cb.onRuntimeStatus(res.status);
  }

  async flushNow(): Promise<boolean> {
    if (this.stopped || this.flushing) return false;
    if (!navigator.onLine) {
      this.lastOnline = false;
      await this.refreshStatus();
      return false;
    }
    this.flushing = true;
    try {
      // 1. Drain outbox items first
      const rows = await examDb.outbox.where("attemptId").equals(this.attemptId).toArray();
      if (rows.length > 0) {
        const coalesced = coalesceOutbox(rows);
        const res = await apiFetch<AnswersResponse>(`/api/attempts/${this.attemptId}/answers`, {
          method: "POST",
          json: {
            deviceId: this.deviceId,
            items: coalesced.map(({ questionId, value, flagged, seq, clientTs }) => ({
              questionId,
              value,
              flagged,
              seq,
              clientTs,
            })),
          },
        });
        this.lastOnline = true;
        this.retryAttempt = 0;
        await this.applyAck(rows, res);
      }

      // 2. If there is a pending submit, send it now that outbox is drained
      const pendingSub = await examDb.pendingSubmits.get(this.attemptId);
      if (pendingSub) {
        const remainingOutbox = await examDb.outbox
          .where("attemptId")
          .equals(this.attemptId)
          .count();
        if (remainingOutbox > 0) {
          this.scheduleRetry();
          await this.refreshStatus();
          return false;
        }
        const { status, data } = await apiFetchWithStatus<SubmitResponse>(
          `/api/attempts/${this.attemptId}/submit`,
          {
            method: "POST",
            json: {
              reason: pendingSub.reason,
              finalSeqs: pendingSub.finalSeqs,
            },
          },
        );
        this.lastOnline = true;
        if (status === 202 && Array.isArray(data.missing) && data.missing.length > 0) {
          await requeueMissingAnswers(this.attemptId, data.missing);
          this.scheduleRetry();
          await this.refreshStatus();
          return false;
        }
        // Confirmed submitted! Clear local exam package & answers per spec §8.1.
        await clearAttemptData(this.attemptId);
        this.retryAttempt = 0;
        this.cb.onStatusChange("synced", 0);
        this.cb.onSubmitConfirmed();
        return true;
      }

      await this.refreshStatus();
      // If new items arrived while flushing, schedule another flush
      const more = await examDb.outbox.where("attemptId").equals(this.attemptId).count();
      if (more > 0) this.notifyAnswerQueued();
      return true;
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.code === "DIBLOKIR") {
          this.cb.onRuntimeStatus("blocked");
        } else if (err.code === "BELUM_WAKTUNYA") {
          await examDb.pendingSubmits.delete(this.attemptId);
        }
      } else {
        this.lastOnline = false;
      }
      await this.refreshStatus();
      this.scheduleRetry();
      return false;
    } finally {
      this.flushing = false;
    }
  }

  private scheduleRetry(): void {
    if (this.stopped || this.outboxTimer) return;
    const delay = computeBackoffMs(this.retryAttempt);
    this.retryAttempt += 1;
    this.outboxTimer = setTimeout(() => {
      this.outboxTimer = null;
      void this.flushNow();
    }, delay);
  }

  async sendHeartbeat(): Promise<void> {
    if (this.stopped || !navigator.onLine) return;
    try {
      const res = await apiFetch<HeartbeatResponse>(`/api/attempts/${this.attemptId}/heartbeat`, {
        method: "POST",
        json: {},
      });
      this.lastOnline = true;
      this.recordServerClock(res.serverNow);
      await updateStoredDeadline(this.attemptId, res.deadlineAt);
      this.cb.onDeadlineChange(res.deadlineAt);
      this.cb.onRuntimeStatus(res.status);
      if (res.message && res.messageId && res.messageId > this.lastMessageId) {
        this.lastMessageId = res.messageId;
        this.cb.onMessage?.(res.message);
      }
      if (res.status === "force_submitted") {
        if ((await this.flushNow()) && !this.stopped) {
          const pending = await examDb.outbox.where("attemptId").equals(this.attemptId).count();
          if (pending === 0) {
            await clearAttemptData(this.attemptId);
            this.cb.onSubmitConfirmed();
          }
        }
      } else if (res.status === "submitted") {
        const pending = await examDb.outbox.where("attemptId").equals(this.attemptId).count();
        if (pending > 0) await this.flushNow();
      }
      await this.refreshStatus();
    } catch {
      this.lastOnline = false;
      await this.refreshStatus();
    }
  }

  private async flushEvents(keepalive = false): Promise<void> {
    if (this.stopped || !navigator.onLine || this.pendingEvents.length === 0) return;
    const batch = this.pendingEvents.splice(0, 100);
    try {
      await apiFetch(`/api/attempts/${this.attemptId}/events`, {
        method: "POST",
        keepalive,
        json: { events: batch },
      });
    } catch {
      // Non-critical: put back a small cap
      if (this.pendingEvents.length < 100) this.pendingEvents.unshift(...batch.slice(0, 20));
    }
  }
}
