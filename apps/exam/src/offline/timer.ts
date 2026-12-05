export type ClockSample = {
  offset: number;
  serverNow: number;
  clientNow: number;
  perfNow: number | null;
};

export type TimerState = {
  samples: ClockSample[];
};

const MAX_SAMPLES = 5;
export const CLOCK_JUMP_THRESHOLD_MS = 30_000;

/**
 * Strip navigation-relative `performance.now()` anchors when restoring persisted
 * samples across a document reload so they never trigger false clock-jump fallbacks.
 */
export function rehydrateClockSamples(samples: readonly ClockSample[]): ClockSample[] {
  return samples.slice(-MAX_SAMPLES).map((s) => ({ ...s, perfNow: null }));
}

export function recordClockSample(
  state: TimerState,
  serverNow: number,
  clientNow: number,
  perfNow: number,
): TimerState {
  const sample: ClockSample = {
    offset: serverNow - clientNow,
    serverNow,
    clientNow,
    perfNow,
  };
  const next = [...state.samples, sample].slice(-MAX_SAMPLES);
  return { samples: next };
}

export function medianClockOffset(samples: readonly ClockSample[]): number {
  if (samples.length === 0) return 0;
  const sorted = samples.map((s) => s.offset).sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[mid] ?? 0;
  return Math.round(((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2);
}

/**
 * Estimate current server timestamp using median offset of last 5 samples.
 * If the device system clock jumps by >30s relative to monotonic performance.now()
 * since the last sample, fall back to performance.now()-based progression.
 */
export function estimateServerNow(state: TimerState, clientNow: number, perfNow: number): number {
  const last = state.samples[state.samples.length - 1];
  if (!last) return clientNow;
  if (last.perfNow !== null && perfNow >= last.perfNow) {
    const deltaClient = clientNow - last.clientNow;
    const deltaPerf = perfNow - last.perfNow;
    if (Math.abs(deltaClient - deltaPerf) > CLOCK_JUMP_THRESHOLD_MS) {
      return Math.round(last.serverNow + deltaPerf);
    }
  }
  return clientNow + medianClockOffset(state.samples);
}

export function computeRemainingMs(
  state: TimerState,
  deadlineAt: number,
  clientNow: number,
  perfNow: number,
): number {
  const serverNow = estimateServerNow(state, clientNow, perfNow);
  return Math.max(0, deadlineAt - serverNow);
}

export function formatRemaining(ms: number): string {
  const totalSeconds = Math.max(0, Math.ceil(ms / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  return hours > 0
    ? `${pad(hours)}:${pad(minutes)}:${pad(seconds)}`
    : `${pad(minutes)}:${pad(seconds)}`;
}
