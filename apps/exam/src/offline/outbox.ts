import type { QuestionType } from "@lokalcbt/shared";

export type OutboxItem = {
  id?: number;
  attemptId: string;
  questionId: string;
  value: unknown;
  flagged: boolean;
  seq: number;
  clientTs: number;
};

export type AnswerRecord = {
  questionId: string;
  value: unknown;
  flagged: boolean;
  seq: number;
};

/**
 * Coalesce outbox items per questionId, keeping only the highest seq per question.
 * Returns items sorted by seq ascending.
 */
export function coalesceOutbox(items: readonly OutboxItem[]): OutboxItem[] {
  const best = new Map<string, OutboxItem>();
  for (const item of items) {
    const prev = best.get(item.questionId);
    if (!prev || item.seq > prev.seq) {
      best.set(item.questionId, item);
    }
  }
  return [...best.values()].sort((a, b) => a.seq - b.seq);
}

/**
 * Return the outbox rows that are safe to delete because server ackSeq[qId] >= item.seq.
 * Never returns items without a matching ack >= item.seq.
 */
export function filterAckedOutbox(
  items: readonly OutboxItem[],
  ackSeq: Record<string, number>,
): OutboxItem[] {
  return items.filter((item) => {
    const ack = ackSeq[item.questionId];
    return typeof ack === "number" && item.seq <= ack;
  });
}

/**
 * Exponential backoff: 1s, 2s, 4s, 8s, capped at 15s, with ±20% jitter.
 */
export function computeBackoffMs(attempt: number, random: () => number = Math.random): number {
  const base = Math.min(15_000, 1000 * 2 ** Math.max(0, attempt));
  const jitter = (random() * 2 - 1) * 0.2 * base;
  return Math.max(250, Math.round(base + jitter));
}

/**
 * Merge server answers and local answers by taking the highest seq per questionId.
 */
export function mergeAnswers(
  serverAnswers: readonly AnswerRecord[],
  localAnswers: readonly AnswerRecord[],
): Record<string, AnswerRecord> {
  const merged: Record<string, AnswerRecord> = Object.create(null);
  for (const ans of serverAnswers) {
    const prev = merged[ans.questionId];
    if (!prev || ans.seq > prev.seq) merged[ans.questionId] = ans;
  }
  for (const ans of localAnswers) {
    const prev = merged[ans.questionId];
    if (!prev || ans.seq > prev.seq) merged[ans.questionId] = ans;
  }
  return merged;
}

/** Determine whether a question has a non-empty answer for grid/summary status. */
export function isQuestionAnswered(type: QuestionType, value: unknown): boolean {
  if (value === null || value === undefined) return false;
  switch (type) {
    case "mcq":
      return typeof value === "string" && value.length > 0;
    case "mcq_multi":
      return Array.isArray(value) && value.length > 0;
    case "true_false":
      return typeof value === "object" && Object.keys(value as Record<string, unknown>).length > 0;
    case "matching":
      return (
        typeof value === "object" &&
        Object.values(value as Record<string, unknown>).some(
          (v) => typeof v === "string" && v.length > 0,
        )
      );
    case "short_answer":
    case "essay":
      return typeof value === "string" && value.trim().length > 0;
  }
}
