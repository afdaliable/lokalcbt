import { QUESTION_TYPES, type QuestionType } from "@lokalcbt/shared";
import { z } from "zod";

const id = z.string().trim().min(1, "ID wajib diisi.");

export const candidateInput = z.object({
  bank_id: id,
  tags: z.array(z.string().trim().min(1)).optional(),
  types: z.array(z.enum(QUESTION_TYPES as [QuestionType, ...QuestionType[]])).optional(),
});

const selection = z.discriminatedUnion("mode", [
  z.object({ mode: z.literal("fixed") }),
  z.object({
    mode: z.literal("random_from_banks"),
    rules: z.array(candidateInput.extend({ count: z.number().int().positive() })).min(1),
  }),
]);

const item = z.object({
  questionId: id,
  position: z.number().int().nonnegative(),
  points: z.number().positive().optional(),
});

const fields = z.object({
  name: z.string().trim().min(1, "Nama ujian wajib diisi."),
  subjectId: id.nullish(),
  durationMinutes: z.number().int().positive(),
  shuffleQuestions: z.boolean(),
  shuffleOptions: z.boolean(),
  showScoreAfter: z.boolean(),
  allowReview: z.boolean(),
  minMinutesBeforeSubmit: z.number().int().nonnegative(),
  passingScore: z.number().min(0).max(100),
  instructionsMd: z.string().nullish(),
  selection,
  items: z.array(item),
});

export const createInput = fields.extend({
  shuffleQuestions: fields.shape.shuffleQuestions.default(false),
  shuffleOptions: fields.shape.shuffleOptions.default(false),
  showScoreAfter: fields.shape.showScoreAfter.default(false),
  allowReview: fields.shape.allowReview.default(false),
  minMinutesBeforeSubmit: fields.shape.minMinutesBeforeSubmit.default(0),
  passingScore: fields.shape.passingScore.default(75),
  selection: selection.default({ mode: "fixed" }),
  items: fields.shape.items.default([]),
  status: z.literal("draft").optional(),
});

export const patchInput = fields.partial().extend({
  status: z.enum(["draft", "ready", "archived"]).optional(),
});

export const previewInput = createInput.extend({
  examId: id.optional(),
  name: z.string().trim(),
});
export const questionLabelsInput = z.object({ ids: z.array(id) });

export type ItemInput = z.infer<typeof item>;
