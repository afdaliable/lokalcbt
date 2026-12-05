export type QuestionType =
  | "mcq"
  | "mcq_multi"
  | "true_false"
  | "matching"
  | "short_answer"
  | "essay";
export const QUESTION_TYPES: QuestionType[] = [
  "mcq",
  "mcq_multi",
  "true_false",
  "matching",
  "short_answer",
  "essay",
];

export const TYPE_LABEL: Record<QuestionType, string> = {
  mcq: "Pilihan Ganda",
  mcq_multi: "PG Kompleks",
  true_false: "Benar/Salah",
  matching: "Menjodohkan",
  short_answer: "Isian Singkat",
  essay: "Uraian",
};

export type ScoringMode = "all_or_nothing" | "proportional";

export function computeFinalScore(parts: Iterable<{ points: number | null; maxPoints: number }>) {
  let scoreRaw = 0;
  let scoreMax = 0;
  for (const { points, maxPoints } of parts) {
    scoreRaw += points ?? 0;
    scoreMax += maxPoints;
  }
  const scoreFinal = scoreMax > 0 ? Math.round((scoreRaw / scoreMax) * 10_000) / 100 : 0;
  return { scoreRaw, scoreMax, scoreFinal };
}

/** Minimal question shape needed for scoring (server-side only: contains the key). */
export type ScorableQuestion = {
  type: QuestionType;
  answerKey: unknown;
  scoring?: { mode?: ScoringMode } | null;
};

/** Lowercase, NFKC, trim, collapse spaces, drop trailing punctuation. */
export function normalizeText(s: string): string {
  return s
    .normalize("NFKC")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[.,;:!?]+$/u, "")
    .trim();
}

/** "3,5" -> 3.5, " 1 000" -> 1000; null when not a plain number. */
export function parseNumber(s: string): number | null {
  const t = s.trim().replace(/\s+/g, "").replace(",", ".");
  if (!/^[-+]?(\d+\.?\d*|\.\d+)$/.test(t)) return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/**
 * Points earned (0..maxPoints) or null when the question needs manual grading (essay).
 * Unanswered / malformed answers score 0.
 */
export function scoreAnswer(
  q: ScorableQuestion,
  answer: unknown,
  maxPoints: number,
): number | null {
  const key = q.answerKey as Record<string, unknown>;
  const mode: ScoringMode =
    q.scoring?.mode ??
    (q.type === "true_false" || q.type === "matching" ? "proportional" : "all_or_nothing");
  let ratio = 0;
  switch (q.type) {
    case "essay":
      return null;
    case "mcq":
      ratio = typeof answer === "string" && answer === key.correct ? 1 : 0;
      break;
    case "mcq_multi": {
      const correct = new Set(Array.isArray(key.correct) ? (key.correct as string[]) : []);
      const picked = new Set(
        Array.isArray(answer)
          ? (answer as unknown[]).filter((x): x is string => typeof x === "string")
          : [],
      );
      if (correct.size === 0) break;
      const right = [...picked].filter((x) => correct.has(x)).length;
      const wrong = picked.size - right;
      if (mode === "proportional") ratio = Math.max(0, (right - wrong) / correct.size);
      else ratio = right === correct.size && wrong === 0 ? 1 : 0;
      break;
    }
    case "true_false": {
      const expected = isRecord(key.answers) ? key.answers : {};
      const ids = Object.keys(expected);
      if (ids.length === 0) break;
      const given = isRecord(answer) ? answer : {};
      const ok = ids.filter(
        (id) => typeof given[id] === "boolean" && given[id] === expected[id],
      ).length;
      ratio = mode === "proportional" ? ok / ids.length : ok === ids.length ? 1 : 0;
      break;
    }
    case "matching": {
      const expected = isRecord(key.pairs) ? key.pairs : {};
      const ids = Object.keys(expected);
      if (ids.length === 0) break;
      const given = isRecord(answer) ? answer : {};
      const ok = ids.filter((id) => given[id] === expected[id]).length;
      ratio = mode === "all_or_nothing" ? (ok === ids.length ? 1 : 0) : ok / ids.length;
      break;
    }
    case "short_answer": {
      if (typeof answer !== "string" || answer.trim() === "") break;
      const accepted = Array.isArray(key.accepted) ? (key.accepted as string[]) : [];
      const tol = typeof key.numeric_tolerance === "number" ? key.numeric_tolerance : null;
      const a = normalizeText(answer);
      const num = tol === null ? null : parseNumber(answer);
      ratio = accepted.some((acc) => {
        if (normalizeText(acc) === a) return true;
        if (tol === null || num === null) return false;
        const accNum = parseNumber(acc);
        return accNum !== null && Math.abs(accNum - num) <= tol + 1e-9;
      })
        ? 1
        : 0;
      break;
    }
  }
  return Math.round(ratio * maxPoints * 1e6) / 1e6;
}
