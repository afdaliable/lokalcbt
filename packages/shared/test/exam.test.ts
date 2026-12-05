import { describe, expect, test } from "bun:test";
import {
  TOKEN_ALPHABET,
  type TranslationKey,
  buildItemOrder,
  buildOptionOrder,
  fakeClock,
  generateToken,
  hashSeed,
  isTokenValid,
  mulberry32,
  seededRng,
  selectQuestions,
  shuffle,
  systemClock,
  t,
} from "../src";

describe("seeded random", () => {
  test("hash and PRNG are repeatable and in range", () => {
    const seed = hashSeed("attempt-a");
    expect(seed).toBe(hashSeed("attempt-a"));
    expect(seed).toBe(seed >>> 0);
    const rng = mulberry32(seed);
    const same = seededRng("attempt-a");
    const samples = Array.from({ length: 20 }, () => rng());
    expect(samples).toEqual(Array.from({ length: 20 }, () => same()));
    expect(samples.every((value) => value >= 0 && value < 1)).toBe(true);
  });

  test("shuffle copies its input, including an empty array", () => {
    const items = Object.freeze([1, 2, 3, 4, 5, 6]);
    const first = shuffle(items, seededRng("attempt-a"));
    expect(first).toEqual(shuffle(items, seededRng("attempt-a")));
    expect(first).not.toEqual(shuffle(items, seededRng("attempt-b")));
    expect([...first].sort()).toEqual(items);
    expect(shuffle([], seededRng("attempt-a"))).toEqual([]);
  });

  test("each item lands in each position roughly equally often", () => {
    const rng = seededRng("distribution");
    const counts = Array.from({ length: 4 }, () => Array<number>(4).fill(0));
    for (let i = 0; i < 10_000; i++) {
      shuffle([0, 1, 2, 3], rng).forEach((item, position) => {
        const row = counts[item];
        if (!row) throw new Error("Unexpected item");
        row[position] = (row[position] ?? 0) + 1;
      });
    }
    for (const count of counts.flat()) expect(Math.abs(count - 2500)).toBeLessThan(125);
  });
});

const pool = [
  { questionId: "a1", bankId: "a", tags: ["unit1"], type: "mcq", stimulusId: "s" },
  { questionId: "a2", bankId: "a", tags: ["unit2"], type: "essay" },
  { questionId: "a3", bankId: "a", tags: ["unit1", "unit2"], type: "mcq", stimulusId: "s" },
  { questionId: "a4", bankId: "a", tags: ["unit3"], type: "mcq" },
  { questionId: "b1", bankId: "b", tags: ["unit1"], type: "mcq" },
] as const;

describe("question selection", () => {
  test("filters by bank, tag intersection and type; uses a seed", () => {
    const rules = [{ bank_id: "a", count: 1, tags: ["unit1", "unit2"], types: ["mcq"] }] as const;
    const first = selectQuestions(rules, pool, "first");
    expect(first).toEqual(selectQuestions(rules, pool, "first"));
    expect(first.questionIds).toHaveLength(1);
    expect(first.questionIds.every((id) => id === "a1" || id === "a3")).toBe(true);
    expect(first.warnings).toEqual([]);
    const picked = new Set(
      Array.from(
        { length: 20 },
        (_, i) => selectQuestions(rules, pool, `seed-${i}`).questionIds[0],
      ),
    );
    expect(picked).toEqual(new Set(["a1", "a3"]));
  });

  test("keeps stimulus questions together in pool order, even across rules", () => {
    const rules = [
      { bank_id: "a", count: 1, tags: ["unit2"], types: ["mcq"] },
      { bank_id: "a", count: 1, tags: ["unit1"], types: ["mcq"] },
      { bank_id: "b", count: 1 },
    ] as const;
    for (const seed of ["one", "two", "three"]) {
      const { questionIds, warnings } = selectQuestions(rules, pool, seed);
      expect([...questionIds].sort()).toEqual(["a1", "a3", "b1"]);
      expect(questionIds[questionIds.indexOf("a1") + 1]).toBe("a3");
      expect(warnings).toEqual([]);
    }
  });

  test("empty tag and type filters are unrestricted independently", () => {
    const rule = { bank_id: "a", count: 2 };
    const byType = selectQuestions([{ ...rule, tags: [], types: ["mcq"] }], pool, "seed");
    expect(byType).toEqual(selectQuestions([{ ...rule, types: ["mcq"] }], pool, "seed"));
    expect(byType.questionIds).toHaveLength(2);
    expect(byType.warnings).toEqual([]);

    const byTag = selectQuestions([{ ...rule, tags: ["unit2"], types: [] }], pool, "seed");
    expect(byTag.questionIds.sort()).toEqual(["a2", "a3"]);
    expect(byTag.warnings).toEqual([]);
  });

  test("does not reselect questions and reports shortages for each rule", () => {
    const { questionIds, warnings } = selectQuestions(
      [
        { bank_id: "b", count: 2 },
        { bank_id: "b", count: 1 },
        { bank_id: "missing", count: 1 },
      ],
      pool,
      "seed",
    );
    expect(questionIds).toEqual(["b1"]);
    expect(warnings).toEqual([
      { ruleIndex: 0, bankId: "b", requested: 2, available: 1 },
      { ruleIndex: 1, bankId: "b", requested: 1, available: 0 },
      { ruleIndex: 2, bankId: "missing", requested: 1, available: 0 },
    ]);
    expect(selectQuestions([], [], "seed")).toEqual({ questionIds: [], warnings: [] });
  });

  test("item shuffling preserves stimulus groups and is repeatable", () => {
    const unshuffled = { shuffleQuestions: false };
    const shuffled = { shuffleQuestions: true };
    expect(buildItemOrder(pool, unshuffled, "seed")).toEqual(["a1", "a3", "a2", "a4", "b1"]);
    const first = buildItemOrder(pool, shuffled, "attempt-a");
    expect(first).toEqual(buildItemOrder(pool, shuffled, "attempt-a"));
    expect(first).not.toEqual(buildItemOrder(pool, shuffled, "attempt-b"));
    expect(first[first.indexOf("a1") + 1]).toBe("a3");
    expect([...first].sort()).toEqual(pool.map(({ questionId }) => questionId));
    expect(buildItemOrder([], shuffled, "seed")).toEqual([]);
  });
});

