import {
  type QuestionDraft,
  type QuestionType,
  type ScoringMode,
  parseNumber,
  validateQuestion,
} from "@lokalcbt/shared";
import { readWorkbook, writeWorkbook } from "./xlsx";

export const SHEET_OF: Record<QuestionType, string> = {
  mcq: "PG",
  mcq_multi: "PG Kompleks",
  true_false: "Benar-Salah",
  matching: "Menjodohkan",
  short_answer: "Isian",
  essay: "Uraian",
};
const TYPE_OF = Object.fromEntries(Object.entries(SHEET_OF).map(([t, s]) => [s, t])) as Record<
  string,
  QuestionType
>;
export const MAX_OPTIONS = 8;
const LETTERS = "abcdefgh";
const range = (n: number) => Array.from({ length: n }, (_, i) => i);
const TAIL = ["Poin", "Tag", "Stimulus", "Pembahasan"];

const HEADERS: Record<QuestionType, string[]> = {
  mcq: ["Soal", ...[...LETTERS].map((l) => l.toUpperCase()), "Kunci", ...TAIL],
  mcq_multi: ["Soal", ...[...LETTERS].map((l) => l.toUpperCase()), "Kunci", "Mode", ...TAIL],
  true_false: ["Soal", ...range(MAX_OPTIONS).map((i) => `P${i + 1}`), "Jawaban", "Mode", ...TAIL],
  matching: [
    "Soal",
    ...range(MAX_OPTIONS).map((i) => `Kiri${i + 1}`),
    ...range(MAX_OPTIONS).map((i) => `Kanan${i + 1}`),
    "Pasangan",
    "Mode",
    ...TAIL,
  ],
  short_answer: ["Soal", "Jawaban", "Toleransi", ...TAIL],
  essay: ["Soal", "Rubrik", ...TAIL],
};

export type ParsedQuestion = {
  sheet: string;
  row: number;
  draft: QuestionDraft;
  tags: string[];
  stimulusTitle: string | null;
  errors: string[];
};
export type ParsedBank = {
  questions: ParsedQuestion[];
  stimuli: { title: string; content: string }[];
};

const tf = (s: string): boolean | null => {
  const v = s.trim().toLowerCase();
  if (["b", "t", "benar", "true", "ya"].includes(v)) return true;
  if (["s", "f", "salah", "false", "tidak"].includes(v)) return false;
  return null;
};

/** Parse every known sheet. `resolveMedia(filename)` maps a file name to a stored media id (or null). */
export function parseBankWorkbook(
  data: ArrayBuffer | Uint8Array,
  resolveMedia: (name: string) => string | null,
): ParsedBank {
  const wb = readWorkbook(data);
  const stimuli = (wb.Stimulus ?? [])
    .filter((r) => r.judul || r.isi)
    .map((r) => ({ title: r.judul ?? "", content: r.isi ?? "" }));
  const questions: ParsedQuestion[] = [];

  for (const [sheet, rows] of Object.entries(wb)) {
    const type = TYPE_OF[sheet];
    if (!type) continue;
    rows.forEach((r, i) => {
      if (!Object.values(r).some((v) => v)) return;
      const errors: string[] = [];
      const media = (text: string) =>
        text.replace(/\(media:([^)\s]+)\)/g, (m, name: string) => {
          const id = resolveMedia(name);
          if (id) return `(media:${id})`;
          errors.push(`Media tidak ditemukan: ${name}`);
          return m;
        });
      const cell = (k: string) => media(r[k.toLowerCase()] ?? "");
      const ptsRaw = r.poin ?? "";
      let points = 1;
      if (ptsRaw) {
        const n = parseNumber(ptsRaw);
        if (n === null) errors.push("Poin harus berupa angka");
        else points = n;
      }
      const modeRaw = (r.mode ?? "").toLowerCase();
      let scoring: { mode: ScoringMode } | null = null;
      if (modeRaw) {
        if (modeRaw === "proportional" || modeRaw === "all_or_nothing") scoring = { mode: modeRaw };
        else errors.push("Mode harus proportional atau all_or_nothing");
      }
      let options: unknown = null;
      let answerKey: unknown = {};

      if (type === "mcq" || type === "mcq_multi") {
        const opts = [...LETTERS]
          .map((l) => ({ id: l, text_md: cell(l) }))
          .filter((o) => o.text_md);
        options = opts;
        const letters = (r.kunci ?? "")
          .toLowerCase()
          .split(/[,;\s]+/)
          .filter(Boolean);
        if (type === "mcq") answerKey = { correct: letters[0] ?? "" };
        else answerKey = { correct: letters };
        if (type === "mcq" && letters.length > 1) errors.push("PG hanya boleh satu kunci");
      } else if (type === "true_false") {
        const st = range(MAX_OPTIONS)
          .map((n) => ({ id: `s${n + 1}`, statement_md: cell(`P${n + 1}`) }))
          .filter((s) => s.statement_md);
        options = st;
        const given = (r.jawaban ?? "")
          .split(/[,;\s]+/)
          .filter(Boolean)
          .map(tf);
        if (given.length !== st.length || given.includes(null))
          errors.push(`Kolom Jawaban harus berisi ${st.length} nilai B/S`);
        answerKey = { answers: Object.fromEntries(st.map((s, n) => [s.id, given[n] ?? false])) };
      } else if (type === "matching") {
        const left = range(MAX_OPTIONS)
          .map((n) => ({ id: `l${n + 1}`, text_md: cell(`Kiri${n + 1}`) }))
          .filter((x) => x.text_md);
        const right = range(MAX_OPTIONS)
          .map((n) => ({ id: `r${n + 1}`, text_md: cell(`Kanan${n + 1}`) }))
          .filter((x) => x.text_md);
        options = { left, right };
        const pairs: Record<string, string> = {};
        for (const part of (r.pasangan ?? "")
          .split(/[;,]/)
          .map((p) => p.trim())
          .filter(Boolean)) {
          const m = part.match(/^(\d+)\s*=\s*(\d+)$/);
          if (!m) errors.push(`Format pasangan salah: "${part}" (contoh 1=2;2=1)`);
          else pairs[`l${m[1]}`] = `r${m[2]}`;
        }
        answerKey = { pairs };
      } else if (type === "short_answer") {
        const tolRaw = r.toleransi ?? "";
        const tol = tolRaw ? parseNumber(tolRaw) : null;
        if (tolRaw && tol === null) errors.push("Toleransi harus berupa angka");
        answerKey = {
          accepted: (r.jawaban ?? "")
            .split("|")
            .map((s) => s.trim())
            .filter(Boolean),
          numeric_tolerance: tol,
        };
      } else {
        answerKey = { rubric_md: cell("Rubrik"), max_points: points };
      }

      const draft: QuestionDraft = {
        type,
        stemMd: cell("Soal"),
        explanationMd: cell("Pembahasan") || null,
        options,
        answerKey,
        scoring,
        defaultPoints: points,
      };
      errors.push(...validateQuestion(draft));
      questions.push({
        sheet,
        row: i + 2,
        draft,
        tags: (r.tag ?? "")
          .split(",")
          .map((t) => t.trim())
          .filter(Boolean),
        stimulusTitle: r.stimulus || null,
        errors,
      });
    });
  }
  return { questions, stimuli };
}

