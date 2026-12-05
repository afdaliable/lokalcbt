import { sql } from "drizzle-orm";
import type { Db } from "../db/client";
import { exams, questions, stimuli } from "../db/schema";

type MediaReference =
  | { kind: "question"; bankId: string; questionId: string }
  | { kind: "option"; bankId: string; questionId: string; optionId: string | null }
  | { kind: "stimulus"; bankId: string; stimulusId: string }
  | { kind: "exam"; examId: string };

export function markdownKeys(value: unknown): string[] {
  if (typeof value !== "string") return [];
  return Array.from(value.matchAll(/\(media:([A-Za-z0-9_-]{1,64})\)/g), (m) => m[1] ?? "");
}

function optionList(value: unknown): unknown[] {
  if (Array.isArray(value)) return value;
  if (!value || typeof value !== "object") return [];
  const { left, right } = value as { left?: unknown; right?: unknown };
  return [...(Array.isArray(left) ? left : []), ...(Array.isArray(right) ? right : [])];
}

export function indexMediaReferences(
  db: Pick<Db, "select">,
  items: readonly { id: string; sha256: string }[],
): Map<string, MediaReference[]> {
  const refs = new Map<string, MediaReference[]>();
  if (!items.length) return refs;
  const idByKey = new Map(
    items.flatMap(({ id, sha256 }) => [
      [id, id],
      [sha256, id],
    ]),
  );
  const add = (keys: string[], ref: MediaReference) => {
    const ids = new Set(keys.map((key) => idByKey.get(key)));
    for (const id of ids) {
      if (id === undefined) continue;
      const entries = refs.get(id);
      if (entries) entries.push(ref);
      else refs.set(id, [ref]);
    }
  };
  for (const row of db
    .select({
      id: questions.id,
      bankId: questions.bankId,
      stemMd: questions.stemMd,
      explanationMd: questions.explanationMd,
      options: questions.optionsJson,
      rubric: sql<unknown>`json_extract(${questions.answerKeyJson}, '$.rubric_md')`,
    })
    .from(questions)
    .all()) {
    add(
      [
        ...markdownKeys(row.stemMd),
        ...markdownKeys(row.rubric),
        ...markdownKeys(row.explanationMd),
      ],
      {
        kind: "question",
        bankId: row.bankId,
        questionId: row.id,
      },
    );
    for (const item of optionList(row.options ? JSON.parse(row.options) : null)) {
      if (!item || typeof item !== "object") continue;
      const option = item as {
        id?: unknown;
        text_md?: unknown;
        statement_md?: unknown;
        media_id?: unknown;
      };
      const keys = [...markdownKeys(option.text_md), ...markdownKeys(option.statement_md)];
      if (typeof option.media_id === "string") keys.push(option.media_id);
      add(keys, {
        kind: "option",
        bankId: row.bankId,
        questionId: row.id,
        optionId: typeof option.id === "string" ? option.id : null,
      });
    }
  }
  for (const row of db
    .select({ id: stimuli.id, bankId: stimuli.bankId, contentMd: stimuli.contentMd })
    .from(stimuli)
    .all()) {
    add(markdownKeys(row.contentMd), { kind: "stimulus", bankId: row.bankId, stimulusId: row.id });
  }
  for (const row of db
    .select({ id: exams.id, instructionsMd: exams.instructionsMd })
    .from(exams)
    .all()) {
    add(markdownKeys(row.instructionsMd), { kind: "exam", examId: row.id });
  }
  return refs;
}
