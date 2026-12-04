import type { SelectionCandidate, SelectionRule } from "@lokalcbt/shared";
import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import type { Db } from "../db/client";
import { examItems, questionBanks, questions, users } from "../db/schema";

export type ExamSelection =
  | { mode: "fixed" }
  | { mode: "random_from_banks"; rules: SelectionRule[] };
export type FixedItem = Pick<typeof examItems.$inferSelect, "questionId" | "position" | "points">;
export type ExamQuestion = SelectionCandidate & {
  stemMd: string;
  optionsJson: string | null;
  defaultPoints: number;
};

export function examOwnerScope(db: Pick<Db, "select">, authorId: string | null) {
  if (!authorId) return undefined;
  const author = db.select({ role: users.role }).from(users).where(eq(users.id, authorId)).get();
  return author?.role === "admin" ? undefined : authorId;
}

export function accessibleBanks(
  db: Pick<Db, "select">,
  ids: string[],
  ownerId: string | undefined,
) {
  return db
    .select({ id: questionBanks.id })
    .from(questionBanks)
    .where(
      and(
        inArray(questionBanks.id, ids),
        isNull(questionBanks.deletedAt),
        ownerId === undefined ? undefined : eq(questionBanks.ownerId, ownerId),
      ),
    )
    .all();
}

export function readFixedItems(db: Pick<Db, "select">, examId: string): FixedItem[] {
  return db
    .select({
      questionId: examItems.questionId,
      position: examItems.position,
      points: examItems.points,
    })
    .from(examItems)
    .where(eq(examItems.examId, examId))
    .orderBy(asc(examItems.position))
    .all();
}

export function readExamQuestions(
  db: Pick<Db, "select">,
  ownerId: string | undefined,
  filter: { questionIds: string[] } | { bankIds: string[] },
): ExamQuestion[] {
  const rows = db
    .select({
      questionId: questions.id,
      bankId: questions.bankId,
      stimulusId: questions.stimulusId,
      type: questions.type,
      stemMd: questions.stemMd,
      optionsJson: questions.optionsJson,
      defaultPoints: questions.defaultPoints,
      tagsJson: questions.tagsJson,
    })
    .from(questions)
    .innerJoin(questionBanks, eq(questionBanks.id, questions.bankId))
    .where(
      and(
        "questionIds" in filter
          ? inArray(questions.id, filter.questionIds)
          : inArray(questions.bankId, filter.bankIds),
        isNull(questions.deletedAt),
        isNull(questions.archivedAt),
        isNull(questionBanks.deletedAt),
        ownerId === undefined ? undefined : eq(questionBanks.ownerId, ownerId),
      ),
    )
    .orderBy(asc(questions.bankId), asc(questions.sortOrder), asc(questions.id))
    .all();
  return rows.map(({ tagsJson, ...row }) => ({ ...row, tags: JSON.parse(tagsJson) as string[] }));
}
