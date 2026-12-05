import { buildItemOrder, buildOptionOrder, selectQuestions } from "@lokalcbt/shared";
import { and, asc, inArray, isNull, or } from "drizzle-orm";
import type { Db } from "../db/client";
import { type exams, media, stimuli } from "../db/schema";
import {
  type ExamQuestion,
  type ExamSelection,
  type FixedItem,
  examOwnerScope,
  readExamQuestions,
  readFixedItems,
} from "./exam-questions";
import { markdownKeys } from "./media-references";

type PackageStimulus = Pick<typeof stimuli.$inferSelect, "id" | "bankId" | "title" | "contentMd">;

type PackageSource = Pick<typeof exams.$inferSelect, "shuffleQuestions" | "shuffleOptions"> & {
  selection: ExamSelection;
  fixedItems: FixedItem[];
  pool: ExamQuestion[];
  stimuli: PackageStimulus[];
};

export function loadPackageSource(
  db: Pick<Db, "select">,
  exam: typeof exams.$inferSelect,
): PackageSource {
  const owner = examOwnerScope(db, exam.authorId);
  const selection = JSON.parse(exam.selectionJson) as ExamSelection;
  const fixedItems = selection.mode === "fixed" ? readFixedItems(db, exam.id) : [];
  return buildPackageSource(db, exam, owner, selection, fixedItems);
}

export function buildPackageSource(
  db: Pick<Db, "select">,
  exam: Pick<PackageSource, "shuffleQuestions" | "shuffleOptions">,
  owner: string | undefined,
  selection: ExamSelection,
  fixedItems: FixedItem[],
): PackageSource {
  const pool =
    selection.mode === "fixed"
      ? readExamQuestions(db, owner, { questionIds: fixedItems.map((item) => item.questionId) })
      : readExamQuestions(db, owner, {
          bankIds: [...new Set(selection.rules.map((rule) => rule.bank_id))],
        });
  const stimulusIds = [...new Set(pool.flatMap((question) => question.stimulusId ?? []))];
  const relevantStimuli = db
    .select({
      id: stimuli.id,
      bankId: stimuli.bankId,
      title: stimuli.title,
      contentMd: stimuli.contentMd,
    })
    .from(stimuli)
    .where(and(inArray(stimuli.id, stimulusIds), isNull(stimuli.deletedAt)))
    .all();
  return {
    selection,
    fixedItems,
    pool,
    stimuli: relevantStimuli,
    shuffleQuestions: exam.shuffleQuestions,
    shuffleOptions: exam.shuffleOptions,
  };
}

type TextOption = { id: string; text_md: string; media_id?: string };
type Statement = { id: string; statement_md: string };
type StudentOptions =
  | TextOption[]
  | Statement[]
  | { left: TextOption[]; right: TextOption[] }
  | null;

function optionRecords(value: unknown): Record<string, unknown>[] {
  if (!Array.isArray(value)) return [];
  return value.filter((option) => option && typeof option === "object");
}

function textOptions(value: unknown): TextOption[] {
  return optionRecords(value).flatMap(({ id, text_md, media_id }) =>
    typeof id === "string"
      ? [
          {
            id,
            text_md: typeof text_md === "string" ? text_md : "",
            ...(typeof media_id === "string" ? { media_id } : {}),
          },
        ]
      : [],
  );
}

function ordered<T extends { id: string }>(options: T[], ids: string[]): T[] {
  const byId = new Map(options.map((option) => [option.id, option]));
  return ids.flatMap((id) => byId.get(id) ?? []);
}

