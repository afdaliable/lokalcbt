import { type Opt, type QuestionDraft, validateQuestion } from "./questions";

type WordQuestion = {
  row: number;
  draft: QuestionDraft;
  tags: string[];
  stimulusTitle: string | null;
  errors: string[];
};

export function parseWordQuestions(text: string) {
  const questions: WordQuestion[] = [];
  const stimuli = new Map<string, string>();
  const numbers = new Set<number>();
  let current: WordQuestion | undefined;
  let options: Opt[] = [];
  let field: (line: string) => void = () => {};
  let seen = new Set<string>();

  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const number = /^(\d+)\.(?:\s+(.*)|$)/.exec(line);
    if (number) {
      const row = Number(number[1]);
      options = [];
      seen = new Set();
      const draft: QuestionDraft = {
        type: "mcq",
        stemMd: number[2] ?? "",
        options,
        answerKey: {},
        defaultPoints: 1,
      };
      current = { row, draft, tags: [], stimulusTitle: null, errors: [] };
      if (!Number.isSafeInteger(row) || row < 1 || numbers.has(row))
        current.errors.push("Nomor soal tidak valid atau dobel");
      numbers.add(row);
      questions.push(current);
      field = (value) => {
        draft.stemMd += `\n${value}`;
      };
      continue;
    }
    if (!current) continue;
    const option = /^([A-E])\.(?:\s+(.*)|$)/i.exec(line);
    if (option?.[1]) {
      const entry = { id: option[1].toLowerCase(), text_md: option[2] ?? "" };
      options.push(entry);
      field = (value) => {
        entry.text_md += `\n${value}`;
      };
      continue;
    }
    const metadata = /^(Kunci|Poin|Tag|Stimulus):\s*(.*)$/i.exec(line);
    if (!metadata?.[1]) {
      field(line);
      continue;
    }
    const name = metadata[1].toLowerCase();
    const value = metadata[2] ?? "";
    if (seen.has(name)) current.errors.push(`Baris "${metadata[1]}" dobel`);
    seen.add(name);
    const item = current;
    field = () => {
      item.errors.push(`Baris tidak dikenali setelah "${metadata[1]}"`);
    };
    if (name === "kunci") {
      if (/^[A-E]$/i.test(value)) item.draft.answerKey = { correct: value.toLowerCase() };
      else item.errors.push("Kunci harus satu huruf A–E");
    } else if (name === "poin") {
      const points = Number(value.replace(",", "."));
      if (!/^\d+(?:[.,]\d+)?$/.test(value) || !Number.isFinite(points))
        item.errors.push("Poin tidak valid");
      else item.draft.defaultPoints = points;
    } else if (name === "tag") {
      item.tags = [
        ...new Set(
          value
            .split(",")
            .map((tag) => tag.trim())
            .filter(Boolean),
        ),
      ];
    } else {
      const [title = "", ...body] = value.split("|");
      item.stimulusTitle = title.trim() || null;
      if (!item.stimulusTitle) item.errors.push("Judul stimulus kosong");
      else if (body.length) {
        const content = body.join("|").trim();
        const previous = stimuli.get(item.stimulusTitle);
        if (!content || (previous !== undefined && previous !== content))
          item.errors.push("Isi stimulus kosong atau berbeda untuk judul yang sama");
        else stimuli.set(item.stimulusTitle, content);
      }
    }
  }
  for (const question of questions) {
    question.errors.push(...validateQuestion(question.draft));
    if (question.stimulusTitle && !stimuli.has(question.stimulusTitle))
      question.errors.push(`Stimulus "${question.stimulusTitle}" tidak didefinisikan`);
  }
  return { questions, stimuli: [...stimuli].map(([title, content]) => ({ title, content })) };
}
