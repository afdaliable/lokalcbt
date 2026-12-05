import { describe, expect, test } from "bun:test";
import { analyzeItems, computeFinalScore } from "../src";

describe("Phase 6 scoring and analysis", () => {
  const options = { ids: ["A", "B", "C"], correctId: "A" };
  const items = [
    { id: "q1", maxPoints: 1, options },
    { id: "q2", maxPoints: 1 },
  ];
  const records = (scores: number[][]) =>
    scores.map(([a = 0, b = 0], i) => ({
      id: String(i),
      total: a + b,
      responses: {
        q1: { points: a, value: a === 1 ? "A" : i === 2 ? "B" : null },
        q2: { points: b },
      },
    }));

  test("computes p, D, distractor rates and KR-20 by hand", () => {
    const result = analyzeItems(
      items,
      records([
        [1, 1],
        [1, 1],
        [0, 0],
        [0, 0],
      ]),
    );
    const first = result.items[0];
    // p = (1 + 1 + 0 + 0)/4 = .5; ceil(.27 * 4) = 2, so D = 1 - 0.
    expect(first).toMatchObject({
      difficulty: 0.5,
      discrimination: 1,
      recommendation: "Pertahankan",
    });
    // A = 2/4, B = 1/4, C = 0/4, blank = 1/4; only C is a dead distractor.
    expect(first?.options).toEqual([
      { id: "A", percent: 50, dead: false },
      { id: "B", percent: 25, dead: false },
      { id: "C", percent: 0, dead: true },
      { id: null, percent: 25, dead: false },
    ]);
    // Mean total = 1, variance = 1; sum p*q = .25 + .25; KR-20 = 2*(1-.5/1) = 1.
    expect(result.reliability).toEqual({ method: "KR-20", value: 1 });
  });

  test("computes alpha using population variance and identifies negative discrimination", () => {
    const result = analyzeItems(
      items,
      records([
        [0.5, 1],
        [0.5, 1],
        [1, 0],
        [1, 0],
      ]),
    );
    // Total variance = .0625; item variances = .0625 and .25; alpha = 2*(1-.3125/.0625) = -8.
    expect(result.reliability).toEqual({ method: "alpha", value: -8 });
    // Groups of 2: q1 D = .5 - 1 = -.5, so removal takes precedence.
    expect(result.items[0]).toMatchObject({ discrimination: -0.5, recommendation: "Buang" });
  });

  test("handles all correct, all wrong, one participant and one item", () => {
    for (const score of [0, 1]) {
      for (const cohort of [
        [[score, score]],
        [
          [score, score],
          [score, score],
        ],
      ]) {
        const result = analyzeItems(items, records(cohort));
        expect(result.items[0]).toMatchObject({ difficulty: score, discrimination: 0 });
        expect(result.reliability.value).toBeNull();
      }
    }
    expect(
      analyzeItems(
        items.slice(0, 1),
        records([
          [1, 0],
          [0, 0],
        ]),
      ).reliability.value,
    ).toBeNull();
  });

  test("classifies an exact 0.2 difference as sufficient despite float subtraction", () => {
    const result = analyzeItems(
      items,
      records([
        [0.7, 1],
        [0.5, 0],
      ]),
    );
    // p = (.7 + .5)/2 = .6; D = .7 - .5 = .2, the lower bound of Cukup.
    expect(result.items[0]).toMatchObject({
      difficultyCategory: "Sedang",
      discriminationCategory: "Cukup",
    });
  });

  test("adds raw points without rounding and rounds only the final score", () => {
    expect(
      computeFinalScore([
        { points: 1, maxPoints: 3 },
        { points: null, maxPoints: 3 },
      ]),
    ).toEqual({
      scoreRaw: 1,
      scoreMax: 6,
      scoreFinal: 16.67,
    });
    expect(computeFinalScore([])).toEqual({ scoreRaw: 0, scoreMax: 0, scoreFinal: 0 });
  });
});