describe("option order", () => {
  const ids = ["a", "b", "c", "d", "e", "f", "g", "h"];
  const options = Object.freeze(ids.map((id) => ({ id })));
  const shuffled = { shuffleOptions: true };
  const unshuffled = { shuffleOptions: false };

  test("shuffles MCQ options and statements independently per question", () => {
    for (const type of ["mcq", "mcq_multi", "true_false"] as const) {
      const question = { questionId: "q1", type, options };
      const first = buildOptionOrder(question, shuffled, "attempt-a");
      expect(first).toEqual(buildOptionOrder(question, shuffled, "attempt-a"));
      expect(first).not.toEqual(buildOptionOrder(question, shuffled, "attempt-b"));
      expect(first).not.toEqual(
        buildOptionOrder({ ...question, questionId: "q2" }, shuffled, "attempt-a"),
      );
      expect(first).toEqual(shuffle(ids, mulberry32(hashSeed("attempt-a:q1"))));
      expect([...first].sort()).toEqual(ids);
      expect(buildOptionOrder(question, unshuffled, "attempt-a")).toEqual(ids);
      expect(options.map(({ id }) => id)).toEqual(ids);
    }
  });

  test("matching returns only the right-side order", () => {
    const question = {
      questionId: "q1",
      type: "matching",
      options: { left: [{ id: "left" }], right: options },
    } as const;
    expect(buildOptionOrder(question, shuffled, "attempt-a")).toEqual(
      shuffle(ids, seededRng("attempt-a:q1")),
    );
    expect(buildOptionOrder(question, unshuffled, "attempt-a")).toEqual(ids);
  });

  test("written responses and missing options have no order", () => {
    for (const type of ["short_answer", "essay", "mcq", "matching"] as const) {
      expect(buildOptionOrder({ questionId: "q1", type, options: null }, shuffled, "seed")).toEqual(
        [],
      );
    }
  });
});

describe("session token", () => {
  const state = { token: "ABCD23", previousToken: "XWYZ98", rotatedAt: 5000 };

  test("generates six uppercase letters from the existing token alphabet", () => {
    for (let i = 0; i < 40; i++) {
      const token = generateToken();
      expect(token).toMatch(/^[A-Z]{6}$/);
      expect([...token].every((char) => TOKEN_ALPHABET.includes(char))).toBe(true);
    }
  });

  test("validates the current token ignoring case and surrounding whitespace", () => {
    const session = { ...state, now: 200_000 };
    expect(isTokenValid(session, "  abCd23\n")).toBe(true);
    expect(isTokenValid({ ...session, token: " abcd23 " }, "ABCD23")).toBe(true);
    expect(isTokenValid(session, "ZBCD23")).toBe(false);
    expect(isTokenValid(session, "ABCD234")).toBe(false);
    expect(isTokenValid(session, "")).toBe(false);
  });

  test("previous token is valid through the grace boundary but not after", () => {
    expect(isTokenValid({ ...state, now: state.rotatedAt + 60_000 }, " xwyz98 ")).toBe(true);
    expect(isTokenValid({ ...state, now: state.rotatedAt + 120_000 }, "XWYZ98")).toBe(true);
    expect(isTokenValid({ ...state, now: state.rotatedAt + 120_001 }, "XWYZ98")).toBe(false);
    expect(isTokenValid({ ...state, now: state.rotatedAt + 11, graceMs: 10 }, "XWYZ98")).toBe(
      false,
    );
    expect(isTokenValid({ ...state, previousToken: null, now: state.rotatedAt }, "XWYZ98")).toBe(
      false,
    );
  });
});

test("fake clocks advance independently and systemClock reads real time", () => {
  const clock = fakeClock(1000);
  const other = fakeClock(0);
  expect(clock.now()).toBe(1000);
  clock.advance(3000);
  expect(clock.now()).toBe(4000);
  expect(other.now()).toBe(0);
  const before = Date.now();
  const now = systemClock.now();
  expect(now).toBeGreaterThanOrEqual(before);
  expect(now).toBeLessThanOrEqual(Date.now());
});

test("Indonesian is the default; translations interpolate and missing keys fall back", () => {
  expect(t("exam.title")).toBe("Ujian");
  expect(t("exam.previewFor", { nama: "Matematika" })).toBe("Pratinjau ujian Matematika");
  expect(t("exam.previewFor")).toBe("Pratinjau ujian {nama}");
  expect(t("missing.key" as TranslationKey)).toBe("missing.key");
  expect(t("toString" as TranslationKey)).toBe("toString");
});
