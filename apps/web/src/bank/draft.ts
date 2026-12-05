import type { QuestionType } from "@lokalcbt/shared";

export type Item = { id: string; text: string };
export type Draft = {
  type: QuestionType;
  stemMd: string;
  explanationMd: string;
  stimulusId: string;
  points: number;
  tags: string;
  mode: "" | "all_or_nothing" | "proportional";
  opts: Item[];
  correct: string[];
  stmts: (Item & { answer: boolean })[];
  left: Item[];
  right: Item[];
  pairs: Record<string, string>;
  accepted: string;
  tol: string;
  rubric: string;
};

const L = "abcdefgh";
export const newDraft = (type: QuestionType = "mcq"): Draft => ({
  type,
  stemMd: "",
  explanationMd: "",
  stimulusId: "",
  points: type === "essay" ? 10 : 1,
  tags: "",
  mode: "",
  opts: [0, 1, 2, 3].map((i) => ({ id: L[i] ?? "a", text: "" })),
  correct: [],
  stmts: [1, 2].map((i) => ({ id: `s${i}`, text: "", answer: true })),
  left: [1, 2].map((i) => ({ id: `l${i}`, text: "" })),
  right: [1, 2].map((i) => ({ id: `r${i}`, text: "" })),
  pairs: { l1: "r1", l2: "r2" },
  accepted: "",
  tol: "",
  rubric: "",
});

// biome-ignore lint/suspicious/noExplicitAny: API payloads are loose JSON
export function fromApi(q: any): Draft {
  const d = {
    ...newDraft(q.type),
    stemMd: q.stemMd,
    explanationMd: q.explanationMd ?? "",
    stimulusId: q.stimulusId ?? "",
    points: q.defaultPoints,
    tags: (q.tags ?? []).join(", "),
    mode: q.scoring?.mode ?? "",
  };
  const o = q.options;
  const k = q.answerKey;
  if (q.type === "mcq" || q.type === "mcq_multi") {
    d.opts = o.map((x: { id: string; text_md: string }) => ({ id: x.id, text: x.text_md }));
    d.correct = q.type === "mcq" ? [k.correct] : k.correct;
  } else if (q.type === "true_false") {
    d.stmts = o.map((s: { id: string; statement_md: string }) => ({
      id: s.id,
      text: s.statement_md,
      answer: !!k.answers[s.id],
    }));
  } else if (q.type === "matching") {
    d.left = o.left.map((x: { id: string; text_md: string }) => ({ id: x.id, text: x.text_md }));
    d.right = o.right.map((x: { id: string; text_md: string }) => ({ id: x.id, text: x.text_md }));
    d.pairs = k.pairs;
  } else if (q.type === "short_answer") {
    d.accepted = k.accepted.join("\n");
    d.tol = k.numeric_tolerance == null ? "" : String(k.numeric_tolerance);
  } else {
    d.rubric = k.rubric_md ?? "";
    d.points = k.max_points ?? d.points;
  }
  return d;
}

export function toApi(d: Draft) {
  const base = {
    type: d.type,
    stemMd: d.stemMd,
    explanationMd: d.explanationMd.trim() || null,
    stimulusId: d.stimulusId || null,
    defaultPoints: d.points,
    tags: d.tags
      .split(",")
      .map((t) => t.trim())
      .filter(Boolean),
    scoring: d.mode ? { mode: d.mode } : null,
  };
  switch (d.type) {
    case "mcq":
      return {
        ...base,
        options: d.opts.map((o) => ({ id: o.id, text_md: o.text })),
        answerKey: { correct: d.correct[0] ?? "" },
      };
    case "mcq_multi":
      return {
        ...base,
        options: d.opts.map((o) => ({ id: o.id, text_md: o.text })),
        answerKey: { correct: d.correct },
      };
    case "true_false":
      return {
        ...base,
        options: d.stmts.map((s) => ({ id: s.id, statement_md: s.text })),
        answerKey: { answers: Object.fromEntries(d.stmts.map((s) => [s.id, s.answer])) },
      };
    case "matching":
      return {
        ...base,
        options: {
          left: d.left.map((x) => ({ id: x.id, text_md: x.text })),
          right: d.right.map((x) => ({ id: x.id, text_md: x.text })),
        },
        answerKey: { pairs: d.pairs },
      };
    case "short_answer":
      return {
        ...base,
        options: null,
        answerKey: {
          accepted: d.accepted
            .split("\n")
            .map((s) => s.trim())
            .filter(Boolean),
          numeric_tolerance: d.tol === "" ? null : Number(d.tol),
        },
      };
    default:
      return { ...base, options: null, answerKey: { rubric_md: d.rubric, max_points: d.points } };
  }
}
