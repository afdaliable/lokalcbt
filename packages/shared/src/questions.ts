import type { QuestionType, ScoringMode } from "./scoring";

export type Opt = { id: string; text_md: string; media_id?: string };
export type Stmt = { id: string; statement_md: string };
export type MatchOptions = {
  left: { id: string; text_md: string }[];
  right: { id: string; text_md: string }[];
};

/** Shape accepted by the editor / API / import. */
export type QuestionDraft = {
  type: QuestionType;
  stemMd: string;
  explanationMd?: string | null;
  options: unknown;
  answerKey: unknown;
  scoring?: { mode?: ScoringMode } | null;
  defaultPoints: number;
};

const blank = (s: unknown) => typeof s !== "string" || s.trim() === "";
const rec = (v: unknown): Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {};

/** Human-readable (Indonesian) problems; empty array = valid. */
export function validateQuestion(q: QuestionDraft): string[] {
  const errs: string[] = [];
  if (blank(q.stemMd)) errs.push("Teks soal kosong");
  if (!(q.defaultPoints > 0)) errs.push("Poin harus lebih dari 0");
  const key = rec(q.answerKey);
  switch (q.type) {
    case "mcq":
    case "mcq_multi": {
      const opts = Array.isArray(q.options) ? (q.options as Opt[]) : [];
      if (opts.length < 2) errs.push("Minimal 2 opsi");
      if (opts.some((o) => blank(o.text_md) && !o.media_id)) errs.push("Ada opsi yang kosong");
      const ids = opts.map((o) => o.id);
      if (new Set(ids).size !== ids.length) errs.push("ID opsi dobel");
      if (q.type === "mcq") {
        if (typeof key.correct !== "string") errs.push("Kunci jawaban belum dipilih");
        else if (!ids.includes(key.correct)) errs.push("Kunci tidak ada di opsi");
      } else {
        const c = Array.isArray(key.correct) ? (key.correct as string[]) : [];
        if (c.length === 0) errs.push("Pilih minimal satu kunci");
        else if (c.some((x) => !ids.includes(x))) errs.push("Kunci tidak ada di opsi");
      }
      break;
    }
    case "true_false": {
      const st = Array.isArray(q.options) ? (q.options as Stmt[]) : [];
      if (st.length < 1) errs.push("Minimal 1 pernyataan");
      if (st.some((s) => blank(s.statement_md))) errs.push("Ada pernyataan yang kosong");
      const ans = rec(key.answers);
      if (st.some((s) => typeof ans[s.id] !== "boolean"))
        errs.push("Setiap pernyataan perlu kunci Benar/Salah");
      break;
    }
    case "matching": {
      const m = rec(q.options) as Partial<MatchOptions>;
      const left = m.left ?? [];
      const right = m.right ?? [];
      if (left.length < 2 || right.length < 2) errs.push("Minimal 2 pasangan");
      if ([...left, ...right].some((x) => blank(x.text_md)))
        errs.push("Ada sisi pasangan yang kosong");
      const pairs = rec(key.pairs);
      const rightIds = new Set(right.map((r) => r.id));
      if (left.some((l) => typeof pairs[l.id] !== "string" || !rightIds.has(pairs[l.id] as string)))
        errs.push("Setiap item kiri perlu pasangan yang valid");
      break;
    }
    case "short_answer": {
      const acc = Array.isArray(key.accepted) ? (key.accepted as unknown[]) : [];
      if (acc.length === 0 || acc.some(blank)) errs.push("Isi minimal satu jawaban yang diterima");
      if (
        key.numeric_tolerance != null &&
        !(typeof key.numeric_tolerance === "number" && key.numeric_tolerance >= 0)
      )
        errs.push("Toleransi angka tidak valid");
      break;
    }
    case "essay":
      if (!(typeof key.max_points === "number" && key.max_points > 0))
        errs.push("Poin maksimal uraian harus lebih dari 0");
      break;
  }
  return errs;
}

/** Strip the answer key and scoring so the draft is safe to show students. */
export function toStudentView(q: { type: QuestionType; stemMd: string; options: unknown }) {
  return { type: q.type, stemMd: q.stemMd, options: q.options };
}
