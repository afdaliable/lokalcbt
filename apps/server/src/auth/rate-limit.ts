/** In-memory sliding-window limiter: `max` hits per `windowMs` per key. */
export class RateLimiter {
  private hits = new Map<string, number[]>();
  constructor(
    private max = 10,
    private windowMs = 5 * 60_000,
  ) {}

  /** Returns seconds to wait if blocked, else 0. Records a hit when allowed. */
  hit(key: string, now = Date.now()): number {
    const recent = (this.hits.get(key) ?? []).filter((t) => now - t < this.windowMs);
    if (recent.length >= this.max) {
      this.hits.set(key, recent);
      return Math.ceil(((recent[0] ?? now) + this.windowMs - now) / 1000);
    }
    recent.push(now);
    this.hits.set(key, recent);
    return 0;
  }

  reset(key: string) {
    this.hits.delete(key);
  }
}