export type ExportQuestion = QuestionDraft & { tags: string[]; stimulusTitle: string | null };

/** Build the workbook; `mediaName(id)` returns the file name used in the zip (and records it). */
export function exportBankWorkbook(
  questions: ExportQuestion[],
  stimuli: { title: string; content: string }[],
  mediaName: (id: string) => string | null,
): Uint8Array {
  const txt = (s: string) =>
    s.replace(/\(media:([^)\s]+)\)/g, (m, id: string) => `(media:${mediaName(id) ?? id})`);
  const sheets: Record<string, (string | number)[][]> = {};
  for (const type of Object.keys(SHEET_OF) as QuestionType[])
    sheets[SHEET_OF[type]] = [HEADERS[type]];

  for (const q of questions) {
    const tail = [
      q.defaultPoints,
      q.tags.join(", "),
      q.stimulusTitle ?? "",
      txt(q.explanationMd ?? ""),
    ];
    const mode = q.scoring?.mode ?? "";
    const key = q.answerKey as Record<string, unknown>;
    let row: (string | number)[];
    if (q.type === "mcq" || q.type === "mcq_multi") {
      const opts = q.options as { id: string; text_md: string }[];
      if (opts.length > MAX_OPTIONS)
        throw new Error(`Soal memiliki lebih dari ${MAX_OPTIONS} opsi; tidak bisa diekspor.`);
      const cells = range(MAX_OPTIONS).map((n) => txt(opts[n]?.text_md ?? ""));
      const idx = (id: string) => opts.findIndex((o) => o.id === id);
      const letter = (id: string) => (LETTERS[idx(id)] ?? "?").toUpperCase();
      const k =
        q.type === "mcq"
          ? letter(key.correct as string)
          : (key.correct as string[]).map(letter).join(",");
      row =
        q.type === "mcq"
          ? [txt(q.stemMd), ...cells, k, ...tail]
          : [txt(q.stemMd), ...cells, k, mode, ...tail];
    } else if (q.type === "true_false") {
      const st = q.options as { id: string; statement_md: string }[];
      const ans = key.answers as Record<string, boolean>;
      row = [
        txt(q.stemMd),
        ...range(MAX_OPTIONS).map((n) => txt(st[n]?.statement_md ?? "")),
        st.map((s) => (ans[s.id] ? "B" : "S")).join(","),
        mode,
        ...tail,
      ];
    } else if (q.type === "matching") {
      const m = q.options as {
        left: { id: string; text_md: string }[];
        right: { id: string; text_md: string }[];
      };
      const pairs = key.pairs as Record<string, string>;
      const pr = m.left
        .map((l, li) => `${li + 1}=${m.right.findIndex((r) => r.id === pairs[l.id]) + 1}`)
        .join(";");
      row = [
        txt(q.stemMd),
        ...range(MAX_OPTIONS).map((n) => txt(m.left[n]?.text_md ?? "")),
        ...range(MAX_OPTIONS).map((n) => txt(m.right[n]?.text_md ?? "")),
        pr,
        mode,
        ...tail,
      ];
    } else if (q.type === "short_answer") {
      row = [
        txt(q.stemMd),
        (key.accepted as string[]).join("|"),
        key.numeric_tolerance == null ? "" : String(key.numeric_tolerance),
        ...tail,
      ];
    } else {
      row = [txt(q.stemMd), txt(String(key.rubric_md ?? "")), ...tail];
    }
    sheets[SHEET_OF[q.type]]?.push(row);
  }
  sheets.Stimulus = [["Judul", "Isi"], ...stimuli.map((s) => [s.title, txt(s.content)])];
  return writeWorkbook(sheets);
}
