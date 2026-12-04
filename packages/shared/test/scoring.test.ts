import { describe, expect, test } from "bun:test";
import { type ScorableQuestion, normalizeText, parseNumber, scoreAnswer } from "../src";

const q = (
  type: ScorableQuestion["type"],
  answerKey: unknown,
  scoring?: ScorableQuestion["scoring"],
): ScorableQuestion => ({ type, answerKey, scoring });

describe("normalizeText / parseNumber", () => {
  test("case, spaces, trailing punctuation", () => {
    expect(normalizeText("  DKI   Jakarta. ")).toBe("dki jakarta");
    expect(normalizeText("Jakarta!?")).toBe("jakarta");
    expect(normalizeText("a.b")).toBe("a.b"); // inner punctuation kept
  });
  test("numbers: comma decimal, junk", () => {
    expect(parseNumber("3,5")).toBe(3.5);
    expect(parseNumber(" 1 000 ")).toBe(1000);
    expect(parseNumber("abc")).toBeNull();
    expect(parseNumber("")).toBeNull();
    expect(parseNumber("1e5")).toBeNull();
  });
});

describe("mcq", () => {
  const mcq = q("mcq", { correct: "b" });
  test("correct / wrong / missing / wrong type", () => {
    expect(scoreAnswer(mcq, "b", 2)).toBe(2);
    expect(scoreAnswer(mcq, "a", 2)).toBe(0);
    expect(scoreAnswer(mcq, undefined, 2)).toBe(0);
    expect(scoreAnswer(mcq, ["b"], 2)).toBe(0);
  });
});

describe("mcq_multi", () => {
  const key = { correct: ["a", "c"] };
  test("all_or_nothing (default)", () => {
    const m = q("mcq_multi", key);
    expect(scoreAnswer(m, ["c", "a"], 4)).toBe(4);
    expect(scoreAnswer(m, ["a"], 4)).toBe(0);
    expect(scoreAnswer(m, ["a", "c", "b"], 4)).toBe(0);
  });
  test("proportional = (right - wrong)/total, never negative", () => {
    const m = q("mcq_multi", key, { mode: "proportional" });
    expect(scoreAnswer(m, ["a"], 4)).toBe(2);
    expect(scoreAnswer(m, ["a", "c", "b"], 4)).toBe(2); // (2 right - 1 wrong) / 2 correct * 4 = 2
  });
  test("proportional: wrong picks cancel, floor at 0", () => {
    const m = q("mcq_multi", key, { mode: "proportional" });
    expect(scoreAnswer(m, ["b", "d"], 4)).toBe(0);
    expect(scoreAnswer(m, ["a", "b"], 4)).toBe(0);
    expect(scoreAnswer(m, [], 4)).toBe(0);
    expect(scoreAnswer(m, "a", 4)).toBe(0);
  });
});

describe("true_false", () => {
  const key = { answers: { s1: true, s2: false, s3: true, s4: false } };
  test("proportional per statement; unanswered counts wrong", () => {
    const t = q("true_false", key);
    expect(scoreAnswer(t, { s1: true, s2: false, s3: true, s4: false }, 4)).toBe(4);
    expect(scoreAnswer(t, { s1: true, s2: true, s3: true }, 4)).toBe(2);
    expect(scoreAnswer(t, undefined, 4)).toBe(0);
  });
  test("all_or_nothing", () => {
    const t = q("true_false", key, { mode: "all_or_nothing" });
    expect(scoreAnswer(t, { s1: true, s2: false, s3: true, s4: true }, 4)).toBe(0);
    expect(scoreAnswer(t, key.answers, 4)).toBe(4);
  });
});

describe("matching", () => {
  const key = { pairs: { l1: "r3", l2: "r1", l3: "r2" } };
  test("proportional per pair", () => {
    const m = q("matching", key);
    expect(scoreAnswer(m, { l1: "r3", l2: "r1", l3: "r2" }, 3)).toBe(3);
    expect(scoreAnswer(m, { l1: "r3", l2: "r2", l3: "r2" }, 3)).toBe(2);
    expect(scoreAnswer(m, {}, 3)).toBe(0);
  });
});

describe("short_answer", () => {
  const s = q("short_answer", { accepted: ["jakarta", "DKI Jakarta"], numeric_tolerance: null });
  test("normalized match", () => {
    expect(scoreAnswer(s, "  JAKARTA. ", 1)).toBe(1);
    expect(scoreAnswer(s, "dki   jakarta", 1)).toBe(1);
    expect(scoreAnswer(s, "bandung", 1)).toBe(0);
    expect(scoreAnswer(s, "", 1)).toBe(0);
    expect(scoreAnswer(s, 5, 1)).toBe(0);
  });
  test("numeric tolerance incl. comma decimal and boundary", () => {
    const n = q("short_answer", { accepted: ["3.14"], numeric_tolerance: 0.01 });
    expect(scoreAnswer(n, "3,14", 2)).toBe(2);
    expect(scoreAnswer(n, "3.15", 2)).toBe(2);
    expect(scoreAnswer(n, "3.16", 2)).toBe(0);
    expect(scoreAnswer(n, "tiga", 2)).toBe(0);
  });
  test("no tolerance: numbers need exact normalized text", () => {
    const n = q("short_answer", { accepted: ["10"], numeric_tolerance: null });
    expect(scoreAnswer(n, "10.0", 1)).toBe(0);
  });
});

describe("essay & degenerate keys", () => {
  test("essay is manual", () =>
    expect(scoreAnswer(q("essay", { max_points: 10 }), "teks", 10)).toBeNull());
  test("empty keys never award points", () => {
    expect(scoreAnswer(q("mcq_multi", { correct: [] }), [], 1)).toBe(0);
    expect(scoreAnswer(q("true_false", { answers: {} }), {}, 1)).toBe(0);
    expect(scoreAnswer(q("matching", { pairs: {} }), {}, 1)).toBe(0);
  });
});
