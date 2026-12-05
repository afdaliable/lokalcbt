type Event = { type: string; data: unknown; close?: boolean };
type Send = (chunk: Uint8Array, event?: Event) => void;
const encoder = new TextEncoder();

export class SseHub {
  private readonly rooms = new Map<string, Set<Send>>();

  subscribe(
    sessionId: string,
    signal: AbortSignal,
    snapshot: unknown,
    onDisconnect: () => void,
    untilClosed = false,
  ): ReadableStream<Uint8Array> {
    let cleanup = () => false;
    return new ReadableStream({
      start: (controller) => {
        if (signal.aborted) {
          controller.close();
          onDisconnect();
          return;
        }
        const room = this.rooms.get(sessionId) ?? new Set<Send>();
        this.rooms.set(sessionId, room);
        const send: Send = (chunk, event) => {
          if ((controller.desiredSize ?? 0) < -1000) {
            disconnect();
            return;
          }
          controller.enqueue(chunk);
          if (
            event?.close ||
            (untilClosed &&
              event?.type === "session" &&
              (event.data as { status: string }).status === "closed")
          )
            disconnect();
        };
        const ping = setInterval(() => send(encoder.encode(": ping\n\n")), 15_000);
        let cleaned = false;
        cleanup = () => {
          if (cleaned) return false;
          cleaned = true;
          clearInterval(ping);
          signal.removeEventListener("abort", disconnect);
          room.delete(send);
          if (room.size === 0) this.rooms.delete(sessionId);
          onDisconnect();
          return true;
        };
        const disconnect = () => {
          if (cleanup()) controller.close();
        };
        signal.addEventListener("abort", disconnect, { once: true });
        room.add(send);
        send(encoder.encode("retry: 1000\n\n"));
        send(encode({ type: "snapshot", data: snapshot }));
      },
      cancel: () => {
        cleanup();
      },
    });
  }

  publish(sessionId: string, event: Event): void {
    const room = this.rooms.get(sessionId);
    if (!room) return;
    const chunk = encode(event);
    for (const send of room) send(chunk, event);
  }
}

function encode({ type, data }: Event) {
  return encoder.encode(`event: ${type}\ndata: ${JSON.stringify(data)}\n\n`);
}
