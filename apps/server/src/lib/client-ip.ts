import type { Context } from "hono";

type SocketEnv = {
  requestIP?: (req: Request) => { address: string } | null;
};

/**
 * Resolve the client IP from the underlying socket (Bun Server.requestIP).
 * X-Forwarded-For is ignored unless trustProxy is explicitly enabled.
 */
export function resolveClientIp(c: Context, trustProxy = false): string | null {
  if (trustProxy) {
    const forwarded = c.req.header("x-forwarded-for");
    if (forwarded) {
      const first = forwarded.split(",")[0]?.trim();
      if (first) return first;
    }
  }
  const socketIp = c.get("socketIp");
  if (socketIp !== undefined) return socketIp;
  return requestIp(c);
}

export function requestIp(c: Context): string | null {
  const env = c.env as SocketEnv | undefined;
  const info = env?.requestIP?.(c.req.raw);
  return info?.address ?? null;
}
