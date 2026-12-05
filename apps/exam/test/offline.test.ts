import { describe, expect, test } from "bun:test";
import {
  coalesceOutbox,
  computeBackoffMs,
  filterAckedOutbox,
  isQuestionAnswered,
  mergeAnswers,
} from "../src/offline/outbox";
import {
  computeRemainingMs,
  estimateServerNow,
  formatRemaining,
  medianClockOffset,
  recordClockSample,
  rehydrateClockSamples,
} from "../src/offline/timer";

describe("outbox pure logic", () => {
  test("coalesceOutbox keeps only highest seq per questionId", () => {
    const items = [
      {
        id: 1,
        attemptId: "a1",
        questionId: "q1",
        value: "a",
        flagged: false,
        seq: 1,
        clientTs: 10,
      },
      {
        id: 2,
        attemptId: "a1",
        questionId: "q2",
        value: "b",
        flagged: false,
        seq: 2,
        clientTs: 20,
      },
      { id: 3, attemptId: "a1", questionId: "q1", value: "c", flagged: true, seq: 5, clientTs: 50 },
      {
        id: 4,
        attemptId: "a1",
        questionId: "q1",
        value: "d",
        flagged: false,
        seq: 3,
        clientTs: 30,
      },
    ];
    const coalesced = coalesceOutbox(items);
    expect(coalesced.length).toBe(2);
    expect(coalesced[0]?.questionId).toBe("q2");
    expect(coalesced[0]?.seq).toBe(2);
    expect(coalesced[1]?.questionId).toBe("q1");
    expect(coalesced[1]?.seq).toBe(5);
    expect(coalesced[1]?.value).toBe("c");
  });

  test("filterAckedOutbox only returns items with seq <= ackSeq", () => {
    const items = [
      {
        id: 1,
        attemptId: "a1",
        questionId: "q1",
        value: "a",
        flagged: false,
        seq: 2,
        clientTs: 10,
      },
      {
        id: 2,
        attemptId: "a1",
        questionId: "q1",
        value: "b",
        flagged: false,
        seq: 4,
        clientTs: 20,
      },
      {
        id: 3,
        attemptId: "a1",
        questionId: "q2",
        value: "x",
        flagged: false,
        seq: 3,
        clientTs: 30,
      },
    ];
    const acked = filterAckedOutbox(items, { q1: 3 });
    expect(acked.map((x) => x.id)).toEqual([1]);
  });

  test("computeBackoffMs follows 1s, 2s, 4s, 8s, max 15s with ±20% jitter", () => {
    // random() = 0.5 -> zero jitter
    expect(computeBackoffMs(0, () => 0.5)).toBe(1000);
    expect(computeBackoffMs(1, () => 0.5)).toBe(2000);
    expect(computeBackoffMs(2, () => 0.5)).toBe(4000);
    expect(computeBackoffMs(3, () => 0.5)).toBe(8000);
    expect(computeBackoffMs(4, () => 0.5)).toBe(15000);
    expect(computeBackoffMs(10, () => 0.5)).toBe(15000);
    // Jitter bounds
    expect(computeBackoffMs(2, () => 0)).toBe(3200);
    expect(computeBackoffMs(2, () => 1)).toBe(4800);
  });

  test("mergeAnswers picks highest seq between server and local", () => {
    const merged = mergeAnswers(
      [
        { questionId: "q1", value: "a", flagged: false, seq: 5 },
        { questionId: "q2", value: "b", flagged: false, seq: 2 },
      ],
      [
        { questionId: "q1", value: "c", flagged: true, seq: 3 },
        { questionId: "q2", value: "d", flagged: true, seq: 7 },
        { questionId: "q3", value: "e", flagged: false, seq: 8 },
      ],
    );
    expect(merged.q1?.value).toBe("a");
    expect(merged.q2?.value).toBe("d");
    expect(merged.q3?.value).toBe("e");
  });

  test("isQuestionAnswered handles all 6 question types", () => {
    expect(isQuestionAnswered("mcq", "a")).toBe(true);
    expect(isQuestionAnswered("mcq", null)).toBe(false);
    expect(isQuestionAnswered("mcq_multi", ["a"])).toBe(true);
    expect(isQuestionAnswered("mcq_multi", [])).toBe(false);
    expect(isQuestionAnswered("true_false", { s1: true })).toBe(true);
    expect(isQuestionAnswered("true_false", {})).toBe(false);
    expect(isQuestionAnswered("matching", { l1: "r1" })).toBe(true);
    expect(isQuestionAnswered("matching", { l1: "" })).toBe(false);
    expect(isQuestionAnswered("short_answer", " 4 ")).toBe(true);
    expect(isQuestionAnswered("short_answer", "   ")).toBe(false);
    expect(isQuestionAnswered("essay", "jawaban")).toBe(true);
  });
});