export function buildOptions(
  question: Pick<ExamQuestion, "questionId" | "type" | "optionsJson">,
  shuffleOptions: boolean,
  seed: string,
): { options: StudentOptions; ids: string[] } {
  const { type, questionId, optionsJson } = question;
  if (type === "essay" || type === "short_answer") return { options: null, ids: [] };
  const raw: unknown = optionsJson ? JSON.parse(optionsJson) : null;
  const order = (options: StudentOptions) =>
    buildOptionOrder({ questionId, type, options }, { shuffleOptions }, seed);
  if (type === "matching") {
    const matching = raw as { left?: unknown; right?: unknown } | null;
    const left = textOptions(matching?.left);
    const right = textOptions(matching?.right);
    const ids = order({ left, right });
    return { options: { left, right: ordered(right, ids) }, ids };
  }
  if (type === "true_false") {
    const options = optionRecords(raw).flatMap(({ id, statement_md }) =>
      typeof id === "string" && typeof statement_md === "string" ? [{ id, statement_md }] : [],
    );
    const ids = order(options);
    return { options: ordered(options, ids), ids };
  }
  const options = textOptions(raw);
  const ids = order(options);
  return { options: ordered(options, ids), ids };
}

export function buildStudentItems(exam: PackageSource, seed: string) {
  const selection =
    exam.selection.mode === "random_from_banks"
      ? selectQuestions(exam.selection.rules, exam.pool, seed)
      : { questionIds: exam.fixedItems.map((item) => item.questionId), warnings: [] };
  const byQuestionId = new Map(exam.pool.map((question) => [question.questionId, question]));
  const byStimulusId = new Map(exam.stimuli.map((stimulus) => [stimulus.id, stimulus]));
  const visibleStimulus = (question: ExamQuestion) => {
    const stimulus = question.stimulusId ? byStimulusId.get(question.stimulusId) : undefined;
    return stimulus?.bankId === question.bankId ? stimulus.id : null;
  };
  const selected = new Set(selection.questionIds);
  const selectedQuestions =
    exam.selection.mode === "fixed"
      ? selection.questionIds.flatMap((id) => byQuestionId.get(id) ?? [])
      : exam.pool.filter((question) => selected.has(question.questionId));
  const itemOrder = buildItemOrder(
    selectedQuestions.map((question) => ({
      questionId: question.questionId,
      stimulusId: visibleStimulus(question),
    })),
    exam,
    seed,
  );
  const points = new Map(exam.fixedItems.map((item) => [item.questionId, item.points]));
  const optionOrder: Record<string, string[]> = Object.create(null);
  const usedStimuli = new Set<string>();
  const items = itemOrder.flatMap((id, index) => {
    const question = byQuestionId.get(id);
    if (!question) return [];
    const { options, ids } = buildOptions(question, exam.shuffleOptions, seed);
    optionOrder[id] = ids;
    const stimulusId = visibleStimulus(question);
    if (stimulusId) usedStimuli.add(stimulusId);
    return [
      {
        questionId: id,
        number: index + 1,
        type: question.type,
        stemMd: question.stemMd,
        stimulusId,
        options,
        points: points.get(id) ?? question.defaultPoints,
      },
    ];
  });
  const stimuli = exam.stimuli
    .filter((stimulus) => usedStimuli.has(stimulus.id))
    .map(({ id, title, contentMd }) => ({ id, title, contentMd }));
  return { items, stimuli, itemOrder, optionOrder, warnings: selection.warnings };
}

type StudentItems = ReturnType<typeof buildStudentItems>;

export function readPackageMedia(
  db: Pick<Db, "select">,
  items: StudentItems["items"],
  stimuli: StudentItems["stimuli"],
  instructionsMd: string | null,
) {
  const keys = new Set(markdownKeys(instructionsMd));
  for (const stimulus of stimuli) for (const key of markdownKeys(stimulus.contentMd)) keys.add(key);
  for (const item of items) {
    for (const key of markdownKeys(item.stemMd)) keys.add(key);
    const options = Array.isArray(item.options)
      ? item.options
      : [...(item.options?.left ?? []), ...(item.options?.right ?? [])];
    for (const option of options) {
      if ("media_id" in option && option.media_id) keys.add(option.media_id);
      for (const key of markdownKeys("text_md" in option ? option.text_md : option.statement_md))
        keys.add(key);
    }
  }
  const ids = [...keys];
  return db
    .select({ id: media.id, sha256: media.sha256, size: media.size })
    .from(media)
    .where(or(inArray(media.id, ids), inArray(media.sha256, ids)))
    .orderBy(asc(media.id))
    .all()
    .map(({ id, sha256, size }) => ({ id, url: `/media/${sha256}`, size }));
}
