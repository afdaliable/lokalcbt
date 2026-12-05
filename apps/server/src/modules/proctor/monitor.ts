import type { Clock } from "@lokalcbt/shared";
import type { Db } from "../../db/client";
import { SseHub } from "../../lib/sse-hub";
import {
  type MonitorSnapshot,
  changedParticipants,
  monitorSnapshot,
  monitoredSession,
} from "./snapshot";

type Monitor = {
  snapshot: MonitorSnapshot;
  subscribers: number;
  timer: ReturnType<typeof setInterval>;
  dirtyParticipants: Set<string>;
  dirtySession: boolean;
};

export class SessionMonitor {
  private readonly monitors = new Map<string, Monitor>();

  constructor(
    private readonly db: Db,
    private readonly clock: Clock,
    private readonly hub = new SseHub(),
  ) {}

  activeConnections() {
    return [...this.monitors.values()].reduce((total, monitor) => total + monitor.subscribers, 0);
  }

  subscribe(
    row: NonNullable<ReturnType<typeof monitoredSession>>,
    signal: AbortSignal,
    proctor: boolean,
  ) {
    const id = row.session.id;
    let monitor = this.monitors.get(id);
    if (!monitor) {
      monitor = {
        snapshot: monitorSnapshot(this.db, row, this.clock.now()),
        subscribers: 0,
        timer: setInterval(() => this.refresh(id), 1000),
        dirtyParticipants: new Set(),
        dirtySession: false,
      };
      this.monitors.set(id, monitor);
    }
    const active = monitor;
    active.subscribers += 1;
    return this.hub.subscribe(
      id,
      signal,
      active.snapshot,
      () => {
        active.subscribers -= 1;
        if (active.subscribers === 0) {
          clearInterval(active.timer);
          this.monitors.delete(id);
        }
      },
      proctor,
    );
  }

  invalidate(id: string, participantId?: string) {
    const monitor = this.monitors.get(id);
    if (!monitor) return;
    if (participantId) monitor.dirtyParticipants.add(participantId);
    else monitor.dirtySession = true;
  }

  private refresh(id: string) {
    const monitor = this.monitors.get(id);
    if (!monitor) return;
    const row = monitoredSession(this.db, id);
    if (!row) {
      this.hub.publish(id, { type: "session", data: { status: "closed" }, close: true });
      return;
    }
    const next = monitorSnapshot(this.db, row, this.clock.now());
    const before = monitor.snapshot;
    monitor.snapshot = next;
    const stable = ({
      serverNow: _now,
      rotationRemainingMs: _remaining,
      ...session
    }: MonitorSnapshot["session"]) => JSON.stringify(session);
    if (monitor.dirtySession || stable(before.session) !== stable(next.session))
      this.hub.publish(id, { type: "session", data: next.session });
    monitor.dirtySession = false;
    const dirty = monitor.dirtyParticipants;
    monitor.dirtyParticipants = new Set();
    const nextIds = new Set(next.participants.map((item) => item.id));
    if (before.participants.some((item) => !nextIds.has(item.id))) {
      this.hub.publish(id, { type: "snapshot", data: next });
      return;
    }
    for (const item of changedParticipants(before, next, dirty))
      this.hub.publish(id, { type: "participant", data: item });
  }
}