describe("timer pure logic", () => {
  test("medianClockOffset keeps last 5 samples and ignores single outlier", () => {
    let state = { samples: [] as ReturnType<typeof recordClockSample>["samples"] };
    // 5 samples with offsets: +1000, +1100, +900, +50000 (outlier), +1050
    const offsets = [1000, 1100, 900, 50_000, 1050];
    offsets.forEach((off, i) => {
      state = recordClockSample(state, 100_000 + i * 1000 + off, 100_000 + i * 1000, i * 1000);
    });
    expect(state.samples.length).toBe(5);
    expect(medianClockOffset(state.samples)).toBe(1050);

    // 6th sample drops the first (+1000)
    state = recordClockSample(state, 106_000 + 1200, 106_000, 6000);
    expect(state.samples.length).toBe(5);
    expect(medianClockOffset(state.samples)).toBe(1100);
  });

  test("detects device clock jump >30s and falls back to performance.now()", () => {
    let state = { samples: [] as ReturnType<typeof recordClockSample>["samples"] };
    // Last sample: serverNow=1_000_000, clientNow=1_000_000, perfNow=5_000
    state = recordClockSample(state, 1_000_000, 1_000_000, 5_000);

    // Normal progression: +10s on both clientNow and perfNow
    expect(estimateServerNow(state, 1_010_000, 15_000)).toBe(1_010_000);

    // Student sets device clock back by 1 hour (-3_600_000 ms), while perfNow advanced 20s
    const est = estimateServerNow(state, 1_000_000 - 3_600_000, 25_000);
    expect(est).toBe(1_020_000);

    // Remaining time is unaffected by the clock jump!
    const deadlineAt = 1_100_000;
    expect(computeRemainingMs(state, deadlineAt, 1_000_000 - 3_600_000, 25_000)).toBe(80_000);
  });

  test("timer continues smoothly across offline page reload when performance.now() resets", () => {
    let state = { samples: [] as ReturnType<typeof recordClockSample>["samples"] };
    // Prior document had perfNow = 45_000ms and server offset = +2_000ms
    state = recordClockSample(state, 1_002_000, 1_000_000, 45_000);
    const deadlineAt = 3_402_000; // 40:00 remaining at sample time

    // Simulate offline reload 18s later: performance.now() resets to 400ms in new document
    const rehydrated = { samples: rehydrateClockSamples(state.samples) };
    expect(estimateServerNow(rehydrated, 1_018_000, 400)).toBe(1_020_000);
    expect(computeRemainingMs(rehydrated, deadlineAt, 1_018_000, 400)).toBe(2_382_000);

    // 10s later still offline: continues counting down without freezing
    expect(computeRemainingMs(rehydrated, deadlineAt, 1_028_000, 10_400)).toBe(2_372_000);

    // Even if raw samples with stale perfNow were passed, negative deltaPerf never freezes timer
    expect(estimateServerNow(state, 1_018_000, 400)).toBe(1_020_000);
  });

  test("formatRemaining formats MM:SS and HH:MM:SS cleanly", () => {
    expect(formatRemaining(0)).toBe("00:00");
    expect(formatRemaining(65_000)).toBe("01:05");
    expect(formatRemaining(3_661_000)).toBe("01:01:01");
  });
});
